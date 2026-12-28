-- KARVAN: planned services are grouped into as few visits as possible. Run after 033_technician_hand_over.sql. Safe to run more than once.
-- A service may be done earlier to share a visit, never later. How much earlier: up to group_days, and at most a quarter of its own
-- interval (or 30 days). Vehicles of the same client share the day of the visit; each vehicle keeps its own work order.
begin;

alter table public.service_programs add column if not exists group_days int not null default 90;
alter table public.service_programs drop constraint if exists service_programs_group_days_check;
alter table public.service_programs add constraint service_programs_group_days_check check (group_days in (30, 60, 90));

-- 1. When each service is due, how often it comes back, and how many days earlier it may be done.
-- A unit is a client with all their vehicles, or one vehicle without a client.
create or replace function public.service_windows(p_org uuid, p_review boolean default false) returns table(plan_id uuid, vehicle_id uuid, unit uuid, status text, due date, every int, early int)
language sql stable security definer set search_path = public as $$
  select x.id, x.vehicle_id, x.unit, x.status, greatest(x.expected_at, x.snoozed_until), x.every, least(x.group_days, greatest(30, x.every / 4))
  from (select m.id, m.vehicle_id, coalesce(v.customer_id, v.id) as unit, g.status, g.group_days, m.expected_at, m.snoozed_until,
          greatest(7, least(3650, m.interval_days, floor(m.interval_km / public.vehicle_km_per_month(v.id) * 30)))::int as every
        from public.maintenance_plans m join public.service_programs g on g.vehicle_id = m.vehicle_id join public.vehicles v on v.id = m.vehicle_id
        where m.organization_id = p_org and v.status not in ('inactive','sold') and m.expected_at is not null
          -- in a proposal every service counts; only the admin sees it
          and ((g.status = 'active' and m.active) or (g.status = 'review' and p_review))) x
$$;

-- 2. The visits of the next months, worked out. Nothing is saved.
create or replace function public.service_visits(p_org uuid, p_unit uuid, p_review boolean, p_months int default 12) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.service_today(); v_end date := public.service_today() + make_interval(months => p_months); v_day date; v_out jsonb := '[]'; v_now jsonb; w jsonb := '{}'; o record; n int := 0;
begin
  -- w: the next due date of each service, moved on after every visit
  select coalesce(jsonb_object_agg(plan_id, jsonb_build_object('due', due, 'every', every, 'early', early)), '{}') into w
    from public.service_windows(p_org, p_review) where unit = p_unit;
  -- appointments that exist already
  for o in select x.id, x.vehicle_id, x.appointment_at, x.appointment_state, (coalesce(x.second_visit_at, x.appointment_at) at time zone 'Europe/Tirane')::date as day, array_agg(l.plan_id) as plans
             from public.work_orders x join public.vehicles v on v.id = x.vehicle_id join public.work_order_plans l on l.work_order_id = x.id
            where x.organization_id = p_org and coalesce(v.customer_id, v.id) = p_unit and x.planned_service and x.status not in ('completed','cancelled') and x.appointment_at is not null
            group by x.id, x.vehicle_id order by x.appointment_at, x.id loop
    v_out := v_out || jsonb_build_object('day', o.day, 'order_id', o.id, 'at', o.appointment_at, 'state', o.appointment_state, 'plans', to_jsonb(o.plans));
    select w || coalesce(jsonb_object_agg(k, w->k || jsonb_build_object('due', greatest(o.day, v_today) + (w->k->>'every')::int)), '{}') into w from unnest(o.plans::text[]) k where w ? k;
  end loop;
  loop
    select min((x.value->>'due')::date) into v_day from jsonb_each(w) x;
    exit when v_day is null or n >= 200;
    v_day := greatest(v_day, v_today + 2);
    if extract(isodow from v_day) = 7 then v_day := v_day + 1; end if;
    exit when v_day > v_end;
    select jsonb_agg(x.key order by x.key) into v_now from jsonb_each(w) x where (x.value->>'due')::date - (x.value->>'early')::int <= v_day;
    v_out := v_out || jsonb_build_object('day', v_day, 'order_id', null, 'at', null, 'state', null, 'plans', v_now);
    select w || jsonb_object_agg(k, w->k || jsonb_build_object('due', v_day + (w->k->>'every')::int)) into w from jsonb_array_elements_text(v_now) k;
    n := n + 1;
  end loop;
  return v_out;
