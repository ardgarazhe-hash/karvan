-- KARVAN: a planned service is confirmed before it becomes a job, and requested parts are matched with storage. Run after 036_first_trial_fixes.sql. Safe to run again.
-- 1. The admin confirms the date and technician, then the client confirms; only then the technician gets the job.
-- 2. A part asked for in an inspection or a job is a part in storage, or a new request. It has a priority.
begin;

-- 1. Planned services ---------------------------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_orders' and column_name = 'planned_confirmed_at') then
    alter table public.work_orders add column planned_confirmed_at timestamptz, add column planned_confirmed_by uuid references public.profiles(id) on delete set null;
    alter table public.work_orders disable trigger user;
    -- the client already has these appointments, or the technician already has the job
    update public.work_orders set planned_confirmed_at = now() where planned_service and (status <> 'open' or appointment_sent_at is not null or appointment_state in ('confirmed','change'));
    alter table public.work_orders enable trigger user;
  end if;
end $$;

-- As in 021, but the technician gets the job only once the admin and then the client have confirmed the appointment.
create or replace function public.approve_planned_orders(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w record;
begin
  for w in select o.id, o.assigned_to, o.client_confirmed_at, o.labour_cost + o.parts_cost as total, o.planned_confirmed_at is not null and o.appointment_state = 'confirmed' as agreed from public.work_orders o
            where o.vehicle_id = p_vehicle and o.planned_service and o.status = 'open' loop
    if w.client_confirmed_at is null then
      if not exists (select 1 from public.work_order_plans l where l.work_order_id = w.id)
         or exists (select 1 from public.work_order_plans l where l.work_order_id = w.id and public.service_approved_price(l.plan_id) is null)
         or w.total > (select sum(public.service_approved_price(l.plan_id)) from public.work_order_plans l where l.work_order_id = w.id) then continue; end if;
      update public.work_orders set client_confirmed_at = now() where id = w.id;
    end if;
    if w.agreed and exists (select 1 from public.profiles where id = w.assigned_to and active and role = 'technician') then
      update public.work_orders set status = 'approved' where id = w.id and status = 'open';
    end if;
  end loop;
end $$;

create or replace function public.guard_planned_service() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then new.planned_service := false; new.appointment_state := null; new.planned_confirmed_at := null; new.planned_confirmed_by := null; return new; end if;
    if (new.planned_service, new.planned_confirmed_at, new.planned_confirmed_by, new.appointment_state, new.appointment_sent_at, new.appointment_wish, new.appointment_note)
       is distinct from (old.planned_service, old.planned_confirmed_at, old.planned_confirmed_by, old.appointment_state, old.appointment_sent_at, old.appointment_wish, old.appointment_note)
       or (new.planned_service and new.appointment_at is distinct from old.appointment_at) then
      raise exception 'Change the appointment from the job window.';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.planned_service and (new.planned_confirmed_at is null or new.appointment_state is distinct from 'confirmed') then
    if old.status = 'open' and new.status = 'approved' then -- it goes to the technician only after both have confirmed
      if current_user in ('authenticated','anon') then raise exception 'Confirm the planned service with the client first.'; end if;
      new.status := 'open';
    elsif old.status = 'approved' and new.status = 'in_progress' then raise exception 'Confirm the planned service with the client first.'; end if;
  end if;
  if tg_op = 'UPDATE' and new.planned_service and new.technician_submitted_at is not null and old.technician_submitted_at is null and new.odometer_out is null then
    raise exception 'Enter the mileage before submitting the work.'; -- the next service depends on it
  end if;
  return new;
end $$;

create or replace function public.confirm_planned_service(p_order uuid, p_at timestamptz, p_technician uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare t public.profiles%rowtype;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_at is null or p_at < now() then raise exception 'The visit date cannot be in the past.'; end if;
  if p_technician is not null then
    select * into t from public.profiles where id = p_technician and organization_id = public.current_org_id() and role = 'technician' and active;
    if not found then raise exception 'Choose an active technician.'; end if;
  end if;
  update public.work_orders set planned_confirmed_at = now(), planned_confirmed_by = auth.uid(), appointment_at = p_at, assigned_to = t.id, technician_name = t.full_name
   where id = p_order and organization_id = public.current_org_id() and planned_service and status = 'open' and planned_confirmed_at is null;
  if not found then raise exception 'This planned service has changed. Refresh the list.'; end if;
end $$;

-- As in 021. A time set by the admin is confirmed by the admin; one agreed with the client is confirmed by both.
create or replace function public.set_service_appointment(p_order uuid, p_at timestamptz, p_confirmed boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_at is null or p_at < now() then raise exception 'The visit date cannot be in the past.'; end if;
  update public.work_orders set appointment_at = p_at, appointment_state = case when p_confirmed then 'confirmed' else 'proposed' end,
    planned_confirmed_at = coalesce(planned_confirmed_at, now()), planned_confirmed_by = coalesce(planned_confirmed_by, auth.uid()), appointment_sent_at = null, appointment_wish = null, appointment_note = case when p_confirmed then appointment_note end
  where id = p_order and organization_id = public.current_org_id() and planned_service and status in ('open','approved') returning vehicle_id into v;
  if not found then raise exception 'The appointment of this job can no longer be changed.'; end if;
  if p_confirmed then perform public.approve_planned_orders(v); end if;
end $$;

create or replace function public.create_service_link(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform public.prepare_service_approval(p_vehicle, false);
  update public.work_orders set appointment_sent_at = now() where vehicle_id = p_vehicle and planned_service and appointment_state = 'proposed' and planned_confirmed_at is not null and status in ('open','approved');
  insert into public.service_links(token_hash, organization_id, vehicle_id) values (sha256(convert_to(v_token, 'UTF8')), public.current_org_id(), p_vehicle);
  return v_token;
end $$;

create or replace function public.get_service_plan(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', o.name, 'plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model),
    'approval', (select jsonb_build_object('status', case when a.valid_until < public.service_today() then 'expired' else a.status end, 'items', a.items, 'valid_until', a.valid_until)
      from public.service_approvals a where a.vehicle_id = v.id and a.status <> 'replaced' order by a.created_at desc limit 1),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('sq', m.name, 'en', coalesce(m.name_en, m.name), 'expected_at', m.expected_at) order by m.expected_at), '[]')
      from public.maintenance_plans m where m.vehicle_id = v.id and m.active),
    'visits', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'at', w.appointment_at, 'minutes', w.duration_minutes, 'state', w.appointment_state, 'wish', w.appointment_wish,
        'approved', w.client_confirmed_at is not null, 'total', w.labour_cost + w.parts_cost, 'services', (select coalesce(jsonb_agg(jsonb_build_object('sq', m.name, 'en', coalesce(m.name_en, m.name)) order by m.name), '[]')
          from public.work_order_plans l join public.maintenance_plans m on m.id = l.plan_id where l.work_order_id = w.id)) order by w.appointment_at), '[]')
      from public.work_orders w where w.vehicle_id = v.id and w.planned_service and w.planned_confirmed_at is not null and w.status in ('open','approved')))
  from public.vehicles v join public.organizations o on o.id = v.organization_id where v.id = public.service_link_vehicle(p_token)
