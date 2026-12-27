-- KARVAN: accepted quotes, the parts database and plans from the vehicle's use. Run after 023_client_history.sql. Safe to run again.
begin;

-- 1. A quote the client accepted is never asked for again ----------------------------------------------
-- Accepted, and the price has not gone up since.
create or replace function public.order_accepted(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select w.client_confirmed_at is not null and coalesce((select q.status = 'accepted' and q.total >= w.labour_cost + w.parts_cost
    from public.quotes q where q.work_order_id = w.id and q.status <> 'replaced' order by q.created_at desc limit 1), true)
  from public.work_orders w where w.id = p_order
$$;

-- The client accepted while the technician was not available: the admin chooses one and the job goes on.
create or replace function public.approve_accepted_order(p_order uuid, p_technician uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  perform 1 from public.work_orders where id = p_order and organization_id = public.current_org_id() and status = 'open' for update;
  if not found then raise exception 'This order is no longer open. Refresh the list.'; end if;
  if not public.order_accepted(p_order) then raise exception 'The client has not accepted this price yet.'; end if;
  update public.work_orders set assigned_to = p_technician where id = p_order and assigned_to is distinct from p_technician;
  update public.work_orders set status = 'approved' where id = p_order and status = 'open';
end $$;

-- As in 021. The only change: an accepted order that waits for a technician is not "waiting for quote".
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
    v_stage := 'inspection';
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

-- 2. The parts database ----------------------------------------------------------------------------------
-- Every part has three frequencies: normal, hard and severe use. An empty one is worked out:
-- 80% and 70% of the normal km for a general row, the same value for a row of one make and model.
alter table public.service_templates
  add column if not exists hard_km bigint check (hard_km > 0), add column if not exists hard_months int check (hard_months > 0),
  add column if not exists severe_km bigint check (severe_km > 0), add column if not exists severe_months int check (severe_months > 0);
alter table public.service_programs
  add column if not exists usage_conditions text[] not null default '{}', -- short_trips, dust, idling
  add column if not exists usage_inputs jsonb; -- what was typed in the form
alter table public.maintenance_plans add column if not exists frequency text check (frequency in ('normal','hard','severe','custom'));

-- More parts to choose from. "active" means: in every new plan. General values, not a manufacturer's schedule.
insert into public.service_templates(organization_id, code, name, name_en, fuels, interval_km, interval_months, duration_minutes, steps, active)
select o.id, x.code, x.sq, x.en, x.fuels::text[], x.km, x.months, x.minutes, x.steps, false from public.organizations o cross join (values
  ('front_pads', 'Ferodot e përparme', 'Front brake pads', null, 40000, null, 60, E'Mat trashësinë e ferodove dhe disqeve\nNdërro ferodot\nTesto frenimin'),
  ('rear_pads', 'Ferodot e pasme', 'Rear brake pads', null, 60000, null, 60, E'Mat trashësinë e ferodove dhe disqeve\nNdërro ferodot\nTesto frenimin'),
  ('brake_discs', 'Disqet e frenave', 'Brake discs', null, 80000, null, 90, null),
  ('tyres', 'Gomat', 'Tyres', null, 50000, 60, 60, E'Ndërro gomat\nBalanco rrotat\nVendos presionin e duhur'),
  ('alignment', 'Drejtimi i rrotave', 'Wheel alignment', null, 30000, 24, 45, null),
  ('battery', 'Bateria', 'Battery', null, null, 48, 20, null),
  ('wipers', 'Fshirëset e xhamit', 'Wiper blades', null, null, 12, 10, null),
  ('drive_belt', 'Rripi i jashtëm (alternatori)', 'Drive belt', '{diesel,petrol,hybrid,lpg}', 90000, 60, 60, null),
  ('water_pump', 'Pompa e ujit', 'Water pump', '{diesel,petrol,hybrid,lpg}', 100000, 60, 120, null),
  ('glow_plugs', 'Kandeletat', 'Glow plugs', '{diesel}', 100000, null, 60, null),
  ('shocks', 'Amortizatorët', 'Shock absorbers', null, 100000, null, 150, null),
  ('ac_service', 'Servisi i kondicionerit', 'Air conditioning service', null, null, 24, 60, null)
) x(code, sq, en, fuels, km, months, minutes, steps)
where not exists (select 1 from public.service_templates t where t.organization_id = o.id and t.code = x.code);

-- What this vehicle can have in its plan, with the frequency for every kind of use.
drop function if exists public.service_catalogue(uuid) cascade;
create function public.service_catalogue(p_vehicle uuid) returns table (code text, name text, name_en text, steps text, minutes int, parts_price numeric, labour_price numeric, active boolean, exact boolean,
  normal_km bigint, normal_months int, hard_km bigint, hard_months int, severe_km bigint, severe_months int)
language sql stable security definer set search_path = public as $$
  select t.code, t.name, t.name_en, t.steps, t.duration_minutes, t.parts_price, t.labour_price, t.active, t.make is not null, t.interval_km, t.interval_months,
    coalesce(t.hard_km, case when t.make is null and t.interval_km is not null then greatest(1000, round(t.interval_km * 0.8 / 1000) * 1000) else t.interval_km end)::bigint, coalesce(t.hard_months, t.interval_months),
    coalesce(t.severe_km, case when t.make is null and t.interval_km is not null then greatest(1000, round(t.interval_km * 0.7 / 1000) * 1000) else t.interval_km end)::bigint, coalesce(t.severe_months, t.interval_months)
  from (select distinct on (s.code) s.* from public.vehicles v join public.service_templates s on s.organization_id = v.organization_id
    where v.id = p_vehicle
      and (s.make is null or lower(btrim(s.make)) = lower(btrim(v.make)))
      and (s.model is null or lower(btrim(s.model)) = lower(btrim(v.model)) or starts_with(lower(btrim(v.model)), lower(btrim(s.model)) || ' '))
      -- fuel not known yet: leave out what belongs to one kind of engine
      and (s.fuels is null or v.fuel_type = any (s.fuels) or (v.fuel_type is null and cardinality(s.fuels) > 3))
    order by s.code, s.model is null, length(s.model) desc, s.make is null) t
$$;

create or replace function public.service_interval(c record, p_level text, out km bigint, out months int) language plpgsql immutable as $$
begin
  km := case p_level when 'severe' then c.severe_km when 'hard' then c.hard_km else c.normal_km end;
  months := case p_level when 'severe' then c.severe_months when 'hard' then c.hard_months else c.normal_months end;
end $$;

-- City use counts as hard and full load as severe. Every harder condition is one step more.
create or replace function public.service_level(p_usage text, p_conditions text[]) returns text language sql immutable as $$
  select (array['normal','hard','severe'])[1 + least(2, case p_usage when 'FULL LOAD' then 2 when 'HIGHWAY' then 0 else 1 end + coalesce(cardinality(p_conditions), 0))]
$$;

-- Existing plans: the frequency they already match; anything else was set by the admin and stays.
update public.maintenance_plans p set frequency = coalesce((select l from public.service_catalogue(p.vehicle_id) c cross join unnest(array['normal','hard','severe']) l
    cross join lateral public.service_interval(c, l) k join public.vehicles v on v.id = p.vehicle_id left join public.service_programs g on g.vehicle_id = v.id
    where c.code = p.code and (k.km, k.months * 30) is not distinct from (p.interval_km, p.interval_days)
    order by l <> public.service_level(v.usage_category, g.usage_conditions), l limit 1), 'custom')
where p.frequency is null and p.code is not null;

create or replace function public.make_service_program(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; v_level text;
begin
  select * into v from public.vehicles where id = p_vehicle for update;
  if not found or v.status in ('inactive','sold') then return; end if;
  insert into public.service_programs(vehicle_id, organization_id, started_km, technician_id)
  select v.id, v.organization_id, v.current_odometer, (select i.performed_by from public.inspections i join public.profiles t on t.id = i.performed_by
    where i.vehicle_id = v.id and t.active and t.role = 'technician' order by i.started_at desc limit 1)
  on conflict (vehicle_id) do nothing;
  select * into p from public.service_programs where vehicle_id = v.id;
  if p.status <> 'review' then return; end if;

  v_level := public.service_level(v.usage_category, p.usage_conditions); -- harder use, shorter intervals
  delete from public.maintenance_plans where vehicle_id = v.id and code is not null and not active;
  insert into public.maintenance_plans(organization_id, vehicle_id, code, name, name_en, steps, interval_km, interval_days, parts_price, labour_price, duration_minutes, frequency, next_due_km, next_due_at, active)
  select v.organization_id, v.id, c.code, c.name, c.name_en, c.steps, k.km, k.months * 30, c.parts_price, c.labour_price, c.minutes, v_level,
         p.started_km + k.km, (p.started_at at time zone 'Europe/Tirane')::date + k.months * 30, false
  from public.service_catalogue(v.id) c cross join lateral public.service_interval(c, v_level) k
  where c.active and not exists (select 1 from public.maintenance_plans m where m.vehicle_id = v.id and (m.code = c.code or lower(btrim(m.name)) = lower(btrim(c.name))));
end $$;

create or replace function public.save_service_program(p_vehicle uuid, p_items jsonb, p_technician uuid default null, p_km_month int default null,
  p_auto boolean default true, p_remember boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; x jsonb; r record; v_id uuid; v_ids uuid[] := '{}'; v_code text; t record;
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
      coalesce((x->>'parts_price')::numeric, 0) as parts, coalesce((x->>'labour_price')::numeric, 0) as labour, coalesce((x->>'active')::boolean, true) as active,
      case when x->>'frequency' in ('normal','hard','severe') then x->>'frequency' else 'custom' end as frequency, nullif(x->>'code', '') as code into r;
    if r.name = '' then raise exception 'Enter the name of every service.'; end if;
    if r.km is null and r.months is null then raise exception 'Enter an interval in km or months for every service.'; end if;
    if r.km < 0 or r.months < 0 or r.parts < 0 or r.labour < 0 then raise exception 'Check the intervals and prices.'; end if;
    if r.last_km > v.current_odometer or r.last_at > public.service_today() then raise exception 'The last service cannot be after today or above the current mileage.'; end if;
    if r.id is not null then
      select id, code into v_id, v_code from public.maintenance_plans where id = r.id and vehicle_id = v.id;
      if not found then raise exception 'This plan was changed. Open it again.'; end if;
    else v_id := gen_random_uuid(); v_code := null; end if;
    -- chosen from the parts database: keeps its code, steps and time
    if v_code is null and r.code is not null and not exists (select 1 from public.maintenance_plans where vehicle_id = v.id and code = r.code) then
      select c.code into v_code from public.service_catalogue(v.id) c where c.code = r.code;
    end if;
    v_code := coalesce(v_code, gen_random_uuid()::text);
    select c.steps, c.minutes into t from public.service_catalogue(v.id) c where c.code = v_code;
    insert into public.maintenance_plans(id, organization_id, vehicle_id, code, name, name_en, interval_km, interval_days, last_done_km, last_done_at, parts_price, labour_price, active, frequency, steps, duration_minutes, next_due_km, next_due_at)
    values (v_id, v.organization_id, v.id, v_code, r.name, r.name_en, r.km, r.months * 30, r.last_km, r.last_at, r.parts, r.labour, r.active, r.frequency, t.steps, coalesce(t.minutes, 30),
      coalesce(r.last_km, p.started_km) + r.km, coalesce(r.last_at, (p.started_at at time zone 'Europe/Tirane')::date) + r.months * 30)
    on conflict (id) do update set code = excluded.code, name = excluded.name, name_en = excluded.name_en, interval_km = excluded.interval_km, interval_days = excluded.interval_days,
      last_done_km = excluded.last_done_km, last_done_at = excluded.last_done_at, parts_price = excluded.parts_price, labour_price = excluded.labour_price, active = excluded.active, frequency = excluded.frequency,
      next_due_km = excluded.next_due_km, next_due_at = excluded.next_due_at,
      snoozed_until = case when (excluded.next_due_km, excluded.next_due_at) is distinct from (maintenance_plans.next_due_km, maintenance_plans.next_due_at) then null else maintenance_plans.snoozed_until end;
    v_ids := v_ids || v_id;
    if p_remember then
      insert into public.service_templates(organization_id, code, name, name_en, make, model, fuels, interval_km, interval_months, hard_km, hard_months, severe_km, severe_months, parts_price, labour_price, steps, duration_minutes, active)
      select v.organization_id, m.code, m.name, m.name_en, btrim(v.make), btrim(v.model),
        (select g.fuels from public.service_templates g where g.organization_id = v.organization_id and g.code = m.code order by g.make is not null limit 1),
        case when k.own then m.interval_km else c.normal_km end, case when k.own then r.months else c.normal_months end,
        case when not k.own then c.hard_km end, case when not k.own then c.hard_months end, case when not k.own then c.severe_km end, case when not k.own then c.severe_months end,
        m.parts_price, m.labour_price, m.steps, m.duration_minutes, m.active
      from public.maintenance_plans m left join public.service_catalogue(v.id) c on c.code = m.code
      cross join lateral (select m.frequency = 'custom' or c.code is null as own) k where m.id = v_id
      on conflict (organization_id, code, lower(coalesce(make, '')), lower(coalesce(model, ''))) do update set name = excluded.name, name_en = excluded.name_en,
        interval_km = excluded.interval_km, interval_months = excluded.interval_months, hard_km = excluded.hard_km, hard_months = excluded.hard_months,
        severe_km = excluded.severe_km, severe_months = excluded.severe_months, parts_price = excluded.parts_price, labour_price = excluded.labour_price, active = excluded.active;
    end if;
  end loop;
  delete from public.maintenance_plans where vehicle_id = v.id and not (id = any (v_ids));
  -- a request that no longer matches the plan cannot be accepted any more
  update public.service_approvals set status = 'replaced' where vehicle_id = v.id and status = 'sent' and items <> public.service_plan_items(v.id);
  perform public.run_service_plans_for(v.organization_id);
end $$;

create or replace function public.vehicle_service_options(p_vehicle uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_admin() or not exists (select 1 from public.vehicles where id = p_vehicle and organization_id = public.current_org_id()) then raise exception 'Vehicle not found.'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(c) order by c.name), '[]') from public.service_catalogue(p_vehicle) c);
end $$;

-- 3. The plan from the vehicle's use ---------------------------------------------------------------------
-- Without p_save nothing changes: the form shows the result first. Services with their own values keep them.
create or replace function public.plan_from_usage(p_vehicle uuid, p_km_month int, p_usage text, p_conditions text[], p_fuel text, p_inputs jsonb, p_save boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; v_level text; v_result jsonb; v_today date := public.service_today(); v_conditions text[];
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_km_month is null or p_km_month not between 1 and 40000 then raise exception 'Check the km: the result must be between 1 and 40,000 km per month.'; end if;
  if p_usage is null or p_usage not in ('CITY','HIGHWAY','FULL LOAD') then raise exception 'Choose how the vehicle is used.'; end if;
  if p_fuel is null or p_fuel not in ('diesel','petrol','hybrid','electric','lpg') then raise exception 'Choose the fuel.'; end if;
  select array_agg(distinct x) into v_conditions from unnest(p_conditions) x where x in ('short_trips','dust','idling');
  v_conditions := coalesce(v_conditions, '{}');
  select * into v from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() and status not in ('inactive','sold') for update;
  if not found then raise exception 'Vehicle not found.'; end if;
  v_level := public.service_level(p_usage, v_conditions);

  begin
    update public.vehicles set usage_category = p_usage, fuel_type = p_fuel where id = v.id;
    perform public.make_service_program(v.id);
    update public.service_programs set km_per_month = p_km_month, usage_conditions = v_conditions, usage_inputs = p_inputs where vehicle_id = v.id returning * into p;
    if p.status = 'review' then
      perform public.make_service_program(v.id); -- proposed again, for this use
    else
      update public.maintenance_plans m set interval_km = k.km, interval_days = k.months * 30, frequency = v_level,
        next_due_km = coalesce(m.last_done_km, p.started_km) + k.km, next_due_at = coalesce(m.last_done_at, (p.started_at at time zone 'Europe/Tirane')::date) + k.months * 30,
        snoozed_until = case when (m.interval_km, m.interval_days) is not distinct from (k.km, k.months * 30) then m.snoozed_until end
      from public.service_catalogue(v.id) c cross join lateral public.service_interval(c, v_level) k
      where m.vehicle_id = v.id and m.code = c.code and m.frequency <> 'custom';
    end if;
    update public.maintenance_plans set expected_at = null where vehicle_id = v.id; -- worked out again by the trigger

    select jsonb_build_object('level', v_level, 'km_month', p_km_month, 'services', coalesce(jsonb_agg(jsonb_build_object('sq', m.name, 'en', coalesce(m.name_en, m.name), 'km', m.interval_km,
        'months', round(m.interval_days / 30.0), 'custom', m.frequency = 'custom', 'expected_at', m.expected_at, 'price', m.parts_price + m.labour_price,
        'per_year', round(greatest(coalesce(p_km_month * 12.0 / m.interval_km, 0), coalesce(365.0 / m.interval_days, 0)), 2)) order by m.expected_at, m.name), '[]')) into v_result
    from public.maintenance_plans m where m.vehicle_id = v.id and (m.active or p.status = 'review');
    if not p_save then raise exception using errcode = 'KV001', message = v_result::text; end if;
  exception when sqlstate 'KV001' then return v_result; -- only a preview: everything above is undone
  end;

  if p.status <> 'review' then
    update public.service_approvals set status = 'replaced' where vehicle_id = v.id and status = 'sent' and items <> public.service_plan_items(v.id);
    perform public.run_service_plans_for(v.organization_id);
  end if;
  return v_result;
end $$;

do $$ declare f text; begin
  foreach f in array array['order_accepted(uuid)','refresh_vehicle_status(uuid)','service_catalogue(uuid)','service_interval(record,text)','service_level(text,text[])','make_service_program(uuid)',
    'approve_accepted_order(uuid,uuid)','save_service_program(uuid,jsonb,uuid,int,boolean,boolean)','vehicle_service_options(uuid)','plan_from_usage(uuid,int,text,text[],text,jsonb,boolean)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f ~ '^(approve_accepted|save_service|vehicle_service|plan_from)' then execute 'grant execute on function public.' || f || ' to authenticated'; end if;
  end loop;
end $$;

-- Orders that were accepted but never went on: approved now when the technician is available, and the vehicle status is corrected.
do $$ declare w record; begin
  for w in select id, vehicle_id from public.work_orders where status = 'open' and client_confirmed_at is not null and (source_inspection_id is not null or parent_order_id is not null) loop
    if public.order_accepted(w.id) then
      begin update public.work_orders set status = 'approved' where id = w.id;
      exception when raise_exception then null; -- the notification asks the admin for a technician
      end;
    end if;
    perform public.refresh_vehicle_status(w.vehicle_id);
  end loop;
end $$;
commit;
