-- Run once, after 014_service_workflow.sql. Safe to run again.
-- Clear ending of a job: final check -> ready for pickup -> handed over,
-- and one automatic stage per car that says what it is waiting for.
begin;

alter table public.vehicles
  add column if not exists stage text not null default 'operational',
  add column if not exists stage_detail text;
alter table public.vehicles drop constraint if exists vehicles_stage_check;
alter table public.vehicles add constraint vehicles_stage_check check (stage in
  ('inspection','quote','client','declined','repair','parts','final_check','ready','unrepaired','codes','operational'));

alter table public.work_orders
  add column if not exists parent_order_id uuid references public.work_orders(id) on delete set null, -- follow-up job
  add column if not exists maintenance_plan_id uuid references public.maintenance_plans(id) on delete set null,
  add column if not exists ready_at timestamptz,
  add column if not exists handed_over_at timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists unrepaired boolean not null default false; -- cancelled with known defects
alter table public.diagnostic_records add column if not exists monitored_at timestamptz; -- accepted by the admin
alter table public.maintenance_events add column if not exists work_order_id uuid references public.work_orders(id) on delete set null;
create unique index if not exists maintenance_events_order_idx on public.maintenance_events(work_order_id) where work_order_id is not null;

-- 1. The stage of a car --------------------------------------------------------
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_detail text; o record; q record;
begin
  -- work under way; an approved visit planned for a later day does not count yet
  select order_number, status, technician_submitted_at into o from public.work_orders
   where vehicle_id = p_vehicle and (status in ('in_progress','waiting_parts')
      or (status = 'approved' and (appointment_at is null or appointment_at < date_trunc('day', now()) + interval '1 day')))
   order by technician_submitted_at is not null, status = 'waiting_parts', created_at desc limit 1;
  if found then
    v_stage := case when o.technician_submitted_at is not null then 'final_check' when o.status = 'waiting_parts' then 'parts' else 'repair' end;
    v_detail := o.order_number;
  elsif exists (select 1 from public.inspections where vehicle_id = p_vehicle and status = 'draft') then
    v_stage := 'inspection';
  else
    select id, order_number into o from public.work_orders
     where vehicle_id = p_vehicle and status = 'open' order by created_at desc limit 1;
    if found then
      select status, expires_at into q from public.quotes where work_order_id = o.id and status <> 'replaced' order by created_at desc limit 1;
      v_stage := case when q.status = 'sent' then 'client' when q.status = 'declined' then 'declined' else 'quote' end;
      v_detail := case when q.status = 'sent' then to_char(q.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') else o.order_number end;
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

  update public.vehicles v set stage = v_stage, stage_detail = v_detail, updated_at = now(),
    status = (case when v_stage in ('repair','parts','final_check','ready') then 'maintenance'
                   when v_stage = 'operational' then 'active' else 'attention' end)::public.vehicle_status
  where v.id = p_vehicle and v.status not in ('inactive','sold')
    and (v.stage, v.stage_detail, v.status::text) is distinct from (v_stage, v_detail,
      case when v_stage in ('repair','parts','final_check','ready') then 'maintenance' when v_stage = 'operational' then 'active' else 'attention' end);
end $$;
revoke all on function public.refresh_vehicle_status(uuid) from public, anon, authenticated;

create or replace function public.refresh_vehicle_stage() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb; v uuid;
begin
  if tg_op = 'DELETE' then r := to_jsonb(old); else r := to_jsonb(new); end if;
  if tg_table_name = 'quotes' then select vehicle_id into v from public.work_orders where id = (r->>'work_order_id')::uuid;
  elsif tg_table_name = 'vehicles' then v := (r->>'id')::uuid;
  else v := (r->>'vehicle_id')::uuid; end if;
  if v is not null then perform public.refresh_vehicle_status(v); end if;
  return null;
end $$;
drop trigger if exists zzz_refresh_stage on public.work_orders;
create trigger zzz_refresh_stage after insert or update or delete on public.work_orders for each row execute function public.refresh_vehicle_stage();
drop trigger if exists zzz_refresh_stage on public.inspections;
create trigger zzz_refresh_stage after insert or update of status or delete on public.inspections for each row execute function public.refresh_vehicle_stage();
drop trigger if exists zzz_refresh_stage on public.diagnostic_records;
create trigger zzz_refresh_stage after insert or update or delete on public.diagnostic_records for each row execute function public.refresh_vehicle_stage();
drop trigger if exists zzz_refresh_stage on public.quotes;
create trigger zzz_refresh_stage after insert or update on public.quotes for each row execute function public.refresh_vehicle_stage();
-- restored from the archive
drop trigger if exists zzz_refresh_stage on public.vehicles;
create trigger zzz_refresh_stage after update of status on public.vehicles for each row
  when (old.status in ('inactive','sold') and new.status not in ('inactive','sold')) execute function public.refresh_vehicle_stage();

-- 2. Follow-up jobs use the same evaluation, quote and repair form ---------------
create or replace function public.work_order_evaluation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source_inspection_id is not null then
    new.evaluation := public.evaluate_inspection(new.organization_id, new.source_inspection_id);
  elsif new.parent_order_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'dtc', 'source', d.fault_code, 'category', coalesce(d.control_module, ''),
             'severity', d.severity, 'comment', coalesce(d.description, ''), 'steps_sq', g.steps_sq, 'steps_en', g.steps_en,
             'parts_sq', g.parts_sq, 'parts_en', g.parts_en) order by d.fault_code), '[]'::jsonb) into new.evaluation
    from public.diagnostic_records d
    left join lateral (select * from public.repair_guides g
      where g.organization_id = new.organization_id and g.active and g.match_type = 'dtc'
        and left(upper(d.fault_code), length(btrim(g.match_value))) = upper(btrim(g.match_value))
      order by length(btrim(g.match_value)) desc limit 1) g on true
    where d.organization_id = new.organization_id and d.vehicle_id = new.vehicle_id and d.status = 'recurring' and d.monitored_at is null;
  end if;
  return new;
