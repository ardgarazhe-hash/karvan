-- 036: what the first trial with real vehicles showed. Run after 035_errors_and_backup.sql. Safe to run again.
-- 1. A vehicle that is being inspected says so, also when it has a job. 2. The technician asks for parts through one checked function.
begin;

-- 1. As in 031. The changes: an order for a diagnosis is an inspection, not a repair; and an inspection that has started, or a job that has not, no longer shows "in repair".
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_detail text; v_status text; o record; q record; v_accepted boolean; v_job boolean; tomorrow timestamptz := date_trunc('day', now()) + interval '1 day';
begin
  select order_number, technician_submitted_at, second_visit_at, status::text as state,
         visit_type = 'diagnosis' and source_inspection_id is null and parent_order_id is null and not planned_service as checking,
         (status = 'waiting_parts' or parts_waiting_since is not null or parts_missing) as paused into o from public.work_orders
   where vehicle_id = p_vehicle and (status in ('in_progress','waiting_parts')
      or (status = 'approved' and (appointment_at is null or appointment_at < tomorrow or parts_waiting_since is not null)))
   order by technician_submitted_at is not null, (status = 'waiting_parts' or parts_waiting_since is not null or parts_missing),
            coalesce(second_visit_at >= tomorrow, false), created_at desc limit 1;
  v_job := found;
  if v_job and o.technician_submitted_at is null and exists (select 1 from public.inspections i where i.vehicle_id = p_vehicle and i.status = 'draft'
      and not i.visit_waiting and not i.payment_waiting and (i.scanned_at is not null or o.state = 'approved')) then v_job := false; end if;
  if v_job then
    v_stage := case when o.technician_submitted_at is not null then 'final_check' when o.paused then 'parts'
                    when o.second_visit_at >= tomorrow then 'visit' when o.checking then 'inspection' else 'repair' end;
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

drop trigger if exists zzz_refresh_scan on public.inspections;
create trigger zzz_refresh_scan after update of scanned_at on public.inspections for each row
  when (old.scanned_at is distinct from new.scanned_at) execute function public.refresh_vehicle_stage();

-- 2. Parts asked for by the technician. A number or a name is enough.
create or replace function public.request_inspection_part(p_inspection uuid, p_number text, p_name text, p_quantity numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.inspections%rowtype; r public.inspection_recommended_parts%rowtype; v_number text := nullif(left(btrim(coalesce(p_number, '')), 200), ''); v_name text := nullif(left(btrim(coalesce(p_name, '')), 200), '');
begin
  select * into i from public.inspections where id = p_inspection and organization_id = public.current_org_id() and performed_by = auth.uid() and public.current_role()::text = 'technician' for update;
  if not found then raise exception 'This inspection is not assigned to you.'; end if;
  if i.status <> 'draft' then raise exception 'closed inspections cannot be changed'; end if;
  if i.scanned_at is null then raise exception 'Scan the code on the vehicle first.'; end if;
  if v_number is null and v_name is null then raise exception 'Enter the name or number of the part.'; end if;
  if coalesce(p_quantity, 0) < 0.01 or p_quantity > 99999 then raise exception 'Enter a valid quantity.'; end if;
  insert into public.inspection_recommended_parts(organization_id, inspection_id, part_number, description, quantity, unit, created_by)
  values (i.organization_id, i.id, coalesce(v_number, v_name), case when v_number is not null then v_name end, p_quantity, 'piece', auth.uid()) returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.withdraw_inspection_part(p_part uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.inspection_recommended_parts p using public.inspections i
   where p.id = p_part and i.id = p.inspection_id and i.organization_id = public.current_org_id() and i.performed_by = auth.uid() and i.status = 'draft' and p.work_order_id is null and public.current_role()::text = 'technician';
  if not found then raise exception 'This request has changed. Refresh the list.'; end if;
end $$;

create or replace function public.request_job_part(p_order uuid, p_part text, p_quantity numeric) returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; v_part text := nullif(left(btrim(coalesce(p_part, '')), 200), '');
begin
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() and assigned_to = auth.uid() and public.current_role()::text = 'technician' for update;
  if not found then raise exception 'This job is not assigned to you.'; end if;
  if w.status not in ('approved','in_progress','waiting_parts') or w.technician_submitted_at is not null then raise exception 'This job is closed.'; end if;
  if v_part is null then raise exception 'Enter the name or number of the part.'; end if;
  if coalesce(p_quantity, 0) < 0.01 or p_quantity > 99999 then raise exception 'Enter a valid quantity.'; end if;
  insert into public.job_parts(organization_id, work_order_id, description, quantity) values (w.organization_id, w.id, v_part, p_quantity);
end $$;

-- Only while the admin has not confirmed it.
create or replace function public.withdraw_job_part(p_part uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.job_parts j using public.work_orders w
   where j.id = p_part and w.id = j.work_order_id and w.organization_id = public.current_org_id() and w.assigned_to = auth.uid() and public.current_role()::text = 'technician'
     and w.technician_submitted_at is null and j.source_item_id is null and j.confirmed_at is null and j.created_by = auth.uid();
  if not found then raise exception 'This request has changed. Refresh the list.'; end if;
end $$;

do $$ declare f text; r record; begin
  foreach f in array array['request_inspection_part(uuid,text,text,numeric)','withdraw_inspection_part(uuid)','request_job_part(uuid,text,numeric)','withdraw_job_part(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
  revoke all on function public.refresh_vehicle_status(uuid) from public, anon, authenticated;
  for r in select id from public.vehicles where status not in ('inactive','sold') loop perform public.refresh_vehicle_status(r.id); end loop;
end $$;
commit;