end $$;

-- One line for each vehicle in a visit, with its services.
create or replace function public.service_timeline_rows(p_org uuid, p_unit uuid, p_review boolean) returns table(day date, vehicle_id uuid, plate text, vehicle text, customer text, order_id uuid, at timestamptz, state text, minutes int, price numeric, services jsonb)
language sql stable security definer set search_path = public as $$
  select (x.v->>'day')::date, c.id, c.registration::text, concat_ws(' ', c.make, c.model), k.name::text, (x.v->>'order_id')::uuid, (x.v->>'at')::timestamptz, x.v->>'state',
    sum(m.duration_minutes)::int, sum(m.parts_price + m.labour_price),
    jsonb_agg(jsonb_build_object('sq', m.name, 'en', coalesce(nullif(m.name_en, ''), m.name)) order by m.name, m.id)
  from (select distinct unit from public.service_windows(p_org, p_review) where p_unit is null or unit = p_unit) u
  cross join lateral jsonb_array_elements(public.service_visits(p_org, u.unit, p_review)) with ordinality x(v, n)
  cross join lateral jsonb_array_elements_text(x.v->'plans') i(id)
  join public.maintenance_plans m on m.id = i.id::uuid join public.vehicles c on c.id = m.vehicle_id left join public.customers k on k.id = c.customer_id
  group by x.v, x.n, u.unit, c.id, k.name
$$;

-- 3. For the admin: the timeline of one vehicle, or of all of them. "separate" is the number of visits without grouping.
create or replace function public.service_timeline(p_vehicle uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); v_unit uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_vehicle is not null then
    select coalesce(customer_id, id) into v_unit from public.vehicles where id = p_vehicle and organization_id = v_org;
    if not found then raise exception 'Vehicle not found.'; end if;
  end if;
  return (with rows as materialized (select t.*, coalesce(c.customer_id, c.id) as unit from public.service_timeline_rows(v_org, v_unit, true) t join public.vehicles c on c.id = t.vehicle_id)
  select jsonb_build_object(
    'visits', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('with', (select coalesce(jsonb_agg(distinct z.plate), '[]') from rows z where z.day = r.day and z.unit = r.unit and z.vehicle_id <> r.vehicle_id)) order by r.day, r.customer, r.plate), '[]') from rows r
      where p_vehicle is null or r.vehicle_id = p_vehicle),
    'separate', (select count(*) from (select distinct s.vehicle_id, d::date from public.service_windows(v_org, true) s
        cross join lateral generate_series(greatest(s.due, public.service_today() + 2)::timestamp, public.service_today() + interval '12 months', make_interval(days => s.every)) d
      where p_vehicle is null or s.vehicle_id = p_vehicle) y)));
end $$;

-- 4. For the client: only their own vehicles, only plans the admin has checked.
create or replace function public.client_timeline() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', t.day, 'plate', t.plate, 'vehicle', t.vehicle, 'services', t.services) order by t.day, t.plate), '[]')
  from public.client_accounts a cross join lateral public.service_timeline_rows(a.organization_id, a.customer_id, false) t
  where a.user_id = auth.uid() and a.active