end $$;

create or replace function public.work_order_quote_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source_inspection_id is null and new.parent_order_id is null then return new; end if;
  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  select new.organization_id, new.id, 'part', concat_ws(' - ', p.part_number, nullif(p.description, '')), null, p.quantity
  from public.inspection_recommended_parts p
  where p.organization_id = new.organization_id and p.inspection_id = new.source_inspection_id;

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

create or replace function public.quote_lines_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid; v public.work_orders%rowtype;
begin
  if tg_op = 'DELETE' then v_order := old.work_order_id; else v_order := new.work_order_id; end if;
  select * into v from public.work_orders where id = v_order;
  if not found or (v.source_inspection_id is null and v.parent_order_id is null) then return null; end if;
  if v.status not in ('draft','open') then
    raise exception 'The quote can no longer be changed.';
  end if;
  update public.quotes set status = 'replaced' where work_order_id = v_order and status = 'sent';
  update public.work_orders w set labour_cost = t.labour, parts_cost = t.parts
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
  if (new.source_inspection_id is not null or new.parent_order_id is not null) and new.status::text = 'approved'
     and old.status::text = 'open' and new.client_confirmed_at is null then
    raise exception 'Ruani shpenzimet dhe konfirmimin e klientit para miratimit.';
  end if;
  return new;
end $$;

create or replace function public.guard_repair_form() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.current_role() = 'technician' then
    if (new.evaluation, new.source_inspection_id, new.parent_order_id, new.maintenance_plan_id, new.ready_at, new.handed_over_at, new.cancel_reason, new.unrepaired)
       is distinct from (old.evaluation, old.source_inspection_id, old.parent_order_id, old.maintenance_plan_id, old.ready_at, old.handed_over_at, old.cancel_reason, old.unrepaired) then
      raise exception 'Technicians cannot change assignment, instructions, schedule or costs.';
    end if;
    if old.technician_submitted_at is not null and new.remaining_codes is distinct from old.remaining_codes then
      raise exception 'This work order has already been submitted for manager review.';
    end if;
  end if;
  if (new.source_inspection_id is not null or new.parent_order_id is not null)
     and new.technician_submitted_at is not null and old.technician_submitted_at is null then
    if new.odometer_out is null then raise exception 'Enter the mileage before submitting the work.'; end if;
    if not exists (select 1 from public.attachments where work_order_id = new.id and mime_type like 'image/%') then
      raise exception 'Add at least one photo before submitting the work.';
    end if;
    if not exists (select 1 from public.attachments where work_order_id = new.id and mime_type = 'application/pdf') then
      raise exception 'Upload the new DTC report before submitting the work.';
    end if;
  end if;
  -- a finished or stopped job leaves the car waiting for its owner
  if new.status = 'completed' and old.status <> 'completed' then
    new.completed_at := coalesce(new.completed_at, now());
    new.ready_at := now();
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    if new.source_inspection_id is not null or new.parent_order_id is not null then
      new.ready_at := now();
      new.unrepaired := jsonb_array_length(new.evaluation) > 0;
    elsif old.status in ('in_progress','waiting_parts') then
      new.ready_at := now();
    end if;
  end if;
  return new;
