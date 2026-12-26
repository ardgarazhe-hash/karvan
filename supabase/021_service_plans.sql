-- KARVAN: automatic maintenance plans. Run after 020_vehicle_color.sql. Safe to run again.
-- The first closed inspection proposes a plan for the vehicle. The admin sets the intervals and prices, the client
-- approves them once, and every service then becomes a work order with an appointment 10 days before it is due.
begin;

-- 1. Tables ------------------------------------------------------------------------------
alter table public.vehicles add column if not exists usage_category text default 'CITY', add column if not exists odometer_at timestamptz;
update public.vehicles set odometer_at = coalesce(updated_at, now()) where odometer_at is null;

-- The usual services. An empty make or model means every vehicle; a row for a make and model replaces the general one with the same code.
create table if not exists public.service_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null default gen_random_uuid()::text,
  name text not null check (btrim(name) <> ''), name_en text,
  make text, model text, fuels text[], -- empty: every fuel
  interval_km bigint check (interval_km > 0), interval_months int check (interval_months > 0),
  parts_price numeric(12,2) not null default 0 check (parts_price >= 0), labour_price numeric(12,2) not null default 0 check (labour_price >= 0),
  steps text, duration_minutes int not null default 30 check (duration_minutes between 5 and 600),
  active boolean not null default true, created_at timestamptz not null default now(),
  check (interval_km is not null or interval_months is not null), check (model is null or make is not null)
);
create unique index if not exists service_templates_one on public.service_templates(organization_id, code, lower(coalesce(make, '')), lower(coalesce(model, '')));

create table if not exists public.service_programs (
  vehicle_id uuid primary key references public.vehicles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  status text not null default 'review' check (status in ('review','active','paused')),
  technician_id uuid references public.profiles(id) on delete set null,
  km_per_month int check (km_per_month > 0), -- set by the admin; otherwise measured
  started_km bigint not null, started_at timestamptz not null default now(),
  last_error text, created_at timestamptz not null default now()
);

alter table public.maintenance_plans
  add column if not exists code text, add column if not exists name_en text, add column if not exists steps text,
  add column if not exists parts_price numeric(12,2) not null default 0, add column if not exists labour_price numeric(12,2) not null default 0,
  add column if not exists duration_minutes int not null default 30,
  add column if not exists expected_at date,    -- the earlier of the due date and the day the mileage is expected
  add column if not exists snoozed_until date;  -- after a planned service was cancelled

-- What the client agreed to pay for each service, in advance.
create table if not exists public.service_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent','accepted','declined','replaced')),
  items jsonb not null, client_name text, client_note text,
  recorded_by uuid references public.profiles(id) on delete set null, -- by phone
  created_at timestamptz not null default now(), responded_at timestamptz, valid_until date
);
create index if not exists service_approvals_vehicle_idx on public.service_approvals(vehicle_id, created_at desc);
create unique index if not exists service_approvals_one_open on public.service_approvals(vehicle_id) where status = 'sent';

create table if not exists public.service_links (
  token_hash bytea primary key, -- the link itself is never stored
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '400 days'
);