$$;
create or replace function public.get_plan_timeline(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', t.day, 'services', t.services) order by t.day), '[]')
  from public.vehicles v cross join lateral public.service_timeline_rows(v.organization_id, coalesce(v.customer_id, v.id), false) t
  where v.id = public.service_link_vehicle(p_token) and t.vehicle_id = v.id
$$;

create or replace function public.set_service_grouping(p_vehicle uuid, p_days int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if p_days is null or p_days not in (30, 60, 90) then raise exception 'Choose 1, 2 or 3 months.'; end if;
  update public.service_programs set group_days = p_days where vehicle_id = p_vehicle and organization_id = public.current_org_id();
  if not found then raise exception 'Vehicle not found.'; end if;
end $$;

-- 5. The work order of one vehicle: 10 days ahead, or earlier to share the visit of another vehicle of the same client. As in 021, except for the choice of day and services.
create or replace function public.make_planned_order(p_vehicle uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype; p public.service_programs%rowtype; v_tech public.profiles%rowtype; v_first date; v_day date; v_ids uuid[]; v_minutes int; v_order uuid; v_today date := public.service_today();
begin
  select * into v from public.vehicles where id = p_vehicle;
  select * into p from public.service_programs where vehicle_id = p_vehicle;
  select min(expected_at) into v_first from public.maintenance_plans where vehicle_id = v.id and active and coalesce(snoozed_until, v_today) <= v_today and not public.plan_has_order(id);
  if v_first is null then return null; end if;
  -- the visit of another vehicle of this client, when nothing here would be late and something may already be done
  if v.customer_id is not null and not exists (select 1 from public.work_orders where vehicle_id = v.id and planned_service and status not in ('completed','cancelled')) then
    select min(d.day) into v_day from public.work_orders w join public.vehicles x on x.id = w.vehicle_id
      cross join lateral (select (w.appointment_at at time zone 'Europe/Tirane')::date as day) d
     where w.organization_id = v.organization_id and x.customer_id = v.customer_id and x.id <> v.id and w.planned_service and w.status in ('open','approved')
       and w.appointment_state in ('proposed','confirmed') and d.day between v_today + 2 and greatest(v_first, v_today + 2)
       and exists (select 1 from public.service_windows(v.organization_id) s join public.maintenance_plans m on m.id = s.plan_id
                    where s.vehicle_id = v.id and m.active and coalesce(m.snoozed_until, v_today) <= v_today and m.expected_at - s.early <= d.day);
  end if;
  if v_day is null then
    if v_first > v_today + 10 then return null; end if;
    v_day := greatest(v_first, v_today + 2);
  end if;
  -- every service that may be done on that day is done in this visit
  select array_agg(m.id order by m.expected_at, m.name), least(600, greatest(60, sum(m.duration_minutes)))::int into v_ids, v_minutes
    from public.maintenance_plans m join public.service_windows(v.organization_id) s on s.plan_id = m.id
   where m.vehicle_id = v.id and m.active and coalesce(m.snoozed_until, v_today) <= v_today and not public.plan_has_order(m.id) and m.expected_at - s.early <= v_day;
  if v_ids is null then return null; end if;
  select * into v_tech from public.profiles where id = p.technician_id and active and role = 'technician';

  insert into public.work_orders(organization_id, vehicle_id, customer_id, order_number, title, complaint, status, priority, visit_type, duration_minutes,
    appointment_at, appointment_state, planned_service, procedure_instructions, checklist, odometer_in, assigned_to, technician_name, created_by, maintenance_plan_id)
  select v.organization_id, v.id, v.customer_id, 'WO-SP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'Servis i planifikuar',
    (select string_agg(m.name, E'\n' order by m.expected_at, m.name) from public.maintenance_plans m where m.id = any (v_ids)), 'open', 'info', 'repair', v_minutes,
    public.free_service_time(v.organization_id, v_tech.id, v_day, v_minutes), 'proposed', true,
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

-- As in 021, except for the order: the vehicle due first sets the day, the others join it.
create or replace function public.run_service_plans_for(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('service-plans'), hashtext(p_org::text)); -- two people opening the app never make two orders
  for r in select g.vehicle_id from public.service_programs g join public.vehicles v on v.id = g.vehicle_id
            where g.organization_id = p_org and g.status = 'active' and v.status not in ('inactive','sold')
            order by (select min(m.expected_at) from public.maintenance_plans m where m.vehicle_id = g.vehicle_id and m.active) nulls last, g.vehicle_id loop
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

do $$ declare f text; begin
  foreach f in array array['service_windows(uuid,boolean)','service_visits(uuid,uuid,boolean,int)','service_timeline_rows(uuid,uuid,boolean)','make_planned_order(uuid)','run_service_plans_for(uuid)',
    'service_timeline(uuid)','client_timeline()','get_plan_timeline(text)','set_service_grouping(uuid,int)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f ~ '^(service_timeline\(|client_timeline|get_plan_timeline|set_service_grouping)' then execute 'grant execute on function public.' || f || ' to authenticated' || case when f like 'get_plan%' then ', anon' else '' end; end if;
  end loop;
end $$;
commit;