end $$;

-- 3. What closing a job updates --------------------------------------------------
create or replace function public.sync_vehicle_card() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.maintenance_plans%rowtype;
begin
  if tg_table_name = 'inspections' then
    if tg_op = 'UPDATE' and new.status = 'closed' and old.status <> 'closed' then
      -- a new inspection replaces what was known about earlier, unrepaired jobs
      update public.work_orders set unrepaired = false where vehicle_id = new.vehicle_id and unrepaired;
      if new.vin_read is not null then
        begin
          update public.vehicles set vin = new.vin_read where id = new.vehicle_id and nullif(btrim(vin), '') is null;
        exception when unique_violation then null; -- another car already has this VIN
        end;
      end if;
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'completed' and old.status <> 'completed' then
    update public.diagnostic_records d
       set status = case when upper(d.fault_code) = any (new.remaining_codes) then 'recurring' else 'resolved' end, monitored_at = null
     where d.organization_id = new.organization_id
       and (d.work_order_id = new.id or (new.source_inspection_id is not null and d.inspection_id = new.source_inspection_id));
    insert into public.diagnostic_records(organization_id, vehicle_id, work_order_id, fault_code, severity, status)
    select new.organization_id, new.vehicle_id, new.id, c, 'warning', 'recurring' from unnest(new.remaining_codes) c
    where not exists (select 1 from public.diagnostic_records d where d.vehicle_id = new.vehicle_id
      and upper(d.fault_code) = c and d.status <> 'resolved');
    update public.inspection_results set repair_status = 'repaired', repaired_at = now()
     where work_order_id = new.id and result = 'defect';

    if new.maintenance_plan_id is not null then
      update public.maintenance_plans set last_done_at = current_date, last_done_km = coalesce(new.odometer_out, last_done_km),
        next_due_at = case when interval_days is not null then current_date + interval_days else next_due_at end,
        next_due_km = case when interval_km is not null and new.odometer_out is not null then new.odometer_out + interval_km else next_due_km end
      where id = new.maintenance_plan_id and vehicle_id = new.vehicle_id;
    end if;
    insert into public.maintenance_events(organization_id, vehicle_id, plan_id, work_order_id, title, description, performed_at, odometer, labour_cost, parts_cost, currency, performed_by)
    values (new.organization_id, new.vehicle_id, new.maintenance_plan_id, new.id, new.title, nullif(concat_ws(' · ', new.order_number, nullif(new.resolution, '')), ''),
            new.completed_at, new.odometer_out, new.labour_cost, new.parts_cost, new.currency, new.assigned_to)
    on conflict do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'approved' and old.status = 'open' then
    -- accepted by phone: the link that was sent can no longer change the answer
    update public.quotes set status = 'accepted', responded_at = now() where work_order_id = new.id and status = 'sent';
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.quotes set status = 'replaced' where work_order_id = new.id and status = 'sent';
  end if;
  return null; -- zzz_refresh_stage updates the car afterwards
end $$;

