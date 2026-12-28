-- KARVAN: payments. Run after 030_wait_for_parts.sql. Safe to run more than once.
-- Every accepted phase of a quote is an amount to pay (charges). The visit is paid before the technician goes, a repair before it starts,
-- and extra work before it joins the job. The admin can let a client go ahead without paying.
-- Phases accepted before this file have no charge: nobody knows whether they were paid, so they are neither held nor owed.
begin;

create table if not exists public.charges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  visit_quote_id uuid unique references public.visit_quotes(id) on delete cascade,
  work_order_id uuid references public.work_orders(id) on delete cascade,
  addition_id uuid unique references public.quote_additions(id) on delete cascade, -- extra work of that order
  created_at timestamptz not null default now(),
  released_at timestamptz, released_by uuid references public.profiles(id) on delete set null, -- goes ahead unpaid
  check ((visit_quote_id is null) <> (work_order_id is null)), check (addition_id is null or work_order_id is not null)
);
create unique index if not exists charges_order_idx on public.charges(work_order_id) where addition_id is null;
create index if not exists charges_org_idx on public.charges(organization_id, created_at desc);
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  charge_id uuid not null references public.charges(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  paid_on date not null, method text not null check (method in ('cash','bank')), note text,
  recorded_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now()
);
create index if not exists payments_charge_idx on public.payments(charge_id);
-- Read and changed only through the functions below.
do $$ declare t text; begin
  foreach t in array array['charges','payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for select to authenticated using (organization_id = public.current_org_id() and public.is_org_admin())', t || '_admin', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

alter table public.inspections add column if not exists payment_waiting boolean not null default false; -- the technician sees this, never the amount
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'quote_additions' and column_name = 'added_at') then
    alter table public.quote_additions add column added_at timestamptz; -- when the accepted extra work joined the job
    alter table public.quote_additions disable trigger user;
    update public.quote_additions set added_at = coalesce(responded_at, now()) where status = 'accepted';
    alter table public.quote_additions enable trigger user;
  end if;
end $$;
alter table public.vehicles drop constraint if exists vehicles_stage_check;
alter table public.vehicles add constraint vehicles_stage_check check (stage in
  ('inspection','quote','client','payment','declined','parts','visit','repair','final_check','ready','unrepaired','codes','operational'));

