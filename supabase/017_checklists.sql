-- KARVAN: more checklist options for inspections and jobs. Run after 016_parts_pause.sql.
begin;

-- 1. Inspection points: "watch" = works now, check again soon. A measurement can be written on any point.
alter table public.inspection_results add column if not exists measurement text check (length(measurement) <= 60);
alter table public.inspection_results add column if not exists position integer not null default 0;
alter table public.inspection_results drop constraint if exists inspection_results_result_check;
alter table public.inspection_results add constraint inspection_results_result_check
  check (result in ('pending','ok','watch','defect','na'));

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

-- 2. More points in the standard checklist. The admin can add or remove points in the app.
-- Inspections that already exist keep their own points.
insert into public.inspection_template_items(organization_id, template_id, category, label, position)
select t.organization_id, t.id, v.c, v.l, v.p from public.inspection_templates t cross join (values
 ('Frenat','Treguesi ABS dhe sensorët',19),
 ('Frenat','Testi i frenimit në rrugë',20),
 ('Gomat dhe rrotat','Bulonat e rrotave',21),
 ('Gomat dhe rrotat','Konsumimi i pabarabartë i gomave',22),
 ('Timoni dhe suspensioni','Kushinetat e rrotave',23),
 ('Timoni dhe suspensioni','Krahët dhe gomat e suspensionit',24),
 ('Motori dhe lëngjet','Filtrat e ajrit, vajit dhe karburantit',25),
 ('Motori dhe lëngjet','Sistemi i karburantit dhe rrjedhjet',26),
 ('Motori dhe lëngjet','Zhurma ose dridhje të motorit',27),
 ('Motori dhe lëngjet','DPF, EGR dhe AdBlue',28),
 ('Transmisioni','Kambio dhe friksioni',29),
 ('Transmisioni','Gjysmëboshtet dhe mansheta',30),
 ('Dritat dhe elektrika','Kondicioneri dhe ngrohja',31),
 ('Dritat dhe elektrika','Boria dhe kamera e parkimit',32),
 ('Karroceria dhe siguria','Dëmtime të karrocerisë dhe ndryshk',33),
 ('Karroceria dhe siguria','Hapësira e ngarkesës dhe pikat e lidhjes',34)
) v(c,l,p)
where t.name = 'Kontrolli standard i furgonit'
  and not exists (select 1 from public.inspection_template_items i where i.template_id = t.id and i.label = v.l);

-- 3. Job checklist: done, not needed or problem, each with a note. Answers can be corrected until the job is sent.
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

      if (old_item - 'done' - 'state' - 'note') is distinct from (new_item - 'done' - 'state' - 'note') then
        raise exception 'Checklist instructions cannot be changed by technicians.';
      end if;

      if jsonb_typeof(new_item -> 'done') is distinct from 'boolean' then
        raise exception 'Checklist completion must be true or false.';
      end if;

      if coalesce(new_item ->> 'state', 'ok') not in ('ok','na','problem') or length(coalesce(new_item ->> 'note', '')) > 1000 then
        raise exception 'Checklist completion must be true or false.';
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

    if exists (
      select 1 from jsonb_array_elements(NEW.checklist) as x(item)
      where x.item ->> 'state' = 'problem' and btrim(coalesce(x.item ->> 'note', '')) = ''
    ) then
      raise exception 'Describe every problem in the checklist before submitting the work.';
    end if;
  end if;

  NEW.updated_at := now();
  return NEW;
end;
$$;

commit;
