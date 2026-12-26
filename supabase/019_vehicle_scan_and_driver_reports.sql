-- KARVAN: the technician scans the vehicle before an inspection, and drivers report problems from the same code.
-- Run after 018_parts_stock.sql. Safe to run again.
begin;

-- 1. Scan before inspecting ------------------------------------------------------------
alter table public.inspections
  add column if not exists scanned_at timestamptz,
  add column if not exists scan_method text check (scan_method in ('scan','admin'));

-- Not security definer on purpose: current_user is "authenticated" for a direct change and the owner inside the functions below.
create or replace function public.guard_inspection_scan() returns trigger
language plpgsql set search_path = public as $$
declare v_direct boolean := current_user in ('authenticated','anon');
begin
  if tg_op = 'INSERT' then
    if v_direct then new.scanned_at := null; new.scan_method := null; end if;
    return new;
  end if;
  if v_direct then
    if (new.scanned_at, new.scan_method) is distinct from (old.scanned_at, old.scan_method) then
      raise exception 'Scan the code on the vehicle first.';
    end if;
    if old.scanned_at is null and old.status = 'draft' and public.current_role() = 'technician' then
      raise exception 'Scan the code on the vehicle first.';
    end if;
  end if;
  -- another technician has to scan too, unless the admin allowed the inspection without a scan
  if new.performed_by is distinct from old.performed_by and old.scan_method = 'scan' then
    new.scanned_at := null; new.scan_method := null;
  end if;
  return new;
end $$;
drop trigger if exists scan_guard on public.inspections;
create trigger scan_guard before insert or update on public.inspections
  for each row execute function public.guard_inspection_scan();

create or replace function public.guard_unscanned_inspection() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.inspection_id is not null and current_user = 'authenticated' and public.current_role() = 'technician'
     and exists (select 1 from public.inspections where id = new.inspection_id and status = 'draft' and scanned_at is null) then
    raise exception 'Scan the code on the vehicle first.';
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['inspection_results','diagnostic_records','inspection_recommended_parts','attachments'] loop
    execute format('drop trigger if exists scan_guard on public.%I', t);
    execute format('create trigger scan_guard before insert or update on public.%I for each row execute function public.guard_unscanned_inspection()', t);
  end loop;
end $$;