-- 1. Amounts ------------------------------------------------------------------------------------------------
-- Always worked out from the quote, so a removed diagnosis fee or a cancelled order changes what is owed.
create or replace function public.charge_due(p_charge uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case
    when c.visit_quote_id is not null then (select q.visit_fee + coalesce((select sum(x.fee) from public.visit_quote_vehicles x where x.visit_quote_id = q.id and x.waived_at is null), 0) from public.visit_quotes q where q.id = c.visit_quote_id)
    when w.status = 'cancelled' then 0
    when c.addition_id is not null then (select a.total from public.quote_additions a where a.id = c.addition_id)
    else coalesce((select q.total from public.quotes q where q.work_order_id = w.id and q.status = 'accepted' order by q.created_at desc limit 1),
      w.labour_cost + w.parts_cost - coalesce((select sum(a.total) from public.quote_additions a where a.work_order_id = w.id and a.added_at is not null), 0)) end
  from public.charges c left join public.work_orders w on w.id = c.work_order_id where c.id = p_charge
$$;
create or replace function public.charge_paid(p_charge uuid) returns numeric
language sql stable security definer set search_path = public as $$ select coalesce(sum(amount), 0) from public.payments where charge_id = p_charge $$;
create or replace function public.charge_held(p_charge uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select released_at is null and public.charge_paid(id) < public.charge_due(id) from public.charges where id = p_charge
$$;
-- What the client's link shows about a phase.
create or replace function public.phase_payment(p_visit uuid, p_order uuid, p_addition uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('due', public.charge_due(c.id), 'paid', public.charge_paid(c.id), 'held', public.charge_held(c.id)) from public.charges c
  where c.visit_quote_id = p_visit or c.addition_id = p_addition or (c.work_order_id = p_order and c.addition_id is null)
$$;

-- 2. The visit is paid before the inspections start ------------------------------------------------------------
create or replace function public.charge_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.charges(organization_id, visit_quote_id) values (new.organization_id, new.id) on conflict do nothing;
  return null;
end $$;
drop trigger if exists charge_visit on public.visit_quotes;
create trigger charge_visit after update of status on public.visit_quotes for each row when (new.status = 'accepted' and old.status <> 'accepted') execute function public.charge_visit();

create or replace function public.guard_visit_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_held boolean := false;
begin
  if new.visit_quote_id is not null and not new.visit_waiting then
    v_held := coalesce((select public.charge_held(id) from public.charges where visit_quote_id = new.visit_quote_id), false);
  end if;
  if tg_op = 'UPDATE' and v_held and old.scanned_at is null and old.status = 'draft' and (new.scanned_at is not null or new.status <> 'draft') then
    raise exception 'The visit is not paid yet.';
  end if;
  new.payment_waiting := v_held and new.status = 'draft' and new.scanned_at is null;
  return new;
end $$;
drop trigger if exists visit_payment on public.inspections;
create trigger visit_payment before insert or update on public.inspections for each row execute function public.guard_visit_payment();
drop trigger if exists zzz_refresh_payment on public.inspections;
create trigger zzz_refresh_payment after update on public.inspections for each row
  when (old.payment_waiting is distinct from new.payment_waiting) execute function public.refresh_vehicle_stage();

-- 3. A repair is paid before it goes to the technician -----------------------------------------------------------
-- The accepted order stays open. Planned services keep their appointment: they are owed, not held.
create or replace function public.hold_unpaid_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_charge uuid;
begin
  if new.planned_service or (new.source_inspection_id is null and new.parent_order_id is null) then return new; end if;
  select id into v_charge from public.charges where work_order_id = new.id and addition_id is null;
  if v_charge is null then -- accepted by phone in this same change: charge_order makes the charge
    if old.client_confirmed_at is null and new.client_confirmed_at is not null and new.labour_cost + new.parts_cost > 0 then new.status := 'open'; end if;
  elsif public.charge_held(v_charge) then raise exception 'The client has not paid this repair yet. Record the payment or let it go ahead.';
  end if;
  return new;
end $$;
drop trigger if exists aa_hold_unpaid on public.work_orders;
create trigger aa_hold_unpaid before update on public.work_orders for each row
  when (old.status = 'open' and new.status = 'approved') execute function public.hold_unpaid_order();

create or replace function public.charge_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.labour_cost + new.parts_cost <= 0 then return null; end if;
  if not new.planned_service then
    -- An acceptance by phone is recorded as the accepted quote, so its lines are locked while it waits for the payment.
    update public.quotes set status = 'accepted', responded_at = now() where work_order_id = new.id and status = 'sent';
    if not exists (select 1 from public.quotes where work_order_id = new.id and status = 'accepted') then
      insert into public.quotes(organization_id, work_order_id, token_hash, status, items, total, currency, created_by, created_at, responded_at)
      select new.organization_id, new.id, sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'accepted', coalesce(jsonb_agg(jsonb_build_object('type', i.item_type, 'sq', i.description, 'en', coalesce(nullif(i.description_en, ''), i.description),
        'quantity', i.quantity, 'unit_price', i.unit_price, 'total', i.line_total) order by i.item_type desc, i.created_at, i.description), '[]'), new.labour_cost + new.parts_cost, new.currency, auth.uid(), new.client_confirmed_at, new.client_confirmed_at
      from public.work_order_items i where i.work_order_id = new.id and i.quantity > 0;
    end if;
  end if;
  insert into public.charges(organization_id, work_order_id, released_at) values (new.organization_id, new.id, case when new.planned_service then now() end) on conflict do nothing;
  return null;
end $$;
drop trigger if exists charge_order on public.work_orders;
create trigger charge_order after update on public.work_orders for each row
  when (old.client_confirmed_at is null and new.client_confirmed_at is not null and (new.source_inspection_id is not null or new.parent_order_id is not null or new.planned_service)) execute function public.charge_order();

-- 4. Extra work is paid before it joins the job. The rest of the job goes on --------------------------------------
create or replace function public.open_addition(p_addition uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.quote_additions%rowtype; w public.work_orders%rowtype; x jsonb;
begin
  select * into a from public.quote_additions where id = p_addition for update;
  if a.status <> 'accepted' or a.added_at is not null then return; end if;
  select * into w from public.work_orders where id = a.work_order_id for update;
  if w.status in ('completed','cancelled') then return; end if;
  update public.quote_additions set added_at = now() where id = a.id;
  perform set_config('karvan.addition', 'on', true);
  for x in select value from jsonb_array_elements(a.items) loop
    perform set_config('karvan.job_part', coalesce(x->>'job_part', ''), true); -- the part the technician asked for joins this line
    insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity, unit_price, addition_id)
    values (a.organization_id, w.id, x->>'type', x->>'sq', nullif(x->>'en', x->>'sq'), (x->>'quantity')::numeric, (x->>'unit_price')::numeric, a.id);
  end loop;
  perform set_config('karvan.job_part', '', true);
  perform set_config('karvan.addition', '', true);
  -- the technician gets the new work on the checklist; a job already handed in goes back
  update public.work_orders set extended_at = now(), technician_submitted_at = null,
    status = case when w.technician_submitted_at is not null then 'in_progress'::public.job_status else status end,
    checklist = checklist || (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', t.item->>'sq', 'done', false) order by n) from jsonb_array_elements(a.items) with ordinality t(item, n))
  where id = w.id;
end $$;

-- As in 029, without the work itself: open_addition adds it, at once or when it is paid.
create or replace function public.accept_addition(p_addition uuid, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.quote_additions%rowtype; w public.work_orders%rowtype; v_charge uuid;
begin
  select * into a from public.quote_additions where id = p_addition;
  select * into w from public.work_orders where id = a.work_order_id for update;
  update public.quote_additions set status = 'accepted', responded_at = now(), recorded_by = p_by,
    client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = a.id;
  insert into public.charges(organization_id, work_order_id, addition_id) values (a.organization_id, w.id, a.id) on conflict (addition_id) do update set addition_id = excluded.addition_id returning id into v_charge;
  if not public.charge_held(v_charge) then perform public.open_addition(a.id); end if;
end $$;

create or replace function public.addition_parts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    update public.job_parts set client_state = null where work_order_id = new.work_order_id and approved_at is null and id in (select nullif(x->>'job_part', '')::uuid from jsonb_array_elements(old.items) x);
  end if;
  if new.status in ('sent','declined') or (new.status = 'accepted' and new.added_at is null) then -- accepted, and waits for the payment
    update public.job_parts set client_state = case new.status when 'declined' then 'declined' else 'offered' end
     where work_order_id = new.work_order_id and approved_at is null and id in (select nullif(x->>'job_part', '')::uuid from jsonb_array_elements(new.items) x);
  end if;
  return null;
end $$;

create or replace function public.settle_unpaid_work() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.quote_additions where work_order_id = new.id and status = 'accepted' and added_at is null) then
    raise exception 'The client accepted extra work that is not paid yet. Record the payment or let it go ahead.';
  end if;
  return new;
end $$;
drop trigger if exists settle_unpaid_work on public.work_orders;
create trigger settle_unpaid_work before update of status on public.work_orders for each row
  when (new.status = 'completed' and old.status is distinct from 'completed') execute function public.settle_unpaid_work();

-- 5. Opens the work of a phase that is no longer held -------------------------------------------------------------
create or replace function public.settle_charge(p_charge uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.charges%rowtype;
begin
  select * into c from public.charges where id = p_charge;
  if c.visit_quote_id is not null then -- the trigger works out payment_waiting
    update public.inspections set payment_waiting = false where visit_quote_id = c.visit_quote_id and status = 'draft';
  elsif public.charge_held(c.id) then return;
  elsif c.addition_id is not null then perform public.open_addition(c.addition_id);
  elsif public.order_accepted(c.work_order_id) then
    begin
      update public.work_orders set status = 'approved' where id = c.work_order_id and status = 'open';
    exception when raise_exception then null; -- e.g. the technician left: the notification asks the admin for another one
    end;
  end if;
end $$;

create or replace function public.fee_waived() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_charge uuid;
begin
  select id into v_charge from public.charges where visit_quote_id = new.visit_quote_id;
  if v_charge is not null then perform public.settle_charge(v_charge); end if;
  return null;
end $$;
drop trigger if exists fee_waived on public.visit_quote_vehicles;
create trigger fee_waived after update of waived_at on public.visit_quote_vehicles for each row execute function public.fee_waived();

-- 6. Actions of the admin -------------------------------------------------------------------------------------------
create or replace function public.charge_for_admin(p_charge uuid) returns public.charges
language plpgsql security definer set search_path = public as $$
declare c public.charges%rowtype;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into c from public.charges where id = p_charge and organization_id = public.current_org_id() for update;
  if not found then raise exception 'This amount was not found. Refresh the list.'; end if;
  return c;
end $$;

create or replace function public.record_payment(p_charge uuid, p_amount numeric, p_paid_on date, p_method text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare c public.charges%rowtype := public.charge_for_admin(p_charge);
begin
  if p_amount is null or round(p_amount, 2) <= 0 then raise exception 'Enter a valid amount.'; end if;
  if round(p_amount, 2) > public.charge_due(c.id) - public.charge_paid(c.id) then raise exception 'The amount is more than what is owed.'; end if;
  if p_paid_on is null or p_paid_on > public.service_today() then raise exception 'The payment date cannot be in the future.'; end if;
  if p_method is null or p_method not in ('cash','bank') then raise exception 'Choose how it was paid.'; end if;
  insert into public.payments(organization_id, charge_id, amount, paid_on, method, note, recorded_by)
  values (c.organization_id, c.id, round(p_amount, 2), p_paid_on, p_method, nullif(left(btrim(coalesce(p_note, '')), 300), ''), auth.uid());
  perform public.settle_charge(c.id);
end $$;

-- A payment recorded by mistake. Work that already opened stays open.
create or replace function public.remove_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.charges%rowtype := public.charge_for_admin((select charge_id from public.payments where id = p_payment));
begin
  delete from public.payments where id = p_payment;
  perform public.settle_charge(c.id);
end $$;

create or replace function public.release_charge(p_charge uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.charges%rowtype := public.charge_for_admin(p_charge);
begin
  update public.charges set released_at = now(), released_by = auth.uid() where id = c.id and released_at is null;
  perform public.settle_charge(c.id);
end $$;

-- Every amount, newest first. "blocking": work waits for this payment.
create or replace function public.charge_list(p_org uuid, p_customer uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', case when c.visit_quote_id is not null then 'visit' when c.addition_id is not null then 'extra' when w.planned_service then 'service' else 'repair' end,
      'visit_id', q.id, 'order_id', w.id, 'customer_id', k.id, 'customer', k.name, 'number', coalesce(q.number, w.order_number), 'since', c.created_at,
      'plates', case when q.id is not null then (select jsonb_agg(v.registration order by v.registration) from public.visit_quote_vehicles x join public.vehicles v on v.id = x.vehicle_id where x.visit_quote_id = q.id)
        else jsonb_build_array((select registration from public.vehicles where id = w.vehicle_id)) end,
      'due', public.charge_due(c.id), 'paid', public.charge_paid(c.id), 'released', c.released_at is not null,
      'blocking', public.charge_held(c.id) and case when q.id is not null then exists (select 1 from public.inspections i where i.visit_quote_id = q.id and i.payment_waiting)
        when c.addition_id is not null then (select a.added_at is null from public.quote_additions a where a.id = c.addition_id) else w.status = 'open' end,
      'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount, 'paid_on', p.paid_on, 'method', p.method, 'note', p.note) order by p.paid_on, p.created_at), '[]') from public.payments p where p.charge_id = c.id)
    ) order by c.created_at desc, c.id), '[]')
  from public.charges c left join public.visit_quotes q on q.id = c.visit_quote_id left join public.work_orders w on w.id = c.work_order_id
  left join public.customers k on k.id = coalesce(q.customer_id, w.customer_id)
  where c.organization_id = p_org and (p_customer is null or k.id = p_customer) and (public.charge_due(c.id) > 0 or public.charge_paid(c.id) > 0)
$$;
create or replace function public.payments_overview(p_customer uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  return public.charge_list(public.current_org_id(), p_customer);
end $$;

-- 7. As in 030. The only change: "waiting for payment".
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_detail text; v_status text; o record; q record; v_accepted boolean; tomorrow timestamptz := date_trunc('day', now()) + interval '1 day';
begin
  select order_number, technician_submitted_at, second_visit_at,
         (status = 'waiting_parts' or parts_waiting_since is not null or parts_missing) as paused into o from public.work_orders
   where vehicle_id = p_vehicle and (status in ('in_progress','waiting_parts')
      or (status = 'approved' and (appointment_at is null or appointment_at < tomorrow or parts_waiting_since is not null)))
   order by technician_submitted_at is not null, (status = 'waiting_parts' or parts_waiting_since is not null or parts_missing),
            coalesce(second_visit_at >= tomorrow, false), created_at desc limit 1;
  if found then
    v_stage := case when o.technician_submitted_at is not null then 'final_check' when o.paused then 'parts'
                    when o.second_visit_at >= tomorrow then 'visit' else 'repair' end;
    v_detail := case when v_stage = 'visit' then to_char(o.second_visit_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') else o.order_number end;
  elsif exists (select 1 from public.inspections where vehicle_id = p_vehicle and status = 'draft') then
    -- the visit is not accepted yet: the vehicle waits for the client
    select vq.expires_at into q from public.inspections i join public.visit_quotes vq on vq.id = i.visit_quote_id where i.vehicle_id = p_vehicle and i.status = 'draft' and i.visit_waiting limit 1;
    v_stage := case when found then 'client' when exists (select 1 from public.inspections where vehicle_id = p_vehicle and status = 'draft' and payment_waiting) then 'payment' else 'inspection' end;
    if found then v_detail := to_char(q.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); end if;
  else
    select id, order_number, parts_waiting_since into o from public.work_orders
     where vehicle_id = p_vehicle and status = 'open' and not (planned_service and coalesce(appointment_at, tomorrow) >= tomorrow) order by created_at desc limit 1;
    if found then
      select status, expires_at into q from public.quotes where work_order_id = o.id and status <> 'replaced' order by created_at desc limit 1;
      v_accepted := q.status is distinct from 'sent' and q.status is distinct from 'declined' and public.order_accepted(o.id);
      v_stage := case when q.status = 'sent' then 'client' when q.status = 'declined' then 'declined'
                      when v_accepted and exists (select 1 from public.charges c where c.work_order_id = o.id and c.addition_id is null and public.charge_held(c.id)) then 'payment'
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

-- 8. The client's link, as in 025, with what is paid of each phase.
create or replace function public.quote_json(p_quote uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', q.id, 'order_number', w.order_number, 'vehicle', concat_ws(' ', v.make, v.model), 'plate', v.registration,
    'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' when q.status = 'replaced' and w.status = 'open' then 'changing' else q.status end,
    'items', q.items, 'total', q.total, 'currency', q.currency, 'expires_at', q.expires_at, 'since', (select min(created_at) from public.quotes where work_order_id = w.id),
    'previous', (select p.items from public.quotes p where p.work_order_id = w.id and p.id <> q.id and p.created_at < q.created_at order by p.created_at desc limit 1),
    'additions', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'status', case when a.status = 'sent' and a.expires_at < now() then 'expired' else a.status end,
        'reason', a.reason, 'items', a.items, 'total', a.total, 'expires_at', a.expires_at, 'version', a.created_at, 'since', a.first_at, 'payment', public.phase_payment(null, null, a.id)) order by a.number), '[]') from public.quote_additions a where a.work_order_id = w.id and a.status <> 'withdrawn'),
    'progress', case when w.handed_over_at is not null then 'handed_over' when w.ready_at is not null and v.stage = 'ready' then 'ready' when w.status = 'cancelled' then 'cancelled' end,
    'payment', public.phase_payment(null, w.id, null), 'repaired', w.status = 'completed', 'work_done', case when w.status = 'completed' then nullif(w.resolution, '') end,
    'findings', (select coalesce(jsonb_agg(jsonb_build_object('source', e->>'source', 'severity', e->>'severity')), '[]'::jsonb) from jsonb_array_elements(w.evaluation) e))
  from public.quotes q join public.work_orders w on w.id = q.work_order_id join public.vehicles v on v.id = w.vehicle_id where q.id = p_quote
$$;

create or replace function public.visit_json(p_visit uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('payment', public.phase_payment(q.id, null, null), 'number', q.number, 'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' else q.status end, 'version', q.created_at,
      'visit_at', q.visit_at, 'place', q.place, 'note', q.note, 'visit_fee', q.visit_fee, 'expires_at', q.expires_at, 'since', q.first_at,
      'vehicles', (select jsonb_agg(jsonb_build_object('plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model), 'fee', c.fee, 'waived', c.waived_at is not null) order by v.registration)
        from public.visit_quote_vehicles c join public.vehicles v on v.id = c.vehicle_id where c.visit_quote_id = q.id)) from public.visit_quotes q where q.id = p_visit
$$;

create or replace function public.get_quote(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', (select o.name from public.organizations o where o.id = coalesce(q.organization_id, w.organization_id)),
    'visit', case when q.id is not null then public.visit_json(q.id) end,
    'jobs', (select coalesce(jsonb_agg(public.quote_json(public.current_quote(x)) order by o.created_at, o.id), '[]') from public.link_orders(p_token) x join public.work_orders o on o.id = x))
  from public.link_visit(p_token) l left join public.visit_quotes q on q.id = l.visit_id left join public.work_orders w on w.id = l.order_id
  where l.visit_id is not null or l.order_id is not null
$$;

do $$ declare f text; begin
  foreach f in array array['charge_due(uuid)','charge_paid(uuid)','charge_held(uuid)','phase_payment(uuid,uuid,uuid)','charge_visit()','guard_visit_payment()','hold_unpaid_order()','charge_order()','open_addition(uuid)','accept_addition(uuid,text,text,uuid)','addition_parts()',
    'settle_unpaid_work()','settle_charge(uuid)','fee_waived()','charge_for_admin(uuid)','charge_list(uuid,uuid)','refresh_vehicle_status(uuid)','quote_json(uuid)','visit_json(uuid)',
    'record_payment(uuid,numeric,date,text,text)','remove_payment(uuid)','release_charge(uuid)','payments_overview(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f ~ '^(record_|remove_|release_|payments_)' then execute 'grant execute on function public.' || f || ' to authenticated'; end if;
  end loop;
end $$;
commit;
