-- KARVAN: puts back the inspection rules of 008 and 009 where they are missing. Run after 025_quote_phases.sql.
-- Do not run 008 or 009 again: they would bring back older rules. Safe to run more than once.
begin;

-- Stop, and change nothing, if something else already fills in the checklist: every point would appear twice.
do $$ declare v text; begin
  select string_agg(t.tgname, ', ') into v from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.inspections'::regclass and not t.tgisinternal
     and p.proname <> 'inspection_copy_checklist' and p.prosrc ~* 'insert\s+into\s+(public\.)?inspection_results';
  if v is not null then raise exception 'Nothing was changed. Another trigger already fills in the checklist: %', v; end if;
  for v in select t.tgname from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.inspections'::regclass and not t.tgisinternal and p.proname = 'inspection_copy_checklist' loop
    execute format('drop trigger %I on public.inspections', v);
  end loop;
end $$;

-- 1. A new inspection gets the points of its checklist
create or replace function public.inspection_copy_checklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.inspection_results(organization_id, inspection_id, category, label, result, position)
  select new.organization_id, new.id, category, label, 'pending', position
  from public.inspection_template_items
  where template_id = new.template_id and organization_id = new.organization_id
  order by position;
  return new;
end $$;
create trigger inspection_checklist after insert on public.inspections
  for each row execute function public.inspection_copy_checklist();

-- Open inspections that were created without their points get them now
insert into public.inspection_results(organization_id, inspection_id, category, label, result, position)
select i.organization_id, i.id, t.category, t.label, 'pending', t.position
from public.inspections i join public.inspection_template_items t on t.template_id = i.template_id and t.organization_id = i.organization_id
where i.status = 'draft' and not exists (select 1 from public.inspection_results r where r.inspection_id = i.id);

-- 2. Only an active technician can be appointed
create or replace function public.inspection_check_assignee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.performed_by is not null and not exists (select 1 from public.profiles
      where id = new.performed_by and organization_id = new.organization_id and role = 'technician' and active) then
    raise exception 'Appoint an active technician.';
  end if;
  return new;
end $$;
drop trigger if exists inspection_assignee on public.inspections;
create trigger inspection_assignee before insert or update of performed_by on public.inspections
  for each row execute function public.inspection_check_assignee();

-- 3. The technician fills in the inspections appointed to them, and nothing else
create or replace function public.technician_can_access_vehicle(p_vehicle_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() = 'technician', false) and (
    exists (select 1 from public.work_orders where vehicle_id = p_vehicle_id
      and organization_id = public.current_org_id() and assigned_to = auth.uid())
    or exists (select 1 from public.inspections where vehicle_id = p_vehicle_id
      and organization_id = public.current_org_id() and performed_by = auth.uid() and status = 'draft'))
$$;
drop policy if exists technician_insert on public.inspections;
drop policy if exists technician_update on public.inspections;
create policy technician_update on public.inspections for update to authenticated
  using (organization_id = public.current_org_id() and performed_by = auth.uid() and public.current_role() = 'technician')
  with check (organization_id = public.current_org_id() and performed_by = auth.uid());
drop policy if exists technician_draft on public.inspection_results;
create policy technician_draft on public.inspection_results for update to authenticated
  using (organization_id = public.current_org_id() and public.current_role() = 'technician'
    and exists (select 1 from public.inspections i where i.id = inspection_id and i.status = 'draft' and i.performed_by = auth.uid()))
  with check (organization_id = public.current_org_id()
    and exists (select 1 from public.inspections i where i.id = inspection_id and i.status = 'draft' and i.performed_by = auth.uid()));

create or replace function public.guard_technician_inspection() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.current_role() = 'technician' then
    if tg_table_name = 'inspections' then
      if (new.vehicle_id, new.template_id, new.performed_by, new.started_at)
         is distinct from (old.vehicle_id, old.template_id, old.performed_by, old.started_at) then
        raise exception 'Only the admin can change the appointment.';
      end if;
    elsif (new.inspection_id, new.category, new.label) is distinct from (old.inspection_id, old.category, old.label) then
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

-- 4. No closing with unanswered points. Inspections closed before this rule are left alone.
create or replace function public.inspection_complete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status is distinct from 'closed'
     and exists (select 1 from public.inspection_results where inspection_id = new.id and result = 'pending') then
    raise exception 'Answer every checklist point before closing.';
  end if;
  return new;
end $$;
drop trigger if exists inspection_complete on public.inspections;
create trigger inspection_complete before update on public.inspections
  for each row execute function public.inspection_complete();

-- 5. The findings of a closed inspection stay as they are; a finding cannot be moved into one either
create or replace function public.lock_results() returns trigger
language plpgsql security definer set search_path = public as $$
declare old_closed boolean := false; new_closed boolean := false;
begin
  if tg_op <> 'INSERT' then select status = 'closed' into old_closed from public.inspections where id = old.inspection_id; end if;
  if tg_op <> 'DELETE' then select status = 'closed' into new_closed from public.inspections where id = new.inspection_id; end if;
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

-- Result: counts only
select (select count(*) from public.inspection_templates t where active and exists (select 1 from public.inspection_template_items i where i.template_id = t.id)) as checklists_ready,
  (select count(*) from public.inspections i where status = 'draft' and not exists (select 1 from public.inspection_results r where r.inspection_id = i.id)) as open_inspections_without_points,
  (select count(*) from public.inspections i where status = 'closed' and not exists (select 1 from public.inspection_results r where r.inspection_id = i.id)) as closed_inspections_without_points,
  (select count(*) from pg_trigger where tgrelid = 'public.inspection_results'::regclass and tgname = 'results_lock' and tgenabled <> 'D') as results_lock;
