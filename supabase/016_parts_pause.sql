-- Run once, after 015_closing_and_handover.sql. Safe to run again.
-- A job can pause until parts arrive. The second visit goes on the calendar;
-- if its date is not known yet, the admin is asked to set it.
begin;

alter table public.work_orders
  add column if not exists parts_waiting_since timestamptz,
  add column if not exists parts_note text,
  add column if not exists second_visit_at timestamptz;
-- filled in by the technician at the end of the inspection, then copied to the work order
alter table public.inspections
  add column if not exists parts_waiting boolean not null default false,
  add column if not exists parts_note text,
  add column if not exists second_visit_at timestamptz;

alter table public.vehicles drop constraint if exists vehicles_stage_check;
alter table public.vehicles add constraint vehicles_stage_check check (stage in
  ('inspection','quote','client','declined','parts','visit','repair','final_check','ready','unrepaired','codes','operational'));

-- 1. The pause and the order status stay in step --------------------------------
create or replace function public.sync_parts_pause() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.inspections%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.source_inspection_id is not null then
      select * into i from public.inspections where id = new.source_inspection_id;
      if i.parts_waiting then
        new.parts_waiting_since := now();
        new.parts_note := i.parts_note;
        new.second_visit_at := i.second_visit_at;
      end if;
    end if;
    return new;
  end if;
  if new.status = 'waiting_parts' and old.status <> 'waiting_parts' then
    new.parts_waiting_since := coalesce(new.parts_waiting_since, now());
  elsif old.status = 'waiting_parts' and new.status <> 'waiting_parts' then
    new.parts_waiting_since := null;
  end if;
  if new.status in ('completed','cancelled') and old.status not in ('completed','cancelled') then
    new.parts_waiting_since := null;
    if new.second_visit_at > now() then new.second_visit_at := null; end if;
  end if;
  if new.technician_submitted_at is not null and old.technician_submitted_at is null and new.parts_waiting_since is not null then
    raise exception 'This job is waiting for parts.';
  end if;
  return new;
end $$;
drop trigger if exists sync_parts_pause on public.work_orders;
create trigger sync_parts_pause before insert or update on public.work_orders
  for each row execute function public.sync_parts_pause();

-- 2. Actions: pause or set the date, parts arrived, vehicle is back ----------------
create or replace function public.parts_order_for_update(p_order uuid) returns public.work_orders
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype;
begin
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or not (public.is_org_admin() or coalesce(public.current_role() = 'technician' and w.assigned_to = auth.uid(), false)) then
    raise exception 'Only the admin or the assigned technician can do this.';
  end if;
  if w.status not in ('open','approved','in_progress','waiting_parts') or w.technician_submitted_at is not null then
    raise exception 'This job can no longer be paused.';
  end if;
  if w.status = 'open' and not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  return w;
end $$;
revoke all on function public.parts_order_for_update(uuid) from public, anon, authenticated;

create or replace function public.pause_for_parts(p_order uuid, p_visit timestamptz default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype;
begin
  w := public.parts_order_for_update(p_order);
  if p_visit < now() - interval '1 day' then raise exception 'The visit date cannot be in the past.'; end if;
  update public.work_orders set
    parts_waiting_since = coalesce(w.parts_waiting_since, now()), second_visit_at = p_visit,
    parts_note = nullif(left(btrim(p_note), 500), ''),
    status = case when w.status = 'open' then w.status else 'waiting_parts'::public.job_status end
  where id = w.id;
end $$;

create or replace function public.parts_arrived(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype;
begin
  w := public.parts_order_for_update(p_order);
  update public.work_orders set parts_waiting_since = null,
    status = case when w.status = 'open' then w.status else 'in_progress'::public.job_status end
  where id = w.id;
end $$;

create or replace function public.vehicle_returned(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype;
begin
  w := public.parts_order_for_update(p_order);
  update public.work_orders set parts_waiting_since = null, second_visit_at = now(),
    status = case when w.status = 'open' then w.status else 'in_progress'::public.job_status end
  where id = w.id;
end $$;
revoke all on function public.pause_for_parts(uuid, timestamptz, text), public.parts_arrived(uuid), public.vehicle_returned(uuid) from public, anon;
grant execute on function public.pause_for_parts(uuid, timestamptz, text), public.parts_arrived(uuid), public.vehicle_returned(uuid) to authenticated;

-- 3. The stage of a car, now with the pause -----------------------------------------
-- parts: waiting for parts. visit: the parts are here and the car returns on a later day.
-- While the client has not accepted yet, a paused car has status "attention", otherwise "maintenance".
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
     where vehicle_id = p_vehicle and status = 'open' order by created_at desc limit 1;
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
revoke all on function public.refresh_vehicle_status(uuid) from public, anon, authenticated;

update public.work_orders set parts_waiting_since = coalesce(updated_at, now()) where status = 'waiting_parts' and parts_waiting_since is null;
do $$ declare v uuid; begin for v in select id from public.vehicles loop perform public.refresh_vehicle_status(v); end loop; end $$;
commit;