$$;

create or replace function public.respond_appointment(p_token text, p_order uuid, p_confirm boolean, p_wish timestamptz default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v uuid := public.service_link_vehicle(p_token);
begin
  if v is null then raise exception 'This link is not valid.'; end if;
  if p_confirm is null or (not p_confirm and p_wish is null and nullif(btrim(coalesce(p_note, '')), '') is null) then raise exception 'Write which day and time suits you.'; end if;
  if not p_confirm and p_wish < now() then raise exception 'The visit date cannot be in the past.'; end if;
  update public.work_orders set appointment_state = case when p_confirm then 'confirmed' else 'change' end, appointment_wish = case when p_confirm then null else p_wish end,
    appointment_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
  where id = p_order and vehicle_id = v and planned_service and planned_confirmed_at is not null and status in ('open','approved') and appointment_at > now() and technician_submitted_at is null;
  if not found then raise exception 'This appointment can no longer be changed. Please contact us.'; end if;
  if p_confirm then perform public.approve_planned_orders(v); end if;
end $$;

-- 2. Parts ----------------------------------------------------------------------------------------------------------
alter table public.inspection_recommended_parts add column if not exists part_id uuid references public.parts(id) on delete set null,
  add column if not exists priority text not null default 'normal' check (priority in ('urgent','normal','later'));
alter table public.job_parts add column if not exists priority text not null default 'normal' check (priority in ('urgent','normal','later'));

-- What a job can still take from storage, and what is on its way.
create or replace function public.part_free(p_part uuid) returns table (free numeric, incoming numeric)
language sql stable security definer set search_path = public as $$
  select p.quantity - coalesce((select sum(j.quantity) from public.job_parts j join public.work_orders w on w.id = j.work_order_id
      where j.part_id = p.id and j.used_at is null and j.approved_at is not null and w.status not in ('completed','cancelled') and public.job_needs_parts(w)), 0),
    coalesce((select sum(l.quantity - l.received) from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id where l.part_id = p.id and o.status = 'ordered'), 0)
  from public.parts p where p.id = p_part
$$;

-- For the technician too, so no prices and no suppliers.
create or replace function public.search_parts(p_text text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'brand', x.brand, 'number', x.number, 'location', x.location, 'free', greatest(f.free, 0), 'incoming', f.incoming) order by x.rank, x.name, x.id), '[]')
  from (
    select p.id, p.name, p.brand, p.location, (select c.code from public.part_codes c where c.part_id = p.id order by c.code limit 1) as number,
      case when exists (select 1 from public.part_codes c where c.part_id = p.id and c.code_key = public.part_key(p_text)) then 0 when position(lower(btrim(p_text)) in lower(p.name)) = 1 then 1 else 2 end as rank
    from public.parts p
    where p.organization_id = public.current_org_id() and p.active and (public.is_org_admin() or public.current_role()::text = 'technician') and length(btrim(coalesce(p_text, ''))) >= 2
      and (position(lower(btrim(p_text)) in lower(concat_ws(' ', p.name, p.brand))) > 0
        or (length(public.part_key(p_text)) > 2 and exists (select 1 from public.part_codes c where c.part_id = p.id and position(public.part_key(p_text) in c.code_key) > 0)))
    order by rank, p.name, p.id limit 8
  ) x cross join lateral public.part_free(x.id) f
