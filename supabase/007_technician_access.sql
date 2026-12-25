begin;

-- 1. Fields for technician execution and manager review
alter table public.work_orders
  add column if not exists technician_notes text not null default '',
  add column if not exists technician_submitted_at timestamptz;

-- 2. Security helper functions
create or replace function public.is_org_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    public.current_role() in ('owner'::public.app_role,'admin'::public.app_role),
    false
  );
$$;

create or replace function public.technician_can_access_order(p_order_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(public.current_role() = 'technician'::public.app_role,false)
  and exists (
    select 1 from public.work_orders wo
    where wo.id = p_order_id
      and wo.organization_id = public.current_org_id()
      and wo.assigned_to = auth.uid()
  );
$$;

create or replace function public.technician_can_access_vehicle(p_vehicle_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(public.current_role() = 'technician'::public.app_role,false)
  and exists (
    select 1 from public.work_orders wo
    where wo.vehicle_id = p_vehicle_id
      and wo.organization_id = public.current_org_id()
      and wo.assigned_to = auth.uid()
  );
$$;

create or replace function public.technician_order_matches_vehicle(
  p_order_id uuid,
  p_vehicle_id uuid
)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(public.current_role() = 'technician'::public.app_role,false)
  and exists (
    select 1 from public.work_orders wo
    where wo.id = p_order_id
      and wo.vehicle_id = p_vehicle_id
      and wo.organization_id = public.current_org_id()
      and wo.assigned_to = auth.uid()
  );
$$;

revoke all on function public.is_org_admin() from public, anon;
revoke all on function public.technician_can_access_order(uuid) from public, anon;
revoke all on function public.technician_can_access_vehicle(uuid) from public, anon;
revoke all on function public.technician_order_matches_vehicle(uuid,uuid) from public, anon;

grant execute on function public.is_org_admin() to authenticated;
grant execute on function public.technician_can_access_order(uuid) to authenticated;
grant execute on function public.technician_can_access_vehicle(uuid) to authenticated;
grant execute on function public.technician_order_matches_vehicle(uuid,uuid) to authenticated;

-- 3. Work orders: administrators see all; technicians see assigned orders only
drop policy if exists tenant_select on public.work_orders;
drop policy if exists tenant_insert on public.work_orders;
drop policy if exists tenant_update on public.work_orders;
drop policy if exists tenant_delete on public.work_orders;

create policy work_orders_admin_all
on public.work_orders for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy work_orders_technician_select
on public.work_orders for select to authenticated
using (
  organization_id = public.current_org_id()
  and assigned_to = auth.uid()
  and public.current_role() = 'technician'::public.app_role
);

create policy work_orders_technician_update
on public.work_orders for update to authenticated
using (
  organization_id = public.current_org_id()
  and assigned_to = auth.uid()
  and public.current_role() = 'technician'::public.app_role
  and status in ('approved','in_progress','waiting_parts')
)
with check (
  organization_id = public.current_org_id()
  and assigned_to = auth.uid()
  and public.current_role() = 'technician'::public.app_role
  and status in ('in_progress','waiting_parts')
);

-- 4. Vehicles: technician sees only vehicles assigned through work orders
drop policy if exists tenant_select on public.vehicles;
drop policy if exists tenant_insert on public.vehicles;
drop policy if exists tenant_update on public.vehicles;
drop policy if exists tenant_delete on public.vehicles;

create policy vehicles_admin_all
on public.vehicles for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy vehicles_technician_select
on public.vehicles for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(id)
);

create policy vehicles_customer_select
on public.vehicles for select to authenticated
using (
  organization_id = public.current_org_id()
  and customer_id = public.current_customer_id()
  and customer_id is not null
);

-- 5. Profiles: administrators see organization profiles; technicians see their own
drop policy if exists profile_select on public.profiles;

create policy profile_select
on public.profiles for select to authenticated
using (
  id = auth.uid()
  or (
    organization_id = public.current_org_id()
    and public.is_org_admin()
  )
);

-- 6. Customers: restricted to administrator, own customer account or assigned vehicle
drop policy if exists tenant_select on public.customers;
drop policy if exists tenant_insert on public.customers;
drop policy if exists tenant_update on public.customers;
drop policy if exists tenant_delete on public.customers;

create policy customers_admin_all
on public.customers for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy customers_customer_select
on public.customers for select to authenticated
using (
  organization_id = public.current_org_id()
  and id = public.current_customer_id()
);

create policy customers_technician_select
on public.customers for select to authenticated
using (
  organization_id = public.current_org_id()
  and exists (
    select 1 from public.vehicles v
    where v.organization_id = customers.organization_id
      and v.customer_id = customers.id
      and public.technician_can_access_vehicle(v.id)
  )
);

-- 7. Work order items: technicians can read items only for assigned orders
drop policy if exists tenant_select on public.work_order_items;
drop policy if exists tenant_insert on public.work_order_items;
drop policy if exists tenant_update on public.work_order_items;
drop policy if exists tenant_delete on public.work_order_items;

create policy work_order_items_admin_all
on public.work_order_items for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy work_order_items_technician_select
on public.work_order_items for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_order(work_order_id)
);

