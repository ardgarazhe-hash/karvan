alter table public.work_orders
  add column if not exists procedure_instructions text not null default '',
  add column if not exists checklist jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_orders_checklist_array'
      and conrelid = 'public.work_orders'::regclass
  ) then
    alter table public.work_orders
      add constraint work_orders_checklist_array
      check (jsonb_typeof(checklist) = 'array');
  end if;
end $$;

create or replace function public.enforce_work_order_approval_requirements()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  assigned_technician public.profiles%rowtype;
  needs_validation boolean := false;
begin
  if tg_op = 'INSERT' then
    needs_validation := NEW.status = 'approved';
  else
    needs_validation := NEW.status = 'approved'
      and OLD.status is distinct from NEW.status;
  end if;

  if not needs_validation then
    return NEW;
  end if;

  if NEW.assigned_to is null then
    raise exception 'Assign a technician before confirming this work order.';
  end if;

  select * into assigned_technician
  from public.profiles
  where id = NEW.assigned_to;

  if not found
     or assigned_technician.organization_id is distinct from NEW.organization_id
     or assigned_technician.role <> 'technician'
     or assigned_technician.active is not true then
    raise exception 'The assigned technician must be active and belong to this organization.';
  end if;

  if nullif(btrim(NEW.procedure_instructions), '') is null then
    raise exception 'Procedure instructions are required before confirmation.';
  end if;

  if jsonb_typeof(NEW.checklist) is distinct from 'array' then
    raise exception 'The work order checklist must be a JSON array.';
  end if;

  if jsonb_array_length(NEW.checklist) = 0 then
    raise exception 'Add at least one checklist item before confirmation.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(NEW.checklist) as x(item)
    where jsonb_typeof(item) <> 'object'
       or nullif(btrim(item->>'text'), '') is null
  ) then
    raise exception 'Every checklist item must contain text.';
  end if;

  NEW.technician_name := coalesce(
    nullif(btrim(assigned_technician.full_name), ''),
    'Technician'
  );

  return NEW;
end;
$$;

drop trigger if exists work_order_approval_requirements
on public.work_orders;

create trigger work_order_approval_requirements
before insert or update on public.work_orders
for each row
execute function public.enforce_work_order_approval_requirements();
