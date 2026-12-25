-- Run after 008. Safe to run more than once.
-- Admin starts an inspection and appoints a technician (performed_by).
begin;

alter table public.inspection_results drop constraint if exists inspection_results_result_check;
alter table public.inspection_results add constraint inspection_results_result_check
  check (result in ('pending','ok','defect','na'));

-- Check the appointment, then copy the checklist into the inspection
create or replace function public.inspection_check_assignee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.performed_by is not null and not exists (select 1 from public.profiles
      where id = new.performed_by and organization_id = new.organization_id
        and role = 'technician' and active) then
    raise exception 'Appoint an active technician.';
  end if;
  return new;
end $$;
drop trigger if exists inspection_assignee on public.inspections;
create trigger inspection_assignee before insert or update of performed_by on public.inspections
  for each row execute function public.inspection_check_assignee();

create or replace function public.inspection_copy_checklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.inspection_results(organization_id, inspection_id, category, label, result)
  select new.organization_id, new.id, category, label, 'pending'
  from public.inspection_template_items
  where template_id = new.template_id and organization_id = new.organization_id
  order by position;
  return new;
end $$;
drop trigger if exists inspection_checklist on public.inspections;
create trigger inspection_checklist after insert on public.inspections
  for each row execute function public.inspection_copy_checklist();

-- The car record also opens for an appointed (not yet closed) inspection
create or replace function public.technician_can_access_vehicle(p_vehicle_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() = 'technician', false) and (
    exists (select 1 from public.work_orders where vehicle_id = p_vehicle_id
      and organization_id = public.current_org_id() and assigned_to = auth.uid())
    or exists (select 1 from public.inspections where vehicle_id = p_vehicle_id
      and organization_id = public.current_org_id() and performed_by = auth.uid() and status = 'draft'))
$$;

-- Technicians no longer start inspections or add/remove checklist points
drop policy if exists technician_insert on public.inspections;
drop policy if exists technician_update on public.inspections;
create policy technician_update on public.inspections for update to authenticated
  using (organization_id = public.current_org_id() and performed_by = auth.uid()
         and public.current_role() = 'technician')
  with check (organization_id = public.current_org_id() and performed_by = auth.uid());
drop policy if exists technician_draft on public.inspection_results;
create policy technician_draft on public.inspection_results for update to authenticated
  using (organization_id = public.current_org_id() and public.current_role() = 'technician'
    and exists (select 1 from public.inspections i where i.id = inspection_id
      and i.status = 'draft' and i.performed_by = auth.uid()))
  with check (organization_id = public.current_org_id()
    and exists (select 1 from public.inspections i where i.id = inspection_id
      and i.status = 'draft' and i.performed_by = auth.uid()));

-- Technicians fill in; they cannot change what was appointed
create or replace function public.guard_technician_inspection() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.current_role() = 'technician' then
    if tg_table_name = 'inspections' then
      if (new.vehicle_id, new.template_id, new.performed_by, new.started_at)
         is distinct from (old.vehicle_id, old.template_id, old.performed_by, old.started_at) then
        raise exception 'Only the admin can change the appointment.';
      end if;
    elsif (new.inspection_id, new.category, new.label)
          is distinct from (old.inspection_id, old.category, old.label) then
      raise exception 'Checklist points cannot be changed.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists technician_guard on public.inspections;
create trigger technician_guard before update on public.inspections
  for each row execute function public.guard_technician_inspection();
drop trigger if exists technician_guard on public.inspection_results;
create trigger technician_guard before update on public.inspection_results
  for each row execute function public.guard_technician_inspection();

-- No closing with unanswered points
create or replace function public.inspection_complete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and exists (select 1 from public.inspection_results
      where inspection_id = new.id and result = 'pending') then
    raise exception 'Answer every checklist point before closing.';
  end if;
  return new;
end $$;
drop trigger if exists inspection_complete on public.inspections;
create trigger inspection_complete before update on public.inspections
  for each row execute function public.inspection_complete();

-- Draft standard van checklist (edit to suit)
with t as (
  insert into public.inspection_templates(organization_id, name)
  select id, 'Kontrolli standard i furgonit' from public.organizations o
  where not exists (select 1 from public.inspection_templates x
    where x.organization_id = o.id and x.name = 'Kontrolli standard i furgonit')
  returning id, organization_id
)
insert into public.inspection_template_items(organization_id, template_id, category, label, position)
select t.organization_id, t.id, v.c, v.l, v.p from t cross join (values
 ('Frenat','Ferodot dhe disqet para',1), ('Frenat','Ferodot dhe disqet ose tamburët pas',2),
 ('Frenat','Vaji i frenave dhe tubat',3), ('Frenat','Freni i dorës',4),
 ('Gomat dhe rrotat','Gjendja dhe thellësia e gomave',5), ('Gomat dhe rrotat','Presioni, përfshirë gomën rezervë',6),
 ('Timoni dhe suspensioni','Lojëra në timon dhe testina',7), ('Timoni dhe suspensioni','Amortizatorët dhe sustat',8),
 ('Motori dhe lëngjet','Niveli i vajit dhe rrjedhje',9), ('Motori dhe lëngjet','Antifrizi dhe sistemi i ftohjes',10),
 ('Motori dhe lëngjet','Rripat dhe tubat',11), ('Motori dhe lëngjet','Marmita dhe shkarkimi',12),
 ('Dritat dhe elektrika','Dritat dhe sinjalet',13), ('Dritat dhe elektrika','Bateria dhe karikimi',14),
 ('Dritat dhe elektrika','Llambat paralajmëruese në panel',15), ('Karroceria dhe siguria','Xhamat, pasqyrat dhe fshirëset',16),
 ('Karroceria dhe siguria','Dyert, rripat e sigurimit dhe ndenjëset',17),
 ('Karroceria dhe siguria','Trekëndëshi, fikësja dhe kutia e ndihmës së parë',18)
) v(c,l,p);
commit;
