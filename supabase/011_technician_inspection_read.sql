-- Technicians can read only inspections assigned to themselves.
create policy technician_select_assigned_inspections
on public.inspections
for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and performed_by = auth.uid()
);

-- Technicians can read checklist results only for their own inspections.
create policy technician_select_assigned_results
on public.inspection_results
for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and exists (
    select 1
    from public.inspections i
    where i.id = inspection_id
      and i.organization_id = inspection_results.organization_id
      and i.performed_by = auth.uid()
  )
);