$$;

-- The parts an inspection asks for, compared with storage.
create or replace function public.inspection_parts(p_inspection uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'part_id', r.part_id, 'part_number', r.part_number, 'description', r.description, 'quantity', r.quantity, 'priority', r.priority, 'location', p.location,
      'state', case when p.id is null then 'new' when r.quantity <= f.free then 'in_stock' when r.quantity <= f.free + f.incoming then 'incoming' else 'to_order' end)
    order by array_position(array['urgent','normal','later'], r.priority), r.created_at, r.id), '[]')
  from public.inspection_recommended_parts r join public.inspections i on i.id = r.inspection_id
  left join public.parts p on p.id = r.part_id left join lateral public.part_free(p.id) f on true
  where i.id = p_inspection and i.organization_id = public.current_org_id() and (public.is_org_admin() or (public.current_role()::text = 'technician' and i.performed_by = auth.uid()))
$$;

-- As in 036, with the part in storage and the priority. The version of 036 is replaced, so earlier pages keep working.
drop function if exists public.request_inspection_part(uuid, text, text, numeric);
create or replace function public.request_inspection_part(p_inspection uuid, p_number text, p_name text, p_quantity numeric, p_part uuid default null, p_priority text default 'normal') returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.inspections%rowtype; r public.inspection_recommended_parts%rowtype; s public.parts%rowtype; v_number text := nullif(left(btrim(coalesce(p_number, '')), 200), ''); v_name text := nullif(left(btrim(coalesce(p_name, '')), 200), '');
begin
  select * into i from public.inspections where id = p_inspection and organization_id = public.current_org_id() and performed_by = auth.uid() and public.current_role()::text = 'technician' for update;
  if not found then raise exception 'This inspection is not assigned to you.'; end if;
  if i.status <> 'draft' then raise exception 'closed inspections cannot be changed'; end if;
  if i.scanned_at is null then raise exception 'Scan the code on the vehicle first.'; end if;
  if p_part is null and v_number is null and v_name is null then raise exception 'Enter the name or number of the part.'; end if;
  if coalesce(p_quantity, 0) < 0.01 or p_quantity > 99999 then raise exception 'Enter a valid quantity.'; end if;
  if coalesce(p_priority, '') not in ('urgent','normal','later') then raise exception 'Choose a priority.'; end if;
  select * into s from public.parts where organization_id = i.organization_id and active
    and id = coalesce(p_part, public.find_part(i.organization_id, v_number), public.find_part(i.organization_id, v_name));
  if p_part is not null and s.id is null then raise exception 'Part not found.'; end if;
  if s.id is not null then
    -- the same part twice is one line with the total
    update public.inspection_recommended_parts set quantity = quantity + p_quantity, priority = case when 'urgent' in (priority, p_priority) then 'urgent' when 'normal' in (priority, p_priority) then 'normal' else 'later' end
     where inspection_id = i.id and part_id = s.id and work_order_id is null returning * into r;
    if found then return to_jsonb(r); end if;
    v_number := coalesce((select c.code from public.part_codes c where c.part_id = s.id order by c.code_key = public.part_key(v_number) desc nulls last, c.code limit 1), v_number); v_name := s.name;
  end if;
  insert into public.inspection_recommended_parts(organization_id, inspection_id, part_number, description, quantity, unit, created_by, part_id, priority)
  values (i.organization_id, i.id, coalesce(v_number, v_name), case when v_number is not null then v_name end, p_quantity, 'piece', auth.uid(), s.id, p_priority) returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.change_inspection_part(p_part uuid, p_quantity numeric, p_priority text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_quantity, 0) < 0.01 or p_quantity > 99999 then raise exception 'Enter a valid quantity.'; end if;
  if coalesce(p_priority, '') not in ('urgent','normal','later') then raise exception 'Choose a priority.'; end if;
  update public.inspection_recommended_parts p set quantity = p_quantity, priority = p_priority from public.inspections i
   where p.id = p_part and i.id = p.inspection_id and i.organization_id = public.current_org_id() and i.performed_by = auth.uid() and i.status = 'draft' and p.work_order_id is null and public.current_role()::text = 'technician';
  if not found then raise exception 'This request has changed. Refresh the list.'; end if;
