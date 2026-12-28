-- KARVAN: a job whose parts are not in storage cannot start. Run after 029_parts_during_repair.sql. Safe to run more than once.
-- The job shows as waiting for parts, and opens by itself when every part is in storage. A job that has started is not stopped.
begin;

alter table public.work_orders add column if not exists parts_missing boolean not null default false; -- kept by refresh_missing_parts only

-- The parts a job needs that storage cannot give it. Older jobs get the stock first, as in job_parts_status.
-- A part without a part number is not in storage either.
create or replace function public.orders_missing_parts(p_org uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct r.work_order_id from (
    select j.work_order_id, j.part_id, sum(j.quantity) over (partition by j.part_id order by w.created_at, j.created_at, j.id) as upto
    from public.job_parts j join public.work_orders w on w.id = j.work_order_id
    where j.organization_id = p_org and j.used_at is null and j.approved_at is not null and w.status not in ('completed','cancelled') and public.job_needs_parts(w)
  ) r left join public.parts p on p.id = r.part_id
  where p.id is null or r.upto > p.quantity
$$;

create or replace function public.guard_missing_parts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.parts_missing := false; return new; end if;
  if coalesce(current_setting('karvan.missing_parts', true), '') = 'on' then return new; end if;
  new.parts_missing := old.parts_missing;
  if old.parts_missing and public.current_role()::text = 'technician' then raise exception 'This job cannot start yet: its parts are not in storage.'; end if;
  if new.status = 'in_progress' and (old.status = 'approved' or (old.status = 'waiting_parts' and old.parts_missing))
     and new.id in (select public.orders_missing_parts(new.organization_id)) then
    raise exception 'This job cannot start yet: its parts are not in storage.';
  end if;
  if new.status not in ('approved','waiting_parts') then new.parts_missing := false; end if;
  return new;
end $$;
drop trigger if exists guard_missing_parts on public.work_orders;
create trigger guard_missing_parts before insert or update on public.work_orders for each row execute function public.guard_missing_parts();

create or replace function public.refresh_missing_parts(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_setting text := coalesce(current_setting('karvan.missing_parts', true), '');
begin
  perform set_config('karvan.missing_parts', 'on', true);
  with missing as (select x from public.orders_missing_parts(p_org) x)
    update public.work_orders o set parts_missing = not o.parts_missing
     where o.organization_id = p_org and (o.status = 'approved' or (o.status = 'waiting_parts' and o.parts_missing))
       and o.parts_missing <> (o.id in (select x from missing)); -- the status of the vehicle follows
  perform set_config('karvan.missing_parts', v_setting, true);
end $$;

-- At the end of the change, so the jobs are compared with the final stock.
create or replace function public.missing_parts_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.current_role()::text = 'technician' then return null; end if; -- cannot change stock or approve parts
  perform public.refresh_missing_parts(case when tg_op = 'DELETE' then old.organization_id else new.organization_id end);
  return null;
end $$;
drop trigger if exists missing_parts_jobs on public.job_parts;
create constraint trigger missing_parts_jobs after insert or update or delete on public.job_parts deferrable initially deferred for each row execute function public.missing_parts_changed();
drop trigger if exists missing_parts_stock on public.parts;
create constraint trigger missing_parts_stock after update on public.parts deferrable initially deferred for each row
  when (old.quantity is distinct from new.quantity) execute function public.missing_parts_changed();
drop trigger if exists missing_parts_orders on public.work_orders;
create constraint trigger missing_parts_orders after update on public.work_orders deferrable initially deferred for each row
  when ((old.status, old.parts_waiting_since) is distinct from (new.status, new.parts_waiting_since)) execute function public.missing_parts_changed();

-- As in 025. The only change: a job without its parts is "waiting for parts".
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

do $$ declare f text; r record; begin
  foreach f in array array['orders_missing_parts(uuid)','guard_missing_parts()','refresh_missing_parts(uuid)','missing_parts_changed()','refresh_vehicle_status(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  for r in select id from public.organizations loop perform public.refresh_missing_parts(r.id); end loop; -- jobs approved before this file
end $$;
commit;