create table if not exists public.work_order_plans (
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  plan_id uuid not null references public.maintenance_plans(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  primary key (work_order_id, plan_id)
);
create index if not exists work_order_plans_plan_idx on public.work_order_plans(plan_id);

alter table public.work_orders
  add column if not exists planned_service boolean not null default false,
  add column if not exists appointment_state text check (appointment_state in ('proposed','confirmed','change')),
  add column if not exists appointment_sent_at timestamptz,
  add column if not exists appointment_wish timestamptz,
  add column if not exists appointment_note text;

do $$ declare t text; begin
  foreach t in array array['service_templates','service_programs','service_approvals','service_links','work_order_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    if t = 'service_links' then continue; end if;
    execute format('create policy %I on public.%I for %s to authenticated using (organization_id = public.current_org_id() and public.is_org_admin())%s', t || '_admin', t,
      case when t = 'service_templates' then 'all' else 'select' end,
      case when t = 'service_templates' then ' with check (organization_id = public.current_org_id() and public.is_org_admin())' else '' end);
    execute format('grant %s on public.%I to authenticated', case when t = 'service_templates' then 'select, insert, update, delete' else 'select' end, t);
  end loop;
end $$;
drop policy if exists work_order_plans_technician on public.work_order_plans;
create policy work_order_plans_technician on public.work_order_plans for select to authenticated using (public.technician_can_access_order(work_order_id));

-- General starting values, not a manufacturer's schedule: the admin confirms them for each vehicle.
insert into public.service_templates(organization_id, code, name, name_en, fuels, interval_km, interval_months, duration_minutes, steps)
select o.id, x.code, x.sq, x.en, x.fuels::text[], x.km, x.months, x.minutes, x.steps from public.organizations o cross join (values
  ('oil', 'Vaji i motorit dhe filtri', 'Engine oil and filter', '{diesel,petrol,hybrid,lpg}', 15000, 12, 45, E'Ndërro vajin e motorit dhe filtrin\nKontrollo për rrjedhje'),
  ('check', 'Kontrolli i frenave, gomave dhe dritave', 'Brakes, tyres and lights check', null, 15000, 12, 30, E'Mat trashësinë e frenave\nKontrollo gomat dhe presionin\nKontrollo dritat'),
  ('cabin_filter', 'Filtri i kabinës', 'Cabin filter', null, 20000, 12, 15, null),
  ('air_filter', 'Filtri i ajrit', 'Air filter', '{diesel,petrol,hybrid,lpg}', 30000, 24, 15, null),
  ('fuel_filter', 'Filtri i karburantit', 'Fuel filter', '{diesel}', 40000, 24, 30, null),
  ('spark_plugs', 'Kandelat', 'Spark plugs', '{petrol,hybrid,lpg}', 60000, 48, 45, null),
  ('brake_fluid', 'Lëngu i frenave', 'Brake fluid', null, null, 24, 45, null),
  ('gearbox_oil', 'Vaji i kambios', 'Gearbox oil', '{diesel,petrol,hybrid,lpg}', 80000, 60, 60, null),
  ('coolant', 'Antifrizi', 'Coolant', null, 100000, 48, 45, null),
  ('timing_belt', 'Rripi i shpërndarjes', 'Timing belt', '{diesel,petrol,hybrid,lpg}', 100000, 60, 240, E'Kontrollo rripin dhe tendosësit\nNdërro rripin sipas prodhuesit')
) x(code, sq, en, fuels, km, months, minutes, steps)
where not exists (select 1 from public.service_templates t where t.organization_id = o.id);

-- 2. When a service is expected ------------------------------------------------------------
create or replace function public.service_today() returns date language sql stable as $$ select (now() at time zone 'Europe/Tirane')::date $$;

-- Set by the admin, or measured since the plan started, or a usual value for the kind of use.
create or replace function public.vehicle_km_per_month(p_vehicle uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(1, coalesce(p.km_per_month,
    case when v.odometer_at >= p.started_at + interval '14 days' and v.current_odometer > p.started_km
      then round((v.current_odometer - p.started_km) / (extract(epoch from v.odometer_at - p.started_at) / 86400) * 30) end,
    case v.usage_category when 'HIGHWAY' then 3000 when 'FULL LOAD' then 2500 else 1500 end))
  from public.vehicles v left join public.service_programs p on p.vehicle_id = v.id where v.id = p_vehicle
$$;

create or replace function public.plan_expected_date() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype;
begin
  select * into v from public.vehicles where id = new.vehicle_id;
  -- least() skips empty values; ten years is enough for any service
  new.expected_at := least(new.next_due_at, case when new.next_due_km is not null then
    (coalesce(v.odometer_at, now()) at time zone 'Europe/Tirane')::date
      + least(3650, greatest(-3650, floor((new.next_due_km - v.current_odometer) / public.vehicle_km_per_month(v.id) * 30)))::int end);
  return new;
end $$;
drop trigger if exists plan_expected_date on public.maintenance_plans;
create trigger plan_expected_date before insert or update on public.maintenance_plans for each row execute function public.plan_expected_date();

create or replace function public.stamp_odometer() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.current_odometer is distinct from old.current_odometer then new.odometer_at := now(); end if;
  return new;
end $$;
drop trigger if exists stamp_odometer on public.vehicles;
create trigger stamp_odometer before insert or update on public.vehicles for each row execute function public.stamp_odometer();

create or replace function public.vehicle_plan_changes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.current_odometer, new.usage_category) is distinct from (old.current_odometer, old.usage_category) then
    update public.maintenance_plans set expected_at = null where vehicle_id = new.id; -- worked out again by the trigger above
  end if;
  if new.customer_id is distinct from old.customer_id then -- a new owner has not agreed to anything
    delete from public.service_links where vehicle_id = new.id;
    update public.service_approvals set status = 'replaced' where vehicle_id = new.id and status in ('sent','accepted');
  end if;
  return null;
end $$;
drop trigger if exists vehicle_plan_changes on public.vehicles;
create trigger vehicle_plan_changes after update on public.vehicles for each row execute function public.vehicle_plan_changes();
update public.maintenance_plans set expected_at = null;

-- 3. The proposed plan ------------------------------------------------------------------------
create or replace function public.make_service_program(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; v_factor numeric;
begin
  select * into v from public.vehicles where id = p_vehicle for update;
  if not found or v.status in ('inactive','sold') then return; end if;
  insert into public.service_programs(vehicle_id, organization_id, started_km, technician_id)
  select v.id, v.organization_id, v.current_odometer, (select i.performed_by from public.inspections i join public.profiles t on t.id = i.performed_by
    where i.vehicle_id = v.id and t.active and t.role = 'technician' order by i.started_at desc limit 1)
  on conflict (vehicle_id) do nothing;
  select * into p from public.service_programs where vehicle_id = v.id;
  if p.status <> 'review' then return; end if;

  v_factor := case v.usage_category when 'FULL LOAD' then 0.7 when 'CITY' then 0.8 else 1 end; -- harder use, shorter intervals
  delete from public.maintenance_plans where vehicle_id = v.id and code is not null and not active;
  insert into public.maintenance_plans(organization_id, vehicle_id, code, name, name_en, steps, interval_km, interval_days, parts_price, labour_price, duration_minutes, next_due_km, next_due_at, active)
  select v.organization_id, v.id, t.code, t.name, t.name_en, t.steps, t.km, t.interval_months * 30, t.parts_price, t.labour_price, t.duration_minutes,
         p.started_km + t.km, (p.started_at at time zone 'Europe/Tirane')::date + t.interval_months * 30, false
  from (
    select distinct on (s.code) s.*, case when s.make is null and s.interval_km is not null then greatest(1000, round(s.interval_km * v_factor / 1000) * 1000) else s.interval_km end::bigint as km
    from public.service_templates s
    where s.organization_id = v.organization_id
      and (s.make is null or lower(btrim(s.make)) = lower(btrim(v.make)))
      and (s.model is null or lower(btrim(s.model)) = lower(btrim(v.model)) or starts_with(lower(btrim(v.model)), lower(btrim(s.model)) || ' '))
      -- fuel not known yet: leave out what belongs to one kind of engine
      and (s.fuels is null or v.fuel_type = any (s.fuels) or (v.fuel_type is null and cardinality(s.fuels) > 3))
    order by s.code, s.model is null, length(s.model) desc, s.make is null
  ) t
  where t.active and not exists (select 1 from public.maintenance_plans m where m.vehicle_id = v.id and (m.code = t.code or lower(btrim(m.name)) = lower(btrim(t.name))));
end $$;

create or replace function public.first_service_program() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status <> 'closed' and not exists (select 1 from public.service_programs where vehicle_id = new.vehicle_id) then
    begin perform public.make_service_program(new.vehicle_id);
    exception when others then raise warning 'service plan: %', sqlerrm; -- never blocks the inspection
    end;
  end if;
  return null;
end $$;
drop trigger if exists zz_first_service_program on public.inspections;
create trigger zz_first_service_program after update of status on public.inspections for each row execute function public.first_service_program();

-- For a vehicle without a plan, or to propose it again after the fuel was filled in.
create or replace function public.start_service_program(p_vehicle uuid, p_fuel text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_fuel is not null and p_fuel not in ('diesel','petrol','hybrid','electric','lpg') then raise exception 'Choose the fuel.'; end if;
  update public.vehicles set fuel_type = coalesce(p_fuel, fuel_type) where id = p_vehicle and organization_id = public.current_org_id() and status not in ('inactive','sold');
  if not found then raise exception 'Vehicle not found.'; end if;
  perform public.make_service_program(p_vehicle);
end $$;

-- 4. The client's approval -----------------------------------------------------------------------
create or replace function public.service_plan_items(p_vehicle uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('plan_id', id, 'sq', name, 'en', coalesce(nullif(name_en, ''), name), 'km', interval_km,
    'months', round(interval_days / 30.0), 'price', parts_price + labour_price) order by name, id), '[]') from public.maintenance_plans where vehicle_id = p_vehicle and active
$$;

-- The amount agreed for a service, if today's price is within it.
create or replace function public.service_approved_price(p_plan uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select max((x->>'price')::numeric) from public.maintenance_plans p
  join public.service_approvals a on a.vehicle_id = p.vehicle_id and a.status = 'accepted' and a.valid_until >= public.service_today()
  cross join jsonb_array_elements(a.items) x
  where p.id = p_plan and x->>'plan_id' = p.id::text and (x->>'price')::numeric >= p.parts_price + p.labour_price
$$;

-- Planned services within the agreed amount need no new quote.
create or replace function public.approve_planned_orders(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w record;
begin
  for w in select o.id, o.assigned_to, o.client_confirmed_at, o.labour_cost + o.parts_cost as total from public.work_orders o
            where o.vehicle_id = p_vehicle and o.planned_service and o.status = 'open' loop
    if w.client_confirmed_at is null then
      if not exists (select 1 from public.work_order_plans l where l.work_order_id = w.id)
         or exists (select 1 from public.work_order_plans l where l.work_order_id = w.id and public.service_approved_price(l.plan_id) is null)
         or w.total > (select sum(public.service_approved_price(l.plan_id)) from public.work_order_plans l where l.work_order_id = w.id) then continue; end if;
      update public.work_orders set client_confirmed_at = now() where id = w.id;
    end if;
    if exists (select 1 from public.profiles where id = w.assigned_to and active and role = 'technician') then
      update public.work_orders set status = 'approved' where id = w.id and status = 'open';
    end if;
  end loop;
end $$;

create or replace function public.answer_service_plan(p_approval uuid, p_accept boolean, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.service_approvals%rowtype;
begin
  select * into a from public.service_approvals where id = p_approval;
  update public.service_approvals set status = 'replaced' where vehicle_id = a.vehicle_id and status = 'accepted' and id <> a.id;
  update public.service_approvals set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now(), recorded_by = p_by,
    client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
    valid_until = case when p_accept then public.service_today() + 365 end
  where id = a.id;
  if p_accept then perform public.approve_planned_orders(a.vehicle_id); end if;
end $$;

-- Keeps the approval that is waiting or still good; otherwise prepares a new one.
create or replace function public.prepare_service_approval(p_vehicle uuid, p_new boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; v_items jsonb; v_id uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into v from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Vehicle not found.'; end if;
  if not exists (select 1 from public.service_programs where vehicle_id = v.id and status <> 'review') then raise exception 'Set the intervals of the plan first.'; end if;
  if not p_new and not exists (select 1 from public.maintenance_plans where vehicle_id = v.id and active and public.service_approved_price(id) is null)
     and exists (select 1 from public.service_approvals where vehicle_id = v.id and status = 'accepted' and valid_until > public.service_today() + 30) then return null; end if;
  v_items := public.service_plan_items(v.id);
  if coalesce((select sum((x->>'price')::numeric) from jsonb_array_elements(v_items) x), 0) <= 0 then raise exception 'Enter the prices of the plan first.'; end if;
  select id into v_id from public.service_approvals where vehicle_id = v.id and status = 'sent' and items = v_items;
  if v_id is null then
    update public.service_approvals set status = 'replaced' where vehicle_id = v.id and status = 'sent';
    insert into public.service_approvals(organization_id, vehicle_id, items) values (v.organization_id, v.id, v_items) returning id into v_id;
  end if;
  return v_id;
end $$;

-- One private link per message: the plan with its prices, and the appointments. Earlier links keep working.
create or replace function public.create_service_link(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform public.prepare_service_approval(p_vehicle, false);
  update public.work_orders set appointment_sent_at = now() where vehicle_id = p_vehicle and planned_service and appointment_state = 'proposed' and status in ('open','approved');
  insert into public.service_links(token_hash, organization_id, vehicle_id) values (sha256(convert_to(v_token, 'UTF8')), public.current_org_id(), p_vehicle);
  return v_token;
end $$;

create or replace function public.approve_service_plan(p_vehicle uuid) returns void -- by phone
language plpgsql security definer set search_path = public as $$
begin
  perform public.answer_service_plan(public.prepare_service_approval(p_vehicle, true), true, null, null, auth.uid());
end $$;

-- 5. Saving the plan ----------------------------------------------------------------------------------
create or replace function public.save_service_program(p_vehicle uuid, p_items jsonb, p_technician uuid default null, p_km_month int default null,
  p_auto boolean default true, p_remember boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; x jsonb; r record; v_id uuid; v_ids uuid[] := '{}'; v_code text;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into v from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() for update;
  select * into p from public.service_programs where vehicle_id = v.id for update;
  if not found then raise exception 'Vehicle not found.'; end if;
  if p_technician is not null and not exists (select 1 from public.profiles where id = p_technician and organization_id = v.organization_id and active and role = 'technician') then
    raise exception 'The assigned technician must be active and belong to this organization.';
  end if;
  update public.service_programs set technician_id = p_technician, km_per_month = nullif(p_km_month, 0), last_error = null,
    status = case when p_auto then 'active' else 'paused' end where vehicle_id = v.id;

  for x in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select nullif(x->>'id', '')::uuid as id, btrim(coalesce(x->>'name', '')) as name, nullif(btrim(coalesce(x->>'name_en', '')), '') as name_en,
      nullif((x->>'interval_km')::bigint, 0) as km, nullif((x->>'interval_months')::int, 0) as months, (x->>'last_done_km')::bigint as last_km, (x->>'last_done_at')::date as last_at,
      coalesce((x->>'parts_price')::numeric, 0) as parts, coalesce((x->>'labour_price')::numeric, 0) as labour, coalesce((x->>'active')::boolean, true) as active into r;
    if r.name = '' then raise exception 'Enter the name of every service.'; end if;
    if r.km is null and r.months is null then raise exception 'Enter an interval in km or months for every service.'; end if;
    if r.km < 0 or r.months < 0 or r.parts < 0 or r.labour < 0 then raise exception 'Check the intervals and prices.'; end if;
    if r.last_km > v.current_odometer or r.last_at > public.service_today() then raise exception 'The last service cannot be after today or above the current mileage.'; end if;
    if r.id is not null then
      select id, code into v_id, v_code from public.maintenance_plans where id = r.id and vehicle_id = v.id;
      if not found then raise exception 'This plan was changed. Open it again.'; end if;
    else v_id := gen_random_uuid(); v_code := null; end if;
    v_code := coalesce(v_code, gen_random_uuid()::text);
    insert into public.maintenance_plans(id, organization_id, vehicle_id, code, name, name_en, interval_km, interval_days, last_done_km, last_done_at, parts_price, labour_price, active, next_due_km, next_due_at)
    values (v_id, v.organization_id, v.id, v_code, r.name, r.name_en, r.km, r.months * 30, r.last_km, r.last_at, r.parts, r.labour, r.active,
      coalesce(r.last_km, p.started_km) + r.km, coalesce(r.last_at, (p.started_at at time zone 'Europe/Tirane')::date) + r.months * 30)
    on conflict (id) do update set code = excluded.code, name = excluded.name, name_en = excluded.name_en, interval_km = excluded.interval_km, interval_days = excluded.interval_days,
      last_done_km = excluded.last_done_km, last_done_at = excluded.last_done_at, parts_price = excluded.parts_price, labour_price = excluded.labour_price, active = excluded.active,
      next_due_km = excluded.next_due_km, next_due_at = excluded.next_due_at,
      snoozed_until = case when (excluded.next_due_km, excluded.next_due_at) is distinct from (maintenance_plans.next_due_km, maintenance_plans.next_due_at) then null else maintenance_plans.snoozed_until end;
    v_ids := v_ids || v_id;
    if p_remember then
      insert into public.service_templates(organization_id, code, name, name_en, make, model, fuels, interval_km, interval_months, parts_price, labour_price, steps, duration_minutes, active)
      select v.organization_id, m.code, m.name, m.name_en, btrim(v.make), btrim(v.model),
        (select g.fuels from public.service_templates g where g.organization_id = v.organization_id and g.code = m.code order by g.make is not null limit 1),
        m.interval_km, r.months, m.parts_price, m.labour_price, m.steps, m.duration_minutes, m.active from public.maintenance_plans m where m.id = v_id
      on conflict (organization_id, code, lower(coalesce(make, '')), lower(coalesce(model, ''))) do update set name = excluded.name, name_en = excluded.name_en,
        interval_km = excluded.interval_km, interval_months = excluded.interval_months, parts_price = excluded.parts_price, labour_price = excluded.labour_price, active = excluded.active;
    end if;
  end loop;
  delete from public.maintenance_plans where vehicle_id = v.id and not (id = any (v_ids));
  -- a request that no longer matches the plan cannot be accepted any more
  update public.service_approvals set status = 'replaced' where vehicle_id = v.id and status = 'sent' and items <> public.service_plan_items(v.id);
  perform public.run_service_plans_for(v.organization_id);
end $$;

-- 6. Work orders, 10 days ahead ----------------------------------------------------------------------------
-- The first free time on that day or later: 9, 11, 13 or 15 o'clock, not on Sundays.
create or replace function public.free_service_time(p_org uuid, p_technician uuid, p_day date, p_minutes int) returns timestamptz
language sql stable security definer set search_path = public as $$
  select s.at from (select ((p_day + d) + make_time(h, 0, 0)) at time zone 'Europe/Tirane' as at, p_day + d as day
                    from generate_series(0, 60) d, unnest(array[9, 11, 13, 15]) h) s
  where extract(isodow from s.day) <> 7 and not exists (
    select 1 from public.work_orders w cross join lateral (select coalesce(w.second_visit_at, w.appointment_at) as start) b
    where w.organization_id = p_org and w.assigned_to is not distinct from p_technician and w.status not in ('completed','cancelled')
      and b.start < s.at + make_interval(mins => p_minutes) and b.start + make_interval(mins => w.duration_minutes) > s.at)
  order by s.at limit 1
$$;

create or replace function public.plan_has_order(p_plan uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.work_orders w where w.status not in ('completed','cancelled')
    and (w.maintenance_plan_id = p_plan or exists (select 1 from public.work_order_plans l where l.work_order_id = w.id and l.plan_id = p_plan)))
$$;

create or replace function public.make_planned_order(p_vehicle uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; v_tech public.profiles%rowtype; v_first date; v_ids uuid[]; v_minutes int; v_order uuid; v_today date := public.service_today();
begin
  select * into v from public.vehicles where id = p_vehicle;
  select * into p from public.service_programs where vehicle_id = p_vehicle;
  select min(expected_at) into v_first from public.maintenance_plans where vehicle_id = v.id and active and coalesce(snoozed_until, v_today) <= v_today and not public.plan_has_order(id);
  if v_first is null or v_first > v_today + 10 then return null; end if;
  -- services due within a month of each other are done in one visit
  select array_agg(id order by expected_at, name), least(600, greatest(60, sum(duration_minutes)))::int into v_ids, v_minutes from public.maintenance_plans
   where vehicle_id = v.id and active and coalesce(snoozed_until, v_today) <= v_today and not public.plan_has_order(id) and expected_at <= greatest(v_first, v_today) + 30;
  select * into v_tech from public.profiles where id = p.technician_id and active and role = 'technician';

  insert into public.work_orders(organization_id, vehicle_id, customer_id, order_number, title, complaint, status, priority, visit_type, duration_minutes,
    appointment_at, appointment_state, planned_service, procedure_instructions, checklist, odometer_in, assigned_to, technician_name, created_by, maintenance_plan_id)
  select v.organization_id, v.id, v.customer_id, 'WO-SP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'Servis i planifikuar',
    (select string_agg(m.name, E'\n' order by m.expected_at, m.name) from public.maintenance_plans m where m.id = any (v_ids)), 'open', 'info', 'repair', v_minutes,
    public.free_service_time(v.organization_id, v_tech.id, greatest(v_first, v_today + 2), v_minutes), 'proposed', true,
    'Servis i planifikuar. Kryeni çdo shërbim të listës dhe shënoni kilometrazhin.',
    (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', btrim(s.line), 'done', false) order by m.expected_at, m.name, s.n)
       from public.maintenance_plans m cross join lateral regexp_split_to_table(coalesce(nullif(btrim(m.steps), ''), m.name), '\r?\n') with ordinality s(line, n)
      where m.id = any (v_ids) and btrim(s.line) <> ''),
    v.current_odometer, v_tech.id, v_tech.full_name, auth.uid(), v_ids[1]
  returning id into v_order;
  insert into public.work_order_plans(work_order_id, plan_id, organization_id) select v_order, i, v.organization_id from unnest(v_ids) i;
  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity, unit_price)
  select v.organization_id, v_order, k.type, k.sq || m.name, k.en || coalesce(m.name_en, m.name), 1, k.price from public.maintenance_plans m
  cross join lateral (values ('part', '', '', m.parts_price), ('labour', 'Puna: ', 'Labour: ', m.labour_price)) k(type, sq, en, price)
  where m.id = any (v_ids) and (k.price > 0 or (k.type = 'labour' and m.parts_price = 0));
  perform public.approve_planned_orders(v.id);
  return v_order;
end $$;

create or replace function public.run_service_plans_for(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('service-plans'), hashtext(p_org::text)); -- two people opening the app never make two orders
  for r in select g.vehicle_id from public.service_programs g join public.vehicles v on v.id = g.vehicle_id
            where g.organization_id = p_org and g.status = 'active' and v.status not in ('inactive','sold') loop
    begin
      perform public.approve_planned_orders(r.vehicle_id);
      if public.make_planned_order(r.vehicle_id) is not null then n := n + 1; end if;
      update public.service_programs set last_error = null where vehicle_id = r.vehicle_id and last_error is not null;
    exception when others then -- one vehicle never stops the others; the plan shows the reason
      update public.service_programs set last_error = left(sqlerrm, 500) where vehicle_id = r.vehicle_id;
    end;
  end loop;
  -- on the day of the visit the vehicle moves to the workshop
  for r in select distinct w.vehicle_id from public.work_orders w join public.vehicles v on v.id = w.vehicle_id
            where w.organization_id = p_org and w.planned_service and w.status in ('open','approved') and v.stage = 'operational'
              and w.appointment_at < date_trunc('day', now()) + interval '1 day' loop
    perform public.refresh_vehicle_status(r.vehicle_id);
  end loop;
  return n;
end $$;

create or replace function public.run_service_plans() returns int
language plpgsql security definer set search_path = public as $$
begin
  if public.current_org_id() is null then return 0; end if;
  return public.run_service_plans_for(public.current_org_id());
end $$;

create or replace function public.run_all_service_plans() returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select id from public.organizations loop perform public.run_service_plans_for(v); end loop;
end $$;

-- 7. The appointment ------------------------------------------------------------------------------------------
create or replace function public.set_service_appointment(p_order uuid, p_at timestamptz, p_confirmed boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_at is null or p_at < now() then raise exception 'The visit date cannot be in the past.'; end if;
  update public.work_orders set appointment_at = p_at, appointment_state = case when p_confirmed then 'confirmed' else 'proposed' end,
    appointment_sent_at = null, appointment_wish = null, appointment_note = case when p_confirmed then appointment_note end
  where id = p_order and organization_id = public.current_org_id() and planned_service and status in ('open','approved');
  if not found then raise exception 'The appointment of this job can no longer be changed.'; end if;
end $$;

-- Without an account, only with the private link ---------------------------------------------------------------
create or replace function public.service_link_vehicle(p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select l.vehicle_id from public.service_links l join public.vehicles v on v.id = l.vehicle_id
  where l.token_hash = sha256(convert_to(p_token, 'UTF8')) and l.expires_at > now() and v.status not in ('inactive','sold')
$$;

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
      from public.work_orders w where w.vehicle_id = v.id and w.planned_service and w.status in ('open','approved')))
  from public.vehicles v join public.organizations o on o.id = v.organization_id where v.id = public.service_link_vehicle(p_token)
$$;

create or replace function public.respond_service_plan(p_token text, p_accept boolean, p_name text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v uuid := public.service_link_vehicle(p_token); a public.service_approvals%rowtype;
begin
  if v is null then raise exception 'This link is not valid.'; end if;
  if p_accept is null or nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;
  -- an approval that was given can also be withdrawn
  select * into a from public.service_approvals where vehicle_id = v and (status = 'sent' or (status = 'accepted' and not p_accept)) order by status = 'sent' desc limit 1 for update;
  if not found then raise exception 'There is nothing to approve now.'; end if;
  perform public.answer_service_plan(a.id, p_accept, p_name, p_note, null);
end $$;

create or replace function public.respond_appointment(p_token text, p_order uuid, p_confirm boolean, p_wish timestamptz default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v uuid := public.service_link_vehicle(p_token);
begin
  if v is null then raise exception 'This link is not valid.'; end if;
  if p_confirm is null or (not p_confirm and p_wish is null and nullif(btrim(coalesce(p_note, '')), '') is null) then raise exception 'Write which day and time suits you.'; end if;
  if not p_confirm and p_wish < now() then raise exception 'The visit date cannot be in the past.'; end if;
  update public.work_orders set appointment_state = case when p_confirm then 'confirmed' else 'change' end, appointment_wish = case when p_confirm then null else p_wish end,
    appointment_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
  where id = p_order and vehicle_id = v and planned_service and status in ('open','approved') and appointment_at > now() and technician_submitted_at is null;
  if not found then raise exception 'This appointment can no longer be changed. Please contact us.'; end if;
end $$;

-- 8. Planned services in the existing job steps -------------------------------------------------------------------
-- Not security definer on purpose, see 019: only the functions above change these fields.
create or replace function public.guard_planned_service() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then new.planned_service := false; new.appointment_state := null; return new; end if;
    if (new.planned_service, new.appointment_state, new.appointment_sent_at, new.appointment_wish, new.appointment_note)
       is distinct from (old.planned_service, old.appointment_state, old.appointment_sent_at, old.appointment_wish, old.appointment_note)
       or (new.planned_service and new.appointment_at is distinct from old.appointment_at) then
      raise exception 'Change the appointment from the job window.';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.planned_service and new.technician_submitted_at is not null and old.technician_submitted_at is null and new.odometer_out is null then
    raise exception 'Enter the mileage before submitting the work.'; -- the next service depends on it
  end if;
  return new;
end $$;
drop trigger if exists guard_planned_service on public.work_orders;
create trigger guard_planned_service before insert or update on public.work_orders for each row execute function public.guard_planned_service();

create or replace function public.planned_service_changes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and old.status <> 'completed' then
    update public.maintenance_plans p set last_done_at = public.service_today(), last_done_km = coalesce(new.odometer_out, p.last_done_km), snoozed_until = null,
      next_due_at = case when p.interval_days is not null then public.service_today() + p.interval_days else p.next_due_at end,
      next_due_km = case when p.interval_km is not null and new.odometer_out is not null then new.odometer_out + p.interval_km else p.next_due_km end
    from public.work_order_plans l where l.work_order_id = new.id and p.id = l.plan_id;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.maintenance_plans p set snoozed_until = public.service_today() + 30 from public.work_order_plans l where l.work_order_id = new.id and p.id = l.plan_id;
  elsif new.status = 'open' and new.assigned_to is distinct from old.assigned_to then
    perform public.approve_planned_orders(new.vehicle_id);
  end if;
  return null;
end $$;
drop trigger if exists zz_planned_service_changes on public.work_orders;
create trigger zz_planned_service_changes after update on public.work_orders for each row when (new.planned_service) execute function public.planned_service_changes();

-- As in 015, now also for planned services. New prices need the client's answer again.
create or replace function public.quote_lines_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid; v public.work_orders%rowtype;
begin
  if tg_op = 'DELETE' then v_order := old.work_order_id; else v_order := new.work_order_id; end if;
  select * into v from public.work_orders where id = v_order;
  if not found or (v.source_inspection_id is null and v.parent_order_id is null and not v.planned_service) then return null; end if;
  if v.status not in ('draft','open') then
    raise exception 'The quote can no longer be changed.';
  end if;
  update public.quotes set status = 'replaced' where work_order_id = v_order and status = 'sent';
  update public.work_orders w set labour_cost = t.labour, parts_cost = t.parts, client_confirmed_at = case when w.planned_service then null else w.client_confirmed_at end
  from (select coalesce(sum(line_total) filter (where item_type = 'labour'), 0) labour,
               coalesce(sum(line_total) filter (where item_type <> 'labour'), 0) parts
        from public.work_order_items where work_order_id = v_order) t
  where w.id = v_order and (w.labour_cost, w.parts_cost) is distinct from (t.labour, t.parts);
  return null;
end $$;

create or replace function public.require_client_confirmation() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.current_role()::text = 'technician' and new.client_confirmed_at is distinct from old.client_confirmed_at then
    raise exception 'Only the admin can record client confirmation.';
  end if;
  if (new.source_inspection_id is not null or new.parent_order_id is not null or new.planned_service) and new.status::text = 'approved'
     and old.status::text = 'open' and new.client_confirmed_at is null then
    raise exception 'Ruani shpenzimet dhe konfirmimin e klientit para miratimit.';
  end if;
  return new;
end $$;

-- As in 016. The only change: a service planned for a later day leaves the vehicle Operational.
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_detail text; v_status text; o record; q record; tomorrow timestamptz := date_trunc('day', now()) + interval '1 day';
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
    v_stage := 'inspection';
  else
    select id, order_number, parts_waiting_since into o from public.work_orders
     where vehicle_id = p_vehicle and status = 'open' and not (planned_service and coalesce(appointment_at, tomorrow) >= tomorrow) order by created_at desc limit 1;
    if found then
      select status, expires_at into q from public.quotes where work_order_id = o.id and status <> 'replaced' order by created_at desc limit 1;
      v_stage := case when q.status = 'sent' then 'client' when q.status = 'declined' then 'declined'
                      when o.parts_waiting_since is not null then 'parts' else 'quote' end;
      v_detail := case when q.status = 'sent' then to_char(q.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') else o.order_number end;
      if v_stage = 'parts' then v_status := 'attention'; end if;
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

do $$ declare f text; begin
  foreach f in array array['service_today()','vehicle_km_per_month(uuid)','plan_expected_date()','stamp_odometer()','vehicle_plan_changes()','make_service_program(uuid)','first_service_program()',
    'service_plan_items(uuid)','service_approved_price(uuid)','approve_planned_orders(uuid)','answer_service_plan(uuid,boolean,text,text,uuid)','prepare_service_approval(uuid,boolean)',
    'free_service_time(uuid,uuid,date,int)','plan_has_order(uuid)','make_planned_order(uuid)','run_service_plans_for(uuid)','run_all_service_plans()','service_link_vehicle(text)','planned_service_changes()',
    'refresh_vehicle_status(uuid)','start_service_program(uuid,text)','create_service_link(uuid)','approve_service_plan(uuid)','save_service_program(uuid,jsonb,uuid,int,boolean,boolean)',
    'run_service_plans()','set_service_appointment(uuid,timestamptz,boolean)','get_service_plan(text)','respond_service_plan(text,boolean,text,text)','respond_appointment(text,uuid,boolean,timestamptz,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f ~ '^(start_service|create_service|approve_service_plan|save_service|run_service_plans\(|set_service|get_service|respond_)' then
      execute 'grant execute on function public.' || f || ' to authenticated' || case when f ~ '^(get_service|respond_)' then ', anon' else '' end;
    end if;
  end loop;
end $$;

-- Vehicles whose first inspection is already done get their proposal now.
do $$ declare v uuid; begin
  for v in select distinct i.vehicle_id from public.inspections i where i.status = 'closed' and not exists (select 1 from public.service_programs p where p.vehicle_id = i.vehicle_id) loop
    perform public.make_service_program(v);
  end loop;
end $$;
commit;

-- 9. Every morning, also when nobody opens the app. Without pg_cron the app does it when it is opened.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('karvan-service-plans', '0 4 * * *', 'select public.run_all_service_plans()');
exception when others then raise notice 'pg_cron is not available (%): planned services are prepared when the app is opened.', sqlerrm;
end $$;
notify pgrst, 'reload schema';
select case when exists (select 1 from pg_extension where extname = 'pg_cron') then 'Ready: planned services are prepared every morning.'
            else 'Ready: planned services are prepared when the app is opened.' end as result;