end $$;

drop function if exists public.request_job_part(uuid, text, numeric);
create or replace function public.request_job_part(p_order uuid, p_part text, p_quantity numeric, p_stock uuid default null, p_priority text default 'normal') returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; v_part text := nullif(left(btrim(coalesce(p_part, '')), 200), ''); v_id uuid;
begin
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() and assigned_to = auth.uid() and public.current_role()::text = 'technician' for update;
  if not found then raise exception 'This job is not assigned to you.'; end if;
  if w.status not in ('approved','in_progress','waiting_parts') or w.technician_submitted_at is not null then raise exception 'This job is closed.'; end if;
  if p_stock is not null then
    select name into v_part from public.parts where id = p_stock and organization_id = w.organization_id and active;
    if not found then raise exception 'Part not found.'; end if;
  end if;
  if v_part is null then raise exception 'Enter the name or number of the part.'; end if;
  if coalesce(p_quantity, 0) < 0.01 or p_quantity > 99999 then raise exception 'Enter a valid quantity.'; end if;
  if coalesce(p_priority, '') not in ('urgent','normal','later') then raise exception 'Choose a priority.'; end if;
  insert into public.job_parts(organization_id, work_order_id, description, quantity, priority) values (w.organization_id, w.id, v_part, p_quantity, p_priority) returning id into v_id;
  if p_stock is not null then update public.job_parts set part_id = p_stock where id = v_id; end if;
end $$;