-- 4. Actions of the admin ----------------------------------------------------------
create or replace function public.close_work_order(p_order uuid, p_codes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; v_new uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or w.technician_submitted_at is null or w.status in ('completed','cancelled') then
    raise exception 'This job is not waiting for the final check.';
  end if;
  if cardinality(w.remaining_codes) > 0 and coalesce(p_codes, '') not in ('follow_up','monitor') then
    raise exception 'Choose what to do with the remaining codes.';
  end if;
  update public.work_orders set status = 'completed', completed_at = now() where id = w.id;

  if cardinality(w.remaining_codes) > 0 then
    if p_codes = 'monitor' then
      update public.diagnostic_records set monitored_at = now() where vehicle_id = w.vehicle_id and status = 'recurring' and upper(fault_code) = any (w.remaining_codes);
    else
      insert into public.work_orders(organization_id, vehicle_id, customer_id, order_number, title, complaint, status, priority, visit_type,
        procedure_instructions, checklist, odometer_in, assigned_to, created_by, parent_order_id)
      select w.organization_id, w.vehicle_id, w.customer_id, 'WO-VJ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
        'Riparim vijues', string_agg('DTC ' || c, E'\n'), 'open', 'warning', 'repair',
        'Riparoni kodet e mbetura dhe bëni një raport të ri DTC.',
        jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', 'Kontrollo DTC ' || c, 'done', false)),
        w.odometer_out, w.assigned_to, auth.uid(), w.id
      from unnest(w.remaining_codes) c
      returning id into v_new;
      update public.diagnostic_records set work_order_id = v_new where vehicle_id = w.vehicle_id and status = 'recurring' and upper(fault_code) = any (w.remaining_codes);
    end if;
  end if;
  return v_new;
end $$;

create or replace function public.cancel_work_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Enter a reason.'; end if;
  update public.work_orders set status = 'cancelled', cancel_reason = left(btrim(p_reason), 500)
   where id = p_order and organization_id = public.current_org_id() and status not in ('completed','cancelled');
  if not found then raise exception 'This order can no longer be cancelled.'; end if;
end $$;

create or replace function public.hand_over_vehicle(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if not exists (select 1 from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() and stage = 'ready') then
    raise exception 'This vehicle is not ready for pickup.';
  end if;
  update public.work_orders set handed_over_at = now() where vehicle_id = p_vehicle and ready_at is not null and handed_over_at is null;
end $$;

create or replace function public.monitor_vehicle(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if not exists (select 1 from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() and stage in ('codes','unrepaired')) then
    raise exception 'There is nothing to accept for this vehicle.';
  end if;
  update public.diagnostic_records set monitored_at = now() where vehicle_id = p_vehicle and status = 'recurring' and monitored_at is null;
  update public.work_orders set unrepaired = false where vehicle_id = p_vehicle and unrepaired;
end $$;

revoke all on function public.close_work_order(uuid, text), public.cancel_work_order(uuid, text), public.hand_over_vehicle(uuid), public.monitor_vehicle(uuid) from public, anon;
grant execute on function public.close_work_order(uuid, text), public.cancel_work_order(uuid, text), public.hand_over_vehicle(uuid), public.monitor_vehicle(uuid) to authenticated;

-- 5. The client's link also shows how the job is going ------------------------------
create or replace function public.get_quote(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', o.name, 'order_number', w.order_number,
    'vehicle', concat_ws(' ', v.make, v.model), 'plate', v.registration,
    'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' else q.status end,
    'items', q.items, 'total', q.total, 'currency', q.currency, 'expires_at', q.expires_at,
    'progress', case when w.handed_over_at is not null then 'handed_over'
                     when w.ready_at is not null and v.stage = 'ready' then 'ready'
                     when w.status = 'cancelled' then 'cancelled' end,
    'repaired', w.status = 'completed',
    'work_done', case when w.status = 'completed' then nullif(w.resolution, '') end,
    'findings', (select coalesce(jsonb_agg(jsonb_build_object('source', e->>'source', 'severity', e->>'severity')), '[]'::jsonb)
                 from jsonb_array_elements(w.evaluation) e))
  from public.quotes q
  join public.work_orders w on w.id = q.work_order_id
  join public.vehicles v on v.id = w.vehicle_id
  join public.organizations o on o.id = q.organization_id
  where q.token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

-- 6. Give every existing car its stage -----------------------------------------------
do $$ declare r record; begin
  for r in select id from public.vehicles loop perform public.refresh_vehicle_status(r.id); end loop;
end $$;
commit;
