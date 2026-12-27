-- KARVAN: one quote in phases. Run after 024_usage_plans.sql. Safe to run again.
-- Phase 1 is the visit and the diagnosis fee of each vehicle; the inspections start when the client accepts it.
-- The repair of each vehicle is the next phase, and extra work found later is an addition. The client answers each phase,
-- and every link of the visit opens the whole quote. Before an answer, a change makes a new version of the same phase.
begin;

-- 0. The visit -----------------------------------------------------------------------------------------
create table if not exists public.visit_quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  number text not null default 'VZ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  status text not null default 'sent' check (status in ('sent','accepted','declined','withdrawn')),
  visit_at timestamptz, place text, note text,
  technician_id uuid references public.profiles(id) on delete set null,
  visit_fee numeric(12,2) not null default 0 check (visit_fee >= 0),
  client_name text, client_note text,
  recorded_by uuid references public.profiles(id) on delete set null, -- accepted by phone
  first_at timestamptz not null default now(), created_at timestamptz not null default now(), -- created_at: this version
  expires_at timestamptz not null default now() + interval '14 days', opened_at timestamptz, responded_at timestamptz,
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete cascade
);
create index if not exists visit_quotes_customer_idx on public.visit_quotes(customer_id, first_at desc);
create table if not exists public.visit_quote_vehicles (
  visit_quote_id uuid not null references public.visit_quotes(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  fee numeric(12,2) not null default 0 check (fee >= 0),
  waived_at timestamptz, -- the admin removed the diagnosis fee
  primary key (visit_quote_id, vehicle_id)
);
create index if not exists visit_quote_vehicles_idx on public.visit_quote_vehicles(vehicle_id);
create table if not exists public.visit_quote_links (
  token_hash bytea primary key, -- the link itself is never stored
  visit_quote_id uuid not null references public.visit_quotes(id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['visit_quotes','visit_quote_vehicles','visit_quote_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    if t = 'visit_quote_links' then continue; end if;
    execute format('create policy %I on public.%I for select to authenticated using (organization_id = public.current_org_id() and public.is_org_admin())', t || '_admin', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- The technician sees when and where, never the fees.
alter table public.inspections add column if not exists visit_quote_id uuid references public.visit_quotes(id) on delete set null, add column if not exists visit_waiting boolean not null default false,
  add column if not exists visit_at timestamptz, add column if not exists visit_place text;
alter table public.work_orders add column if not exists visit_quote_id uuid references public.visit_quotes(id) on delete set null,
  add column if not exists quote_root uuid references public.work_orders(id) on delete set null; -- a follow-up job: the first job of the same quote
create index if not exists work_orders_visit_idx on public.work_orders(visit_quote_id);

create table if not exists public.quote_additions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  number int not null,
  status text not null default 'sent' check (status in ('sent','accepted','declined','withdrawn')),
  token_hash bytea unique, -- the link itself is never stored
  reason text, items jsonb not null, total numeric(12,2) not null check (total > 0),
  client_name text, client_note text,
  recorded_by uuid references public.profiles(id) on delete set null, -- accepted by phone
  first_at timestamptz not null default now(), created_at timestamptz not null default now(), -- created_at: this version
  expires_at timestamptz not null default now() + interval '14 days',
  opened_at timestamptz, responded_at timestamptz,
  unique (work_order_id, number)
);
create unique index if not exists quote_additions_one_open on public.quote_additions(work_order_id) where status = 'sent';
create index if not exists quote_additions_quote_idx on public.quote_additions(quote_id);
alter table public.quote_additions enable row level security;
revoke all on public.quote_additions from anon, authenticated;
grant select on public.quote_additions to authenticated;
drop policy if exists quote_additions_admin on public.quote_additions;
create policy quote_additions_admin on public.quote_additions for select to authenticated using (organization_id = public.current_org_id() and public.is_org_admin());

alter table public.work_order_items add column if not exists addition_id uuid references public.quote_additions(id) on delete set null;
alter table public.work_orders add column if not exists extended_at timestamptz; -- the last accepted addition

-- 1. The accepted price is the quote with its accepted additions ---------------------------------------
create or replace function public.order_accepted(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select w.client_confirmed_at is not null and coalesce((select q.status = 'accepted' and q.total + coalesce((select sum(a.total) from public.quote_additions a
      where a.work_order_id = w.id and a.status = 'accepted'), 0) >= w.labour_cost + w.parts_cost
    from public.quotes q where q.work_order_id = w.id and q.status <> 'replaced' order by q.created_at desc limit 1), true)
  from public.work_orders w where w.id = p_order
$$;

create or replace function public.quote_locked(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.order_accepted(p_order) and coalesce((select q.status = 'accepted' from public.quotes q where q.work_order_id = p_order and q.status <> 'replaced' order by q.created_at desc limit 1), false)
$$;

-- As in 021, and accepted lines cannot be changed. Only an accepted addition adds lines.
create or replace function public.quote_lines_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid; v public.work_orders%rowtype; v_adding boolean := coalesce(current_setting('karvan.addition', true), '') = 'on';
begin
  if tg_op = 'DELETE' then v_order := old.work_order_id; else v_order := new.work_order_id; end if;
  select * into v from public.work_orders where id = v_order;
  if not found or (v.source_inspection_id is null and v.parent_order_id is null and not v.planned_service) then return null; end if;
  if not v_adding then
    if v.status not in ('draft','open') then raise exception 'The quote can no longer be changed.'; end if;
    if public.quote_locked(v_order) then raise exception 'The client accepted this quote. Add the extra work as an addition.'; end if;
    update public.quotes set status = 'replaced' where work_order_id = v_order and status = 'sent';
  end if;
  update public.work_orders w set labour_cost = t.labour, parts_cost = t.parts, client_confirmed_at = case when w.planned_service and not v_adding then null else w.client_confirmed_at end
  from (select coalesce(sum(line_total) filter (where item_type = 'labour'), 0) labour,
               coalesce(sum(line_total) filter (where item_type <> 'labour'), 0) parts
        from public.work_order_items where work_order_id = v_order) t
  where w.id = v_order and (w.labour_cost, w.parts_cost) is distinct from (t.labour, t.parts);
  return null;
end $$;

-- As in 014, for a quote that is not accepted yet.
create or replace function public.create_quote_link(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v public.work_orders%rowtype; v_items jsonb; v_total numeric; v_token text;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  select * into v from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or v.status <> 'open' then raise exception 'This order is not waiting for a quote.'; end if;
  if public.quote_locked(v.id) then raise exception 'The client accepted this quote. Add the extra work as an addition.'; end if;
  if v.assigned_to is null or not exists (select 1 from public.profiles
      where id = v.assigned_to and organization_id = v.organization_id and role = 'technician' and active) then
    raise exception 'Assign a technician before confirming this work order.';
  end if;
  select jsonb_agg(jsonb_build_object('type', item_type, 'sq', description, 'en', coalesce(nullif(description_en, ''), description),
           'quantity', quantity, 'unit_price', unit_price, 'total', line_total) order by item_type desc, created_at, description), sum(line_total)
    into v_items, v_total from public.work_order_items where work_order_id = v.id and quantity > 0;
  if v_items is null or v_total <= 0 then raise exception 'Enter the prices before sending the quote.'; end if;

  update public.quotes set status = 'replaced' where work_order_id = v.id and status = 'sent';
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.quotes(organization_id, work_order_id, token_hash, items, total, currency, created_by)
  values (v.organization_id, v.id, sha256(convert_to(v_token, 'UTF8')), v_items, v_total, v.currency, auth.uid());
  return v_token;
end $$;

-- 2. Additions --------------------------------------------------------------------------------------------
create or replace function public.accept_addition(p_addition uuid, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.quote_additions%rowtype; w public.work_orders%rowtype;
begin
  select * into a from public.quote_additions where id = p_addition;
  select * into w from public.work_orders where id = a.work_order_id for update;
  update public.quote_additions set status = 'accepted', responded_at = now(), recorded_by = p_by,
    client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = a.id;
  perform set_config('karvan.addition', 'on', true);
  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity, unit_price, addition_id)
  select a.organization_id, w.id, x->>'type', x->>'sq', nullif(x->>'en', x->>'sq'), (x->>'quantity')::numeric, (x->>'unit_price')::numeric, a.id from jsonb_array_elements(a.items) x;
  perform set_config('karvan.addition', '', true);
  -- the technician gets the new work on the checklist; a job already handed in goes back
  update public.work_orders set extended_at = now(), technician_submitted_at = null,
    status = case when w.technician_submitted_at is not null then 'in_progress'::public.job_status else status end,
    checklist = checklist || (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', x->>'sq', 'done', false) order by n) from jsonb_array_elements(a.items) with ordinality t(x, n))
  where id = w.id;
end $$;

-- Sends an addition, or records it as accepted by phone. An addition that still waits is changed, not doubled.
create or replace function public.send_quote_addition(p_order uuid, p_items jsonb, p_reason text default '', p_by_phone boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; v_quote uuid; v_items jsonb; v_total numeric; v_id uuid; v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or w.status in ('draft','completed','cancelled') or not (w.source_inspection_id is not null or w.parent_order_id is not null or w.planned_service) or not public.order_accepted(w.id) then
    raise exception 'An addition is only possible while the client has accepted the quote and the job is open.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) x where nullif(btrim(coalesce(x->>'description', '')), '') is null or coalesce(x->>'type', '') not in ('part','labour','other')
      or coalesce((x->>'quantity')::numeric, 0) <= 0 or coalesce((x->>'unit_price')::numeric, -1) < 0) then raise exception 'Check the quantities and prices.'; end if;
  select jsonb_agg(jsonb_build_object('type', x->>'type', 'sq', left(btrim(x->>'description'), 500), 'en', left(btrim(x->>'description'), 500), 'quantity', (x->>'quantity')::numeric(12,2),
      'unit_price', (x->>'unit_price')::numeric(12,2), 'total', round((x->>'quantity')::numeric(12,2) * (x->>'unit_price')::numeric(12,2), 2)) order by n) into v_items from jsonb_array_elements(p_items) with ordinality t(x, n);
  select sum((x->>'total')::numeric) into v_total from jsonb_array_elements(v_items) x;
  if v_items is null or v_total <= 0 then raise exception 'Enter the prices before sending the quote.'; end if;

  select id into v_quote from public.quotes where work_order_id = w.id and status = 'accepted' order by created_at desc limit 1;
  if v_quote is null then -- accepted by phone or with the plan, without a link: the accepted lines become the quote
    insert into public.quotes(organization_id, work_order_id, token_hash, status, items, total, currency, created_by, created_at, responded_at)
    select w.organization_id, w.id, sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'accepted', coalesce(jsonb_agg(jsonb_build_object('type', i.item_type, 'sq', i.description, 'en', coalesce(nullif(i.description_en, ''), i.description),
      'quantity', i.quantity, 'unit_price', i.unit_price, 'total', i.line_total) order by i.item_type desc, i.created_at, i.description), '[]'), w.labour_cost + w.parts_cost, w.currency, auth.uid(), w.client_confirmed_at, w.client_confirmed_at
    from public.work_order_items i where i.work_order_id = w.id and i.quantity > 0 returning id into v_quote;
  end if;

  update public.quote_additions set items = v_items, total = v_total, reason = nullif(left(btrim(coalesce(p_reason, '')), 1000), ''), token_hash = sha256(convert_to(v_token, 'UTF8')),
    created_at = now(), expires_at = now() + interval '14 days', opened_at = null where work_order_id = w.id and status = 'sent' returning id into v_id;
  if v_id is null then
    insert into public.quote_additions(organization_id, work_order_id, quote_id, number, token_hash, reason, items, total)
    values (w.organization_id, w.id, v_quote, (select coalesce(max(number), 0) + 1 from public.quote_additions where work_order_id = w.id), sha256(convert_to(v_token, 'UTF8')),
      nullif(left(btrim(coalesce(p_reason, '')), 1000), ''), v_items, v_total) returning id into v_id;
  end if;
  if p_by_phone then perform public.accept_addition(v_id, null, null, auth.uid()); return null; end if;
  return v_token;
end $$;

create or replace function public.withdraw_quote_addition(p_addition uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.quote_additions set status = 'withdrawn', responded_at = now() where id = p_addition and organization_id = public.current_org_id() and status = 'sent';
  if not found then raise exception 'This addition has already been answered.'; end if;
end $$;

-- A job is not closed while the client still has to answer. Cancelling it withdraws the addition.
create or replace function public.settle_additions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and exists (select 1 from public.quote_additions where work_order_id = new.id and status = 'sent') then
    raise exception 'The client has not answered the addition yet. Wait for the answer or withdraw it.';
  end if;
  if new.status = 'cancelled' then update public.quote_additions set status = 'withdrawn', responded_at = now() where work_order_id = new.id and status = 'sent'; end if;
  return new;
end $$;
drop trigger if exists settle_additions on public.work_orders;
create trigger settle_additions before update of status on public.work_orders for each row
  when (new.status in ('completed','cancelled') and old.status is distinct from new.status) execute function public.settle_additions();

-- 3. The visit: phase 1 -----------------------------------------------------------------------------------
-- Not security definer on purpose, see 019. An inspection that belongs to an unanswered visit cannot start.
create or replace function public.guard_visit_inspection() returns trigger language plpgsql set search_path = public as $$
declare v record;
begin
  if tg_op = 'INSERT' then
    if current_user in ('authenticated','anon') then new.visit_quote_id := null; new.visit_waiting := false; end if;
    select q.* into v from public.visit_quote_vehicles c join public.visit_quotes q on q.id = c.visit_quote_id where c.vehicle_id = new.vehicle_id and q.status in ('sent','declined') order by q.first_at desc limit 1;
    if found then new.visit_quote_id := v.id; new.visit_waiting := true; new.visit_at := v.visit_at; new.visit_place := v.place; end if;
    return new;
  end if;
  if current_user in ('authenticated','anon') and (new.visit_quote_id, new.visit_waiting, new.visit_at, new.visit_place) is distinct from (old.visit_quote_id, old.visit_waiting, old.visit_at, old.visit_place) then
    raise exception 'The client has not accepted the visit yet.';
  end if;
  if new.visit_waiting and ((new.scanned_at is not null and old.scanned_at is null) or new.status <> 'draft') then
    raise exception 'The client has not accepted the visit yet.';
  end if;
  return new;
end $$;
drop trigger if exists visit_guard on public.inspections;
create trigger visit_guard before insert or update on public.inspections for each row execute function public.guard_visit_inspection();

drop trigger if exists zzz_refresh_visit on public.inspections;
create trigger zzz_refresh_visit after update of visit_waiting on public.inspections for each row
  when (old.visit_waiting is distinct from new.visit_waiting) execute function public.refresh_vehicle_stage();

-- The job found by the inspection, and its follow-ups, belong to the same quote while the client is the same.
create or replace function public.order_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select q.id into new.visit_quote_id from public.visit_quotes q
   where q.id = coalesce((select visit_quote_id from public.inspections where id = new.source_inspection_id), (select visit_quote_id from public.work_orders where id = new.parent_order_id))
     and q.customer_id = coalesce(new.customer_id, (select customer_id from public.vehicles where id = new.vehicle_id));
  select coalesce(p.quote_root, p.id) into new.quote_root from public.work_orders p where p.id = new.parent_order_id and p.customer_id is not distinct from new.customer_id;
  return new;
end $$;
drop trigger if exists order_visit on public.work_orders;
create trigger order_visit before insert on public.work_orders for each row execute function public.order_visit();
-- Follow-ups made before this file. The other rules are paused, because nothing else changes.
alter table public.work_orders disable trigger user;
with recursive chain as (select id, id as root, customer_id from public.work_orders where parent_order_id is null
  union all select w.id, case when w.customer_id is not distinct from c.customer_id then c.root else w.id end, w.customer_id from public.work_orders w join chain c on w.parent_order_id = c.id)
update public.work_orders w set quote_root = c.root from chain c where c.id = w.id and c.root <> w.id and w.quote_root is null;
alter table public.work_orders enable trigger user;

create or replace function public.accept_visit(p_visit uuid, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q public.visit_quotes%rowtype; c record; v_template uuid; v_technician uuid;
begin
  update public.visit_quotes set status = 'accepted', responded_at = now(), recorded_by = p_by, client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''),
    client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = p_visit returning * into q;
  select id into v_technician from public.profiles where id = q.technician_id and active and role = 'technician'; -- otherwise the notification asks for one
  select id into v_template from public.inspection_templates where organization_id = q.organization_id and active order by created_at limit 1;
  for c in select x.vehicle_id from public.visit_quote_vehicles x join public.vehicles v on v.id = x.vehicle_id where x.visit_quote_id = q.id and v.status not in ('inactive','sold') loop
    update public.inspections set visit_waiting = false, visit_quote_id = q.id, visit_at = q.visit_at, visit_place = q.place, performed_by = coalesce(performed_by, v_technician) where vehicle_id = c.vehicle_id and status = 'draft';
    if not found then
      insert into public.inspections(organization_id, vehicle_id, template_id, performed_by, visit_quote_id, visit_at, visit_place)
      values (q.organization_id, c.vehicle_id, v_template, v_technician, q.id, q.visit_at, q.place);
    end if;
  end loop;
end $$;

-- Sends the visit with its fees, changes one the client has not accepted, or records it as accepted by phone.
create or replace function public.send_visit_quote(p_id uuid, p_customer uuid, p_vehicles jsonb, p_visit_fee numeric, p_visit_at timestamptz, p_place text, p_technician uuid, p_note text, p_by_phone boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.visit_quotes%rowtype; v_org uuid := public.current_org_id(); v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_busy text;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  perform 1 from public.customers where id = p_customer and organization_id = v_org for update;
  if not found then raise exception 'Choose the customer.'; end if;
  if p_id is not null then
    select * into q from public.visit_quotes where id = p_id and organization_id = v_org and customer_id = p_customer and status in ('sent','declined') for update;
    if not found then raise exception 'This visit can no longer be changed.'; end if;
  end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(p_vehicles, '[]'))) then raise exception 'Choose at least one vehicle.'; end if;
  if exists (select 1 from jsonb_array_elements(p_vehicles) x left join public.vehicles v on v.id = (x->>'id')::uuid and v.organization_id = v_org and v.customer_id = p_customer and v.status not in ('inactive','sold') where v.id is null) then
    raise exception 'A vehicle does not belong to this customer. Open the quote again.';
  end if;
  if p_visit_fee is null or p_visit_fee < 0 or exists (select 1 from jsonb_array_elements(p_vehicles) x where coalesce((x->>'fee')::numeric, -1) < 0) then raise exception 'Check the fees.'; end if;
  if p_visit_fee + (select sum((x->>'fee')::numeric) from jsonb_array_elements(p_vehicles) x) <= 0 then raise exception 'Enter the visit fee or the diagnosis fee.'; end if;
  if not exists (select 1 from public.profiles where id = p_technician and organization_id = v_org and active and role = 'technician') then raise exception 'Choose an active technician.'; end if;
  select string_agg(distinct v.registration, ', ') into v_busy from jsonb_array_elements(p_vehicles) x join public.vehicles v on v.id = (x->>'id')::uuid
   where exists (select 1 from public.inspections i where i.vehicle_id = v.id and i.status = 'draft' and i.scanned_at is not null)
      or exists (select 1 from public.visit_quote_vehicles c join public.visit_quotes o on o.id = c.visit_quote_id where c.vehicle_id = v.id and o.status in ('sent','declined') and o.id is distinct from p_id)
      or exists (select 1 from public.inspections i join public.visit_quotes o on o.id = i.visit_quote_id where i.vehicle_id = v.id and i.status = 'draft' and o.status = 'accepted');
  if v_busy is not null then raise exception 'A chosen vehicle already has an open visit or a started inspection.' using detail = v_busy; end if;

  if q.id is null then
    insert into public.visit_quotes(organization_id, customer_id, visit_at, place, note, technician_id, visit_fee)
    values (v_org, p_customer, p_visit_at, nullif(left(btrim(p_place), 300), ''), nullif(left(btrim(p_note), 1000), ''), p_technician, p_visit_fee) returning * into q;
  else
    update public.visit_quotes set status = 'sent', visit_at = p_visit_at, place = nullif(left(btrim(p_place), 300), ''), note = nullif(left(btrim(p_note), 1000), ''), technician_id = p_technician, visit_fee = p_visit_fee,
      created_at = now(), expires_at = now() + interval '14 days', opened_at = null, responded_at = null, client_name = null, client_note = null where id = q.id returning * into q;
    update public.inspections set visit_quote_id = null, visit_waiting = false where visit_quote_id = q.id and status = 'draft';
    delete from public.visit_quote_vehicles where visit_quote_id = q.id;
  end if;
  insert into public.visit_quote_vehicles(visit_quote_id, vehicle_id, organization_id, fee) select distinct on (x->>'id') q.id, (x->>'id')::uuid, v_org, (x->>'fee')::numeric from jsonb_array_elements(p_vehicles) x;
  update public.inspections i set visit_quote_id = q.id, visit_waiting = true, visit_at = q.visit_at, visit_place = q.place from public.visit_quote_vehicles c
   where c.visit_quote_id = q.id and i.vehicle_id = c.vehicle_id and i.status = 'draft';
  if p_by_phone then perform public.accept_visit(q.id, null, null, auth.uid()); v_token := null;
  else insert into public.visit_quote_links(token_hash, visit_quote_id) values (sha256(convert_to(v_token, 'UTF8')), q.id); end if;
  return jsonb_build_object('id', q.id, 'token', v_token);
end $$;

create or replace function public.withdraw_visit_quote(p_visit uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.visit_quotes set status = 'withdrawn' where id = p_visit and organization_id = public.current_org_id() and status in ('sent','declined');
  if not found then raise exception 'This visit can no longer be changed.'; end if;
  update public.inspections set visit_waiting = false, visit_quote_id = null, visit_at = null, visit_place = null where visit_quote_id = p_visit and status = 'draft';
end $$;

-- The admin decides for each vehicle whether the diagnosis fee is charged.
create or replace function public.waive_diagnosis_fee(p_visit uuid, p_vehicle uuid, p_waive boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.visit_quote_vehicles c set waived_at = case when p_waive then coalesce(waived_at, now()) end from public.visit_quotes q
   where q.id = c.visit_quote_id and q.id = p_visit and q.organization_id = public.current_org_id() and q.status <> 'withdrawn' and c.vehicle_id = p_vehicle;
  if not found then raise exception 'This visit can no longer be changed.'; end if;
  update public.visit_quotes set created_at = now() where id = p_visit and status = 'sent'; -- the client has to see the new price before accepting
end $$;

-- As in 024. The only change: a vehicle whose visit is not accepted yet waits for the client.
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_detail text; v_status text; o record; q record; v_accepted boolean; tomorrow timestamptz := date_trunc('day', now()) + interval '1 day';
begin
  select order_number, technician_submitted_at, second_visit_at,
         (status = 'waiting_parts' or parts_waiting_since is not null) as paused into o from public.work_orders
   where vehicle_id = p_vehicle and (status in ('in_progress','waiting_parts')
      or (status = 'approved' and (appointment_at is null or appointment_at < tomorrow or parts_waiting_since is not null)))
   order by technician_submitted_at is not null, (status = 'waiting_parts' or parts_waiting_since is not null),
            coalesce(second_visit_at >= tomorrow, false), created_at desc limit 1;
  if found then
    v_stage := case when o.technician_submitted_at is not null then 'final_check' when o.paused then 'parts'
                    when o.second_visit_at >= tomorrow then 'visit' else 'repair' end;
    v_detail := case when v_stage = 'visit' then to_char(o.second_visit_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') else o.order_number end;
  elsif exists (select 1 from public.inspections where vehicle_id = p_vehicle and status = 'draft') then
    -- the visit is not accepted yet: the vehicle waits for the client
    select vq.expires_at into q from public.inspections i join public.visit_quotes vq on vq.id = i.visit_quote_id where i.vehicle_id = p_vehicle and i.status = 'draft' and i.visit_waiting limit 1;
    v_stage := case when found then 'client' else 'inspection' end;
    if found then v_detail := to_char(q.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); end if;
  else
    select id, order_number, parts_waiting_since into o from public.work_orders
     where vehicle_id = p_vehicle and status = 'open' and not (planned_service and coalesce(appointment_at, tomorrow) >= tomorrow) order by created_at desc limit 1;
    if found then
      select status, expires_at into q from public.quotes where work_order_id = o.id and status <> 'replaced' order by created_at desc limit 1;
      v_accepted := q.status is distinct from 'sent' and q.status is distinct from 'declined' and public.order_accepted(o.id);
      v_stage := case when q.status = 'sent' then 'client' when q.status = 'declined' then 'declined'
                      when o.parts_waiting_since is not null then 'parts'
                      when v_accepted then 'repair' else 'quote' end;
      v_detail := case when q.status = 'sent' then to_char(q.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') else o.order_number end;
      if v_stage = 'parts' and not v_accepted then v_status := 'attention'; end if;
    elsif exists (select 1 from public.work_orders where vehicle_id = p_vehicle and ready_at is not null and handed_over_at is null) then
      v_stage := 'ready';
    elsif exists (select 1 from public.work_orders where vehicle_id = p_vehicle and unrepaired) then
      v_stage := 'unrepaired';
      select order_number into v_detail from public.work_orders where vehicle_id = p_vehicle and unrepaired order by ready_at desc limit 1;
    else
      select string_agg(distinct fault_code, ', ') into v_detail from public.diagnostic_records
       where vehicle_id = p_vehicle and status = 'recurring' and monitored_at is null;
      v_stage := case when v_detail is null then 'operational' else 'codes' end;
    end if;
  end if;
  v_status := coalesce(v_status, case when v_stage in ('parts','visit','repair','final_check','ready') then 'maintenance'
                                      when v_stage = 'operational' then 'active' else 'attention' end);

  update public.vehicles v set stage = v_stage, stage_detail = v_detail, updated_at = now(), status = v_status::public.vehicle_status
  where v.id = p_vehicle and v.status not in ('inactive','sold')
    and (v.stage, v.stage_detail, v.status::text) is distinct from (v_stage, v_detail, v_status);
end $$;

-- 4. The client's link --------------------------------------------------------------------------------------
create or replace function public.current_quote(p_order uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.quotes where work_order_id = p_order order by status = 'replaced', created_at desc limit 1
$$;

-- What a link opens: the visit with all its jobs, or one job that did not start with a visit.
create or replace function public.link_visit(p_token text, out visit_id uuid, out order_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare h bytea := sha256(convert_to(p_token, 'UTF8'));
begin
  select visit_quote_id into visit_id from public.visit_quote_links where token_hash = h;
  if found then return; end if;
  select coalesce(w.quote_root, w.id), w.visit_quote_id into order_id, visit_id from public.work_orders w where w.id = coalesce(
    (select work_order_id from public.quotes where token_hash = h), (select work_order_id from public.quote_additions where token_hash = h));
end $$;

create or replace function public.link_orders(p_token text) returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.id from public.link_visit(p_token) l join public.work_orders w on coalesce(w.quote_root, w.id) = l.order_id or w.visit_quote_id = l.visit_id
  where exists (select 1 from public.quotes where work_order_id = w.id)
$$;

create or replace function public.quote_json(p_quote uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', q.id, 'order_number', w.order_number, 'vehicle', concat_ws(' ', v.make, v.model), 'plate', v.registration,
    'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' when q.status = 'replaced' and w.status = 'open' then 'changing' else q.status end,
    'items', q.items, 'total', q.total, 'currency', q.currency, 'expires_at', q.expires_at, 'since', (select min(created_at) from public.quotes where work_order_id = w.id),
    'previous', (select p.items from public.quotes p where p.work_order_id = w.id and p.id <> q.id and p.created_at < q.created_at order by p.created_at desc limit 1),
    'additions', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'status', case when a.status = 'sent' and a.expires_at < now() then 'expired' else a.status end,
        'reason', a.reason, 'items', a.items, 'total', a.total, 'expires_at', a.expires_at, 'version', a.created_at, 'since', a.first_at) order by a.number), '[]') from public.quote_additions a where a.work_order_id = w.id and a.status <> 'withdrawn'),
    'progress', case when w.handed_over_at is not null then 'handed_over' when w.ready_at is not null and v.stage = 'ready' then 'ready' when w.status = 'cancelled' then 'cancelled' end,
    'repaired', w.status = 'completed', 'work_done', case when w.status = 'completed' then nullif(w.resolution, '') end,
    'findings', (select coalesce(jsonb_agg(jsonb_build_object('source', e->>'source', 'severity', e->>'severity')), '[]'::jsonb) from jsonb_array_elements(w.evaluation) e))
  from public.quotes q join public.work_orders w on w.id = q.work_order_id join public.vehicles v on v.id = w.vehicle_id where q.id = p_quote
$$;

drop function if exists public.get_quote(text);
create function public.get_quote(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', (select o.name from public.organizations o where o.id = coalesce(q.organization_id, w.organization_id)),
    'visit', case when q.id is not null then jsonb_build_object('number', q.number, 'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' else q.status end, 'version', q.created_at,
      'visit_at', q.visit_at, 'place', q.place, 'note', q.note, 'visit_fee', q.visit_fee, 'expires_at', q.expires_at, 'since', q.first_at,
      'vehicles', (select jsonb_agg(jsonb_build_object('plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model), 'fee', c.fee, 'waived', c.waived_at is not null) order by v.registration)
        from public.visit_quote_vehicles c join public.vehicles v on v.id = c.vehicle_id where c.visit_quote_id = q.id)) end,
    'jobs', (select coalesce(jsonb_agg(public.quote_json(public.current_quote(x)) order by o.created_at, o.id), '[]') from public.link_orders(p_token) x join public.work_orders o on o.id = x))
  from public.link_visit(p_token) l left join public.visit_quotes q on q.id = l.visit_id left join public.work_orders w on w.id = l.order_id
  where l.visit_id is not null or l.order_id is not null
$$;


create or replace function public.respond_visit(p_token text, p_version timestamptz, p_accept boolean, p_name text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare q public.visit_quotes%rowtype;
begin
  select * into q from public.visit_quotes where id = (select visit_id from public.link_visit(p_token)) for update;
  if not found then raise exception 'This link is not valid.'; end if;
  if q.status <> 'sent' then raise exception 'This quote has already been answered or replaced.'; end if;
  if p_version is distinct from q.created_at then raise exception 'The quote has changed. Check it again before you answer.'; end if;
  if q.expires_at < now() then raise exception 'This quote has expired.'; end if;
  if p_accept is null or nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;
  if p_accept then perform public.accept_visit(q.id, p_name, p_note, null);
  else update public.visit_quotes set status = 'declined', responded_at = now(), client_name = left(btrim(p_name), 120), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = q.id; end if;
end $$;

-- p_quote is the version the client was looking at, so nobody accepts a price they have not seen.
drop function if exists public.respond_quote(text, boolean, text, text);
create or replace function public.respond_quote(p_token text, p_accept boolean, p_name text, p_note text default '', p_quote uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare q public.quotes%rowtype;
begin
  select * into q from public.quotes where id = coalesce(p_quote, (select id from public.quotes where token_hash = sha256(convert_to(p_token, 'UTF8')))) for update;
  if not found or q.work_order_id not in (select public.link_orders(p_token)) then raise exception 'This link is not valid.'; end if;
  if q.status = 'replaced' or q.id <> public.current_quote(q.work_order_id) then raise exception 'The quote has changed. Check it again before you answer.'; end if;
  if q.status <> 'sent' then raise exception 'This quote has already been answered or replaced.'; end if;
  if q.expires_at < now() then raise exception 'This quote has expired.'; end if;
  if p_accept is null or nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;

  update public.quotes set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now(),
    client_name = left(btrim(p_name), 120), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '')
  where id = q.id;
  if p_accept then
    update public.work_orders set client_confirmed_at = now() where id = q.work_order_id;
    begin -- the job goes straight to the technician
      update public.work_orders set status = 'approved' where id = q.work_order_id and status = 'open';
    exception when raise_exception then null; -- e.g. technician deactivated: the notification asks the admin for another one
    end;
  end if;
  return case when p_accept then 'accepted' else 'declined' end;
end $$;

create or replace function public.respond_quote_addition(p_token text, p_addition uuid, p_version timestamptz, p_accept boolean, p_name text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare a public.quote_additions%rowtype;
begin
  select * into a from public.quote_additions where id = p_addition and work_order_id in (select public.link_orders(p_token)) for update;
  if not found then raise exception 'This link is not valid.'; end if;
  if a.status <> 'sent' then raise exception 'This addition has already been answered.'; end if;
  if p_version is distinct from a.created_at then raise exception 'The quote has changed. Check it again before you answer.'; end if;
  if a.expires_at < now() then raise exception 'This quote has expired.'; end if;
  if p_accept is null or nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;
  if p_accept then perform public.accept_addition(a.id, p_name, p_note, null);
  else update public.quote_additions set status = 'declined', responded_at = now(), client_name = left(btrim(p_name), 120), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = a.id; end if;
end $$;

-- As in 023, for every phase the link shows.
create or replace function public.link_opened(p_kind text, p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then return; end if;
  if p_kind = 'quote' then
    update public.visit_quotes set opened_at = now() where id = (select visit_id from public.link_visit(p_token)) and opened_at is null and status = 'sent' and expires_at > now();
    update public.quotes set opened_at = now() where work_order_id in (select public.link_orders(p_token)) and opened_at is null and status = 'sent' and expires_at > now();
    update public.quote_additions set opened_at = now() where work_order_id in (select public.link_orders(p_token)) and opened_at is null and status = 'sent' and expires_at > now();
  elsif p_kind = 'plan' then
    update public.service_approvals a set opened_at = now() from public.service_links l
     where l.token_hash = sha256(convert_to(p_token, 'UTF8')) and l.expires_at > now() and a.vehicle_id = l.vehicle_id and a.opened_at is null and a.status = 'sent';
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['order_accepted(uuid)','quote_locked(uuid)','quote_lines_changed()','accept_addition(uuid,text,text,uuid)','settle_additions()','order_visit()','accept_visit(uuid,text,text,uuid)','refresh_vehicle_status(uuid)','current_quote(uuid)','link_visit(text)','link_orders(text)','quote_json(uuid)',
    'send_visit_quote(uuid,uuid,jsonb,numeric,timestamptz,text,uuid,text,boolean)','withdraw_visit_quote(uuid)','waive_diagnosis_fee(uuid,uuid,boolean)','respond_visit(text,timestamptz,boolean,text,text)',
    'create_quote_link(uuid)','send_quote_addition(uuid,jsonb,text,boolean)','withdraw_quote_addition(uuid)',
    'get_quote(text)','respond_quote(text,boolean,text,text,uuid)','respond_quote_addition(text,uuid,timestamptz,boolean,text,text)','link_opened(text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f ~ '^(create_quote|send_|withdraw_|waive_|get_quote|respond_|link_opened)' then
      execute 'grant execute on function public.' || f || ' to authenticated' || case when f ~ '^(get_quote|respond_|link_opened)' then ', anon' else '' end;
    end if;
  end loop;
end $$;
commit;