-- As in 015. The part in storage and the priority go with the request into the job.
create or replace function public.work_order_quote_lines() returns trigger
language plpgsql security definer set search_path = public as $$
declare p record; v_item uuid;
begin
  if new.source_inspection_id is null and new.parent_order_id is null then return new; end if;
  for p in select * from public.inspection_recommended_parts x where x.organization_id = new.organization_id and x.inspection_id = new.source_inspection_id order by x.created_at, x.id loop
    insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
    values (new.organization_id, new.id, 'part', concat_ws(' - ', p.part_number, nullif(p.description, '')), null, p.quantity) returning id into v_item;
    update public.job_parts j set priority = p.priority, part_id = coalesce(p.part_id, j.part_id) where j.source_item_id = v_item;
  end loop;

  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  select distinct on (lower(btrim(s.line))) new.organization_id, new.id, 'part', btrim(s.line), nullif(btrim(e.line), ''), 1
  from jsonb_array_elements(new.evaluation) x
  cross join lateral regexp_split_to_table(coalesce(x->>'parts_sq', ''), '\r?\n') with ordinality s(line, n)
  left join lateral regexp_split_to_table(coalesce(x->>'parts_en', ''), '\r?\n') with ordinality e(line, n) on e.n = s.n
  where btrim(s.line) <> ''
  order by lower(btrim(s.line));

  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  values (new.organization_id, new.id, 'labour', 'Puna (orë)', 'Labour (hours)', 1);
  return new;
end $$;

-- As in 029, with the priority.
drop function if exists public.job_parts_status(uuid);
create function public.job_parts_status(p_order uuid default null)
returns table (id uuid, work_order_id uuid, order_number text, plate text, vehicle text, part_id uuid, part_name text, location text,
  description text, description_en text, quantity numeric, state text, expected_at date, counted boolean, paused boolean, priority text)
language sql stable security definer set search_path = public as $$
  with incoming as (
    select l.part_id, sum(l.quantity - l.received) as quantity, min(o.expected_at) as expected_at
    from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id
    where o.organization_id = public.current_org_id() and o.status = 'ordered' and l.received < l.quantity group by l.part_id
  ), needs as (
    select j.*, w.order_number, w.assigned_to, public.job_needs_parts(w) and j.approved_at is not null as counted, w.parts_waiting_since is not null as paused,
           v.registration, concat_ws(' ', v.make, v.model) as car, w.created_at as job_at, w.status as job_status
    from public.job_parts j join public.work_orders w on w.id = j.work_order_id join public.vehicles v on v.id = w.vehicle_id
    where j.organization_id = public.current_org_id() and (w.status not in ('completed','cancelled') or w.id = p_order)
  ), ranked as (
    -- older jobs get the stock first
    select n.*, sum(case when n.counted and n.used_at is null then n.quantity else 0 end) over (partition by n.part_id order by n.counted desc, n.job_at, n.created_at, n.id) as upto
    from needs n
  )
  select r.id, r.work_order_id, r.order_number, r.registration, r.car, r.part_id, p.name, p.location, r.description, r.description_en, r.quantity,
    case when r.used_at is not null then 'used'
         when r.approved_at is null then case when r.client_state = 'declined' then 'declined' when r.confirmed_at is null then 'asked' else 'client' end
         when r.part_id is null then 'unlinked'
         when r.upto + case when r.counted then 0 else r.quantity end <= p.quantity then 'in_stock'
         when r.upto + case when r.counted then 0 else r.quantity end <= p.quantity + coalesce(i.quantity, 0) then 'incoming' else 'to_order' end,
    i.expected_at, r.counted, r.paused, r.priority
  from ranked r left join public.parts p on p.id = r.part_id left join incoming i on i.part_id = r.part_id
  where (p_order is null or r.work_order_id = p_order)
    and (public.is_org_admin() or (public.current_role() = 'technician' and r.assigned_to = auth.uid()))
  order by r.job_at, r.created_at, r.id
$$;

do $$ declare f text; begin
  foreach f in array array['approve_planned_orders(uuid)','guard_planned_service()','confirm_planned_service(uuid,timestamptz,uuid)','set_service_appointment(uuid,timestamptz,boolean)','create_service_link(uuid)','get_service_plan(text)',
    'respond_appointment(text,uuid,boolean,timestamptz,text)','part_free(uuid)','search_parts(text)','inspection_parts(uuid)','request_inspection_part(uuid,text,text,numeric,uuid,text)','change_inspection_part(uuid,numeric,text)',
    'request_job_part(uuid,text,numeric,uuid,text)','work_order_quote_lines()','job_parts_status(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f !~ '^(approve_planned|guard_|part_free|work_order_quote)' then execute 'grant execute on function public.' || f || ' to authenticated' || case when f ~ '^(get_service_plan|respond_appointment)' then ', anon' else '' end; end if;
  end loop;
end $$;
commit;