-- Accepts the KARVAN label (its link holds the vehicle's id) or the VIN barcode of the vehicle.
create or replace function public.confirm_vehicle_scan(p_inspection uuid, p_code text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare i public.inspections%rowtype; v_vin text; v_at timestamptz;
begin
  select * into i from public.inspections where id = p_inspection and organization_id = public.current_org_id()
    and performed_by = auth.uid() and status = 'draft' for update;
  if not found then raise exception 'This inspection is not assigned to you.'; end if;
  if i.scanned_at is not null then return i.scanned_at; end if;
  select public.part_key(vin) into v_vin from public.vehicles where id = i.vehicle_id;
  if position(i.vehicle_id::text in lower(coalesce(p_code, ''))) = 0
     and not (length(v_vin) = 17 and right(public.part_key(p_code), 17) = v_vin) then
    raise exception 'This code belongs to another vehicle.';
  end if;
  update public.inspections set scanned_at = now(), scan_method = 'scan' where id = i.id returning scanned_at into v_at;
  return v_at;
end $$;

-- For a missing or damaged label, or a phone without a camera.
create or replace function public.allow_without_scan(p_inspection uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.inspections set scanned_at = now(), scan_method = 'admin'
   where id = p_inspection and organization_id = public.current_org_id() and status = 'draft' and scanned_at is null;
end $$;

-- 2. Reports from drivers, without an account --------------------------------------------
create table if not exists public.driver_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  driver_name text not null, phone text, description text not null,
  can_drive boolean not null default true, odometer bigint check (odometer >= 0),
  inspection_id uuid references public.inspections(id) on delete set null,
  handled_at timestamptz, handled_note text,
  handled_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists driver_reports_vehicle_idx on public.driver_reports(vehicle_id, created_at desc);
create index if not exists driver_reports_open_idx on public.driver_reports(organization_id) where handled_at is null;

alter table public.driver_reports enable row level security;
revoke all on public.driver_reports from anon, authenticated;
grant select on public.driver_reports to authenticated;
drop policy if exists driver_reports_select on public.driver_reports;
create policy driver_reports_select on public.driver_reports for select to authenticated
  using (organization_id = public.current_org_id() and (public.is_org_admin() or public.technician_can_access_vehicle(vehicle_id)));

-- What a signed-out person sees after scanning: only what is visible on the vehicle itself.
create or replace function public.get_report_vehicle(p_vehicle uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', o.name, 'plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model))
  from public.vehicles v join public.organizations o on o.id = v.organization_id
  where v.id = p_vehicle and v.status not in ('inactive','sold')
$$;

create or replace function public.submit_driver_report(p_vehicle uuid, p_name text, p_phone text, p_description text, p_can_drive boolean, p_odometer bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare v public.vehicles%rowtype;
begin
  -- the lock makes the limit hold when several reports arrive together
  select * into v from public.vehicles where id = p_vehicle and status not in ('inactive','sold') for update;
  if not found then raise exception 'Vehicle not found.'; end if;
  if nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;
  if nullif(btrim(p_description), '') is null then raise exception 'Describe the problem.'; end if;
  if p_odometer < 0 or p_odometer > 9999999 then raise exception 'Enter a valid mileage.'; end if;
  if (select count(*) from public.driver_reports where vehicle_id = v.id and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many reports for this vehicle. Try again later or call the workshop.';
  end if;
  insert into public.driver_reports(organization_id, vehicle_id, driver_name, phone, description, can_drive, odometer, inspection_id)
  values (v.organization_id, v.id, left(btrim(p_name), 120), left(nullif(btrim(p_phone), ''), 40), left(btrim(p_description), 2000), coalesce(p_can_drive, true), p_odometer,
    (select id from public.inspections where vehicle_id = v.id and status = 'draft' order by started_at desc limit 1));
end $$;

-- A new inspection takes over the open reports; closing it settles them.
create or replace function public.link_driver_reports() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.driver_reports set inspection_id = new.id where vehicle_id = new.vehicle_id and handled_at is null and inspection_id is null;
  else
    update public.driver_reports set handled_at = now(), handled_by = auth.uid() where inspection_id = new.id and handled_at is null;
  end if;
  return null;
end $$;
drop trigger if exists link_driver_reports on public.inspections;
create trigger link_driver_reports after insert on public.inspections for each row execute function public.link_driver_reports();
drop trigger if exists settle_driver_reports on public.inspections;
create trigger settle_driver_reports after update of status on public.inspections
  for each row when (new.status = 'closed' and old.status <> 'closed') execute function public.link_driver_reports();

create or replace function public.inspect_driver_report(p_report uuid, p_technician uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.driver_reports%rowtype; v_template uuid; v_id uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into r from public.driver_reports where id = p_report and organization_id = public.current_org_id() for update;
  if not found or r.handled_at is not null or r.inspection_id is not null then raise exception 'This report is already being handled.'; end if;
  if p_technician is null then raise exception 'Appoint an active technician.'; end if;
  select id into v_template from public.inspection_templates where organization_id = r.organization_id and active order by created_at limit 1;
  if v_template is null then raise exception 'There is no active checklist.'; end if;
  insert into public.inspections(organization_id, vehicle_id, template_id, performed_by)
  values (r.organization_id, r.vehicle_id, v_template, p_technician) returning id into v_id;
  return v_id;
end $$;

create or replace function public.settle_driver_report(p_report uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.driver_reports set handled_at = now(), handled_by = auth.uid(), handled_note = left(nullif(btrim(p_note), ''), 500)
   where id = p_report and organization_id = public.current_org_id() and handled_at is null and inspection_id is null;
  if not found then raise exception 'This report is already being handled.'; end if;
end $$;

-- 3. The vehicle's file for staff who scan it. No client and no prices. -------------------
create or replace function public.vehicle_file(p_vehicle uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', v.id, 'plate', v.registration, 'make', v.make, 'model', v.model, 'year', v.model_year, 'engine', v.engine, 'vin', v.vin,
    'odometer', v.current_odometer, 'stage', v.stage, 'status', v.status,
    'reports', coalesce((select jsonb_agg(to_jsonb(r) - 'organization_id' - 'handled_by' order by r.created_at desc) from
      (select * from public.driver_reports where vehicle_id = v.id order by created_at desc limit 20) r), '[]'),
    'codes', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.fault_code, 'description', d.description, 'module', d.control_module) order by d.fault_code)
      from public.diagnostic_records d where d.vehicle_id = v.id and d.status <> 'resolved'), '[]'),
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'date', e.performed_at, 'odometer', e.odometer) order by e.performed_at desc) from
      (select * from public.maintenance_events where vehicle_id = v.id order by performed_at desc limit 10) e), '[]'),
    'inspection', (select jsonb_build_object('id', i.id, 'scanned', i.scanned_at is not null) from public.inspections i
      where i.vehicle_id = v.id and i.performed_by = auth.uid() and i.status = 'draft' order by i.started_at desc limit 1),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'number', w.order_number, 'status', w.status) order by w.created_at desc) from public.work_orders w
      where w.vehicle_id = v.id and w.assigned_to = auth.uid() and w.status in ('approved','in_progress','waiting_parts')), '[]'))
  from public.vehicles v
  where v.id = p_vehicle and v.organization_id = public.current_org_id() and v.status not in ('inactive','sold')
    and (public.is_org_admin() or public.current_role() = 'technician')
$$;

do $$ declare f text; begin
  foreach f in array array['confirm_vehicle_scan(uuid,text)','allow_without_scan(uuid)','inspect_driver_report(uuid,uuid)','settle_driver_report(uuid,text)','vehicle_file(uuid)',
    'get_report_vehicle(uuid)','submit_driver_report(uuid,text,text,text,boolean,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated' || case when f like 'get_report%' or f like 'submit_%' then ', anon' else '' end;
  end loop;
end $$;

commit;