-- 8. Diagnostics: technician may work only on diagnostics linked to their assigned vehicle/order
drop policy if exists tenant_select on public.diagnostic_records;
drop policy if exists tenant_insert on public.diagnostic_records;
drop policy if exists tenant_update on public.diagnostic_records;
drop policy if exists tenant_delete on public.diagnostic_records;

create policy diagnostic_records_admin_all
on public.diagnostic_records for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy diagnostic_records_technician_select
on public.diagnostic_records for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy diagnostic_records_technician_insert
on public.diagnostic_records for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and public.technician_order_matches_vehicle(work_order_id,vehicle_id)
);

create policy diagnostic_records_technician_update
on public.diagnostic_records for update to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_order_matches_vehicle(work_order_id,vehicle_id)
)
with check (
  organization_id = public.current_org_id()
  and public.technician_order_matches_vehicle(work_order_id,vehicle_id)
);

-- 9. Maintenance history and plans: read-only for technicians on assigned vehicles
drop policy if exists tenant_select on public.maintenance_events;
drop policy if exists tenant_insert on public.maintenance_events;
drop policy if exists tenant_update on public.maintenance_events;
drop policy if exists tenant_delete on public.maintenance_events;

create policy maintenance_events_admin_all
on public.maintenance_events for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy maintenance_events_technician_select
on public.maintenance_events for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy maintenance_events_customer_select
on public.maintenance_events for select to authenticated
using (vehicle_id in (select id from public.vehicles));

drop policy if exists tenant_select on public.maintenance_plans;
drop policy if exists tenant_insert on public.maintenance_plans;
drop policy if exists tenant_update on public.maintenance_plans;
drop policy if exists tenant_delete on public.maintenance_plans;

create policy maintenance_plans_admin_all
on public.maintenance_plans for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy maintenance_plans_technician_select
on public.maintenance_plans for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy maintenance_plans_customer_select
on public.maintenance_plans for select to authenticated
using (vehicle_id in (select id from public.vehicles));

-- 10. Odometer readings
drop policy if exists tenant_select on public.odometer_readings;
drop policy if exists tenant_insert on public.odometer_readings;
drop policy if exists tenant_update on public.odometer_readings;
drop policy if exists tenant_delete on public.odometer_readings;

create policy odometer_readings_admin_all
on public.odometer_readings for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy odometer_readings_technician_select
on public.odometer_readings for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy odometer_readings_customer_select
on public.odometer_readings for select to authenticated
using (vehicle_id in (select id from public.vehicles));

-- 11. Attachments: technicians may read and upload only to assigned work
drop policy if exists tenant_select on public.attachments;
drop policy if exists tenant_insert on public.attachments;
drop policy if exists tenant_update on public.attachments;
drop policy if exists tenant_delete on public.attachments;

