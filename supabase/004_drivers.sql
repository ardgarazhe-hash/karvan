create table if not exists public.drivers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  phone text,
  email text,
  license_number text,
  license_category text,
  license_expiry date,
  hired_on date,
  current_vehicle_id uuid references public.vehicles(id) on delete set null,
  status text not null default 'active'
    check (status in ('active','inactive','archived')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists drivers_org_status_idx
  on public.drivers(organization_id, status);

create index if not exists drivers_vehicle_idx
  on public.drivers(current_vehicle_id);

create unique index if not exists drivers_org_license_unique
  on public.drivers(organization_id, lower(license_number))
  where license_number is not null and trim(license_number) <> '';

alter table public.drivers enable row level security;

drop policy if exists drivers_tenant_select on public.drivers;
drop policy if exists drivers_tenant_insert on public.drivers;
drop policy if exists drivers_tenant_update on public.drivers;
drop policy if exists drivers_tenant_delete on public.drivers;

create policy drivers_tenant_select
  on public.drivers for select to authenticated
  using (organization_id = public.current_org_id());

create policy drivers_tenant_insert
  on public.drivers for insert to authenticated
  with check (
    organization_id = public.current_org_id()
    and public.current_role() in ('owner','admin','technician')
  );

create policy drivers_tenant_update
  on public.drivers for update to authenticated
  using (
    organization_id = public.current_org_id()
    and public.current_role() in ('owner','admin','technician')
  )
  with check (
    organization_id = public.current_org_id()
    and public.current_role() in ('owner','admin','technician')
  );

create policy drivers_tenant_delete
  on public.drivers for delete to authenticated
  using (
    organization_id = public.current_org_id()
    and public.current_role() in ('owner','admin')
  );
