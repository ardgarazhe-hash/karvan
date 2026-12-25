alter table public.work_orders
  add column if not exists appointment_at timestamptz,
  add column if not exists visit_type text not null default 'diagnosis',
  add column if not exists duration_minutes integer not null default 60;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_orders_visit_type_check'
      and conrelid = 'public.work_orders'::regclass
  ) then
    alter table public.work_orders
      add constraint work_orders_visit_type_check
      check (visit_type in ('diagnosis','repair'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'work_orders_duration_check'
      and conrelid = 'public.work_orders'::regclass
  ) then
    alter table public.work_orders
      add constraint work_orders_duration_check
      check (duration_minutes between 15 and 600);
  end if;
end $$;

create index if not exists work_orders_appointment_idx
  on public.work_orders (organization_id, appointment_at)
  where appointment_at is not null;
