-- Run after 007. Safe to run more than once.
begin;

-- Does the signed-in technician have an active job on this vehicle?
create or replace function public.technician_has_active_job(p_vehicle_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() = 'technician', false) and exists (
    select 1 from public.work_orders
    where vehicle_id = p_vehicle_id and organization_id = public.current_org_id()
      and assigned_to = auth.uid() and status in ('approved','in_progress','waiting_parts'))
$$;

drop policy if exists technician_select on public.inspection_templates;
create policy technician_select on public.inspection_templates for select to authenticated
  using (organization_id = public.current_org_id() and public.current_role() = 'technician');
drop policy if exists technician_select on public.inspection_template_items;
create policy technician_select on public.inspection_template_items for select to authenticated
  using (organization_id = public.current_org_id() and public.current_role() = 'technician');

drop policy if exists technician_select on public.inspections;
create policy technician_select on public.inspections for select to authenticated
  using (organization_id = public.current_org_id() and performed_by = auth.uid()
         and public.current_role() = 'technician');
drop policy if exists technician_insert on public.inspections;
create policy technician_insert on public.inspections for insert to authenticated
  with check (organization_id = public.current_org_id() and performed_by = auth.uid()
              and status = 'draft' and public.technician_has_active_job(vehicle_id));
drop policy if exists technician_update on public.inspections;
create policy technician_update on public.inspections for update to authenticated
  using (organization_id = public.current_org_id() and performed_by = auth.uid()
         and public.technician_has_active_job(vehicle_id))
  with check (organization_id = public.current_org_id() and performed_by = auth.uid()
              and public.technician_has_active_job(vehicle_id));

-- Findings: own draft inspections
drop policy if exists technician_draft on public.inspection_results;
create policy technician_draft on public.inspection_results for all to authenticated
  using (organization_id = public.current_org_id() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'draft'
      and i.performed_by = auth.uid() and public.technician_has_active_job(i.vehicle_id)))
  with check (organization_id = public.current_org_id() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'draft'
      and i.performed_by = auth.uid() and public.technician_has_active_job(i.vehicle_id)));
-- Repairs: after closing, any technician with an active job on the vehicle
drop policy if exists technician_repair on public.inspection_results;
create policy technician_repair on public.inspection_results for update to authenticated
  using (organization_id = public.current_org_id() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'closed'
      and public.technician_has_active_job(i.vehicle_id)))
  with check (organization_id = public.current_org_id() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'closed'
      and public.technician_has_active_job(i.vehicle_id)));

-- Lock: also stops a finding being moved INTO a closed inspection
create or replace function public.lock_results() returns trigger
language plpgsql security definer set search_path = public as $$
declare old_closed boolean := false; new_closed boolean := false;
begin
  if tg_op <> 'INSERT' then
    select status = 'closed' into old_closed from public.inspections where id = old.inspection_id;
  end if;
  if tg_op <> 'DELETE' then
    select status = 'closed' into new_closed from public.inspections where id = new.inspection_id;
  end if;
  if tg_op = 'UPDATE' and (old_closed or new_closed) then
    if (new.inspection_id,new.category,new.label,new.result,new.severity,new.comment,new.photos)
       is distinct from (old.inspection_id,old.category,old.label,old.result,old.severity,old.comment,old.photos)
    then raise exception 'closed inspection findings cannot be changed'; end if;
  elsif old_closed or new_closed then
    raise exception 'closed inspections cannot be changed';
  end if;
  return coalesce(new, old);
end $$;
commit;
