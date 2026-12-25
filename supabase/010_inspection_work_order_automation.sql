begin;

-- 1. Link each automatically generated work order to its source inspection.
alter table public.work_orders
  add column if not exists source_inspection_id uuid;

-- 2. Ensure an inspection can generate only one work order.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_orders_source_inspection_fk'
      and conrelid = 'public.work_orders'::regclass
  ) then
    alter table public.work_orders
      add constraint work_orders_source_inspection_fk
      foreign key (organization_id, source_inspection_id)
      references public.inspections(organization_id, id);
  end if;
end $$;

create unique index if not exists work_orders_one_per_inspection
  on public.work_orders(organization_id, source_inspection_id)
  where source_inspection_id is not null;

-- 3. Create one repair order when an inspection is closed with defects.
create or replace function public.create_work_order_from_inspection()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_work_order_id uuid;
  v_priority public.severity;
  v_complaint text;
  v_checklist jsonb;
begin
  if old.status = 'closed' or new.status <> 'closed' then
    return new;
  end if;

  if not exists (
    select 1
    from public.inspection_results r
    where r.organization_id = new.organization_id
      and r.inspection_id = new.id
      and r.result = 'defect'
  ) then
    return new;
  end if;

  select
    case max(
      case r.severity
        when 'critical' then 3
        when 'warning' then 2
        when 'info' then 1
        else 0
      end
    )
      when 3 then 'critical'::public.severity
      when 2 then 'warning'::public.severity
      else 'info'::public.severity
    end,
    string_agg(
      concat_ws(': ', r.category, r.label)
      || coalesce(' — ' || nullif(r.comment, ''), '')
      || ' ['
      || r.severity::text
      || ']',
      E'\n' order by r.category, r.label
    ),
    jsonb_agg(
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'text', concat_ws(
          ' — ',
          r.category,
          r.label,
          nullif(r.comment, ''),
          'Rëndësia: ' || r.severity::text
        ),
        'done', false
      )
      order by r.category, r.label
    )
  into v_priority, v_complaint, v_checklist
  from public.inspection_results r
  where r.organization_id = new.organization_id
    and r.inspection_id = new.id
    and r.result = 'defect';

  insert into public.work_orders (
    organization_id,
    vehicle_id,
    customer_id,
    order_number,
    title,
    complaint,
    status,
    priority,
    visit_type,
    duration_minutes,
    procedure_instructions,
    checklist,
    odometer_in,
    assigned_to,
    created_by,
    source_inspection_id
  )
  select
    new.organization_id,
    new.vehicle_id,
    v.customer_id,
    'WO-INS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
    'Riparime nga inspektimi',
    v_complaint,
    'open'::public.job_status,
    v_priority,
    'repair',
    60,
    'Urdhër i krijuar automatikisht nga inspektimi. Kontrolloni gjetjet dhe miratoni punën para fillimit.',
    v_checklist,
    new.odometer,
    new.performed_by,
    auth.uid(),
    new.id
  from public.vehicles v
  where v.organization_id = new.organization_id
    and v.id = new.vehicle_id
  on conflict (organization_id, source_inspection_id)
    where source_inspection_id is not null
  do nothing
  returning id into v_work_order_id;

  -- If this inspection already generated an order, reuse it.
  if v_work_order_id is null then
    select id into v_work_order_id
    from public.work_orders
    where organization_id = new.organization_id
      and source_inspection_id = new.id;
  end if;

  -- Link every defect to the same order.
  if v_work_order_id is not null then
    update public.inspection_results
    set work_order_id = v_work_order_id
    where organization_id = new.organization_id
      and inspection_id = new.id
      and result = 'defect';
  end if;

  return new;
end;
$$;

drop trigger if exists inspection_create_work_order
  on public.inspections;

create trigger inspection_create_work_order
after update of status on public.inspections
for each row
when (old.status is distinct from new.status)
execute function public.create_work_order_from_inspection();

commit;