create policy attachments_admin_all
on public.attachments for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy attachments_technician_select
on public.attachments for select to authenticated
using (
  organization_id = public.current_org_id()
  and (
    (work_order_id is not null and public.technician_can_access_order(work_order_id))
    or (vehicle_id is not null and public.technician_can_access_vehicle(vehicle_id))
  )
);

create policy attachments_technician_insert
on public.attachments for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and (
    (work_order_id is not null and vehicle_id is null
      and public.technician_can_access_order(work_order_id))
    or
    (work_order_id is not null and vehicle_id is not null
      and public.technician_order_matches_vehicle(work_order_id,vehicle_id))
    or
    (work_order_id is null and vehicle_id is not null
      and public.technician_can_access_vehicle(vehicle_id))
  )
);

create policy attachments_customer_select
on public.attachments for select to authenticated
using (vehicle_id in (select id from public.vehicles));

-- 12. Telematics and vehicle documents: scoped read-only access
drop policy if exists tenant_select on public.telematics_devices;
drop policy if exists tenant_insert on public.telematics_devices;
drop policy if exists tenant_update on public.telematics_devices;
drop policy if exists tenant_delete on public.telematics_devices;

create policy telematics_devices_admin_all
on public.telematics_devices for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy telematics_devices_technician_select
on public.telematics_devices for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy telematics_devices_customer_select
on public.telematics_devices for select to authenticated
using (vehicle_id in (select id from public.vehicles));

drop policy if exists tenant_select on public.telemetry_records;
drop policy if exists tenant_insert on public.telemetry_records;
drop policy if exists tenant_update on public.telemetry_records;
drop policy if exists tenant_delete on public.telemetry_records;

create policy telemetry_records_admin_all
on public.telemetry_records for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy telemetry_records_technician_select
on public.telemetry_records for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy telemetry_records_customer_select
on public.telemetry_records for select to authenticated
using (vehicle_id in (select id from public.vehicles));

drop policy if exists tenant_select on public.vehicle_documents;
drop policy if exists tenant_insert on public.vehicle_documents;
drop policy if exists tenant_update on public.vehicle_documents;
drop policy if exists tenant_delete on public.vehicle_documents;

create policy vehicle_documents_admin_all
on public.vehicle_documents for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

create policy vehicle_documents_technician_select
on public.vehicle_documents for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.technician_can_access_vehicle(vehicle_id)
);

create policy vehicle_documents_customer_select
on public.vehicle_documents for select to authenticated
using (vehicle_id in (select id from public.vehicles));

-- 13. Sensitive organization data: administrators only
drop policy if exists drivers_tenant_select on public.drivers;
drop policy if exists drivers_tenant_insert on public.drivers;
drop policy if exists drivers_tenant_update on public.drivers;
drop policy if exists drivers_tenant_delete on public.drivers;

create policy drivers_admin_all
on public.drivers for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

drop policy if exists tenant_select on public.expenses;
drop policy if exists tenant_insert on public.expenses;
drop policy if exists tenant_update on public.expenses;
drop policy if exists tenant_delete on public.expenses;

create policy expenses_admin_all
on public.expenses for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

drop policy if exists tenant_select on public.parts;
drop policy if exists tenant_insert on public.parts;
drop policy if exists tenant_update on public.parts;
drop policy if exists tenant_delete on public.parts;

create policy parts_admin_all
on public.parts for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

-- 14. Inspections and audit data: admin only; existing client-select policies remain
drop policy if exists tenant_select on public.audit_logs;

create policy audit_logs_admin_select
on public.audit_logs for select to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin());

drop policy if exists staff_write on public.inspections;

create policy inspections_admin_all
on public.inspections for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

drop policy if exists staff_write on public.inspection_results;

create policy inspection_results_admin_all
on public.inspection_results for all to authenticated
using (organization_id = public.current_org_id() and public.is_org_admin())
with check (organization_id = public.current_org_id() and public.is_org_admin());

-- 15. Technician update guard: only execution fields can change
create or replace function public.guard_technician_work_order_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  i integer;
  old_item jsonb;
  new_item jsonb;
begin
  if public.current_role() is distinct from 'technician'::public.app_role then
    return NEW;
  end if;

  if row(
    NEW.organization_id, NEW.vehicle_id, NEW.customer_id,
    NEW.order_number, NEW.title, NEW.complaint, NEW.priority,
    NEW.opened_at, NEW.due_at, NEW.completed_at, NEW.odometer_in,
    NEW.appointment_at, NEW.visit_type, NEW.duration_minutes,
    NEW.assigned_to, NEW.technician_name, NEW.procedure_instructions,
    NEW.labour_cost, NEW.parts_cost, NEW.currency, NEW.created_by,
    NEW.created_at
  ) is distinct from row(
    OLD.organization_id, OLD.vehicle_id, OLD.customer_id,
    OLD.order_number, OLD.title, OLD.complaint, OLD.priority,
    OLD.opened_at, OLD.due_at, OLD.completed_at, OLD.odometer_in,
    OLD.appointment_at, OLD.visit_type, OLD.duration_minutes,
    OLD.assigned_to, OLD.technician_name, OLD.procedure_instructions,
    OLD.labour_cost, OLD.parts_cost, OLD.currency, OLD.created_by,
    OLD.created_at
  ) then
    raise exception 'Technicians cannot change assignment, instructions, schedule or costs.';
  end if;

  if OLD.status not in ('approved','in_progress','waiting_parts')
     or NEW.status not in ('in_progress','waiting_parts') then
    raise exception 'Technicians may only start or update assigned work.';
  end if;

  if jsonb_typeof(NEW.checklist) is distinct from 'array'
     or jsonb_array_length(NEW.checklist) <> jsonb_array_length(OLD.checklist) then
    raise exception 'Technicians cannot add or remove checklist items.';
  end if;

  if jsonb_array_length(OLD.checklist) > 0 then
    for i in 0..jsonb_array_length(OLD.checklist)-1 loop
      old_item := OLD.checklist -> i;
      new_item := NEW.checklist -> i;

      if (old_item - 'done') is distinct from (new_item - 'done') then
        raise exception 'Checklist instructions cannot be changed by technicians.';
      end if;

      if jsonb_typeof(new_item -> 'done') is distinct from 'boolean' then
        raise exception 'Checklist completion must be true or false.';
      end if;

      if coalesce((old_item ->> 'done')::boolean,false)
         and not coalesce((new_item ->> 'done')::boolean,false) then
        raise exception 'Completed checklist items cannot be unchecked.';
      end if;
    end loop;
  end if;

  if OLD.technician_submitted_at is not null
     and row(
       NEW.checklist, NEW.diagnosis, NEW.resolution,
       NEW.odometer_out, NEW.technician_notes,
       NEW.technician_submitted_at, NEW.status
     ) is distinct from row(
       OLD.checklist, OLD.diagnosis, OLD.resolution,
       OLD.odometer_out, OLD.technician_notes,
       OLD.technician_submitted_at, OLD.status
     ) then
    raise exception 'This work order has already been submitted for manager review.';
  end if;

  if NEW.technician_submitted_at is not null
     and OLD.technician_submitted_at is null then
    if NEW.status <> 'in_progress' then
      raise exception 'Work must be in progress before submission.';
    end if;

    if jsonb_array_length(NEW.checklist) = 0 or exists (
      select 1
      from jsonb_array_elements(NEW.checklist) as x(item)
      where coalesce((x.item ->> 'done')::boolean,false) is not true
    ) then
      raise exception 'Complete every checklist item before submitting the work.';
    end if;
  end if;

  NEW.updated_at := now();
  return NEW;
end;
$$;

drop trigger if exists guard_technician_work_order_update
on public.work_orders;

create trigger guard_technician_work_order_update
before update on public.work_orders
for each row
execute function public.guard_technician_work_order_update();

commit;
