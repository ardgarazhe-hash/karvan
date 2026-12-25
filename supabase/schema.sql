-- KARVAN Fleet Control v1.0 â€” PostgreSQL / Supabase schema
-- Apply in Supabase SQL Editor. Designed for multi-company data isolation,
-- although the first release exposes the admin workspace only.
create extension if not exists pgcrypto;

create type public.app_role as enum ('owner','admin','technician','viewer');
create type public.vehicle_status as enum ('active','maintenance','inactive','sold');
create type public.job_status as enum ('draft','open','approved','in_progress','waiting_parts','completed','cancelled');
create type public.severity as enum ('info','warning','critical');

create table public.organizations (
 id uuid primary key default gen_random_uuid(), name text not null, legal_name text,
 tax_number text, email text, phone text, address text, created_at timestamptz not null default now()
);
create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 organization_id uuid references public.organizations(id) on delete set null,
 full_name text not null default '', role public.app_role not null default 'technician',
 preferred_language text not null default 'sq' check (preferred_language in ('sq','en')),
 active boolean not null default true, created_at timestamptz not null default now()
);
create table public.customers (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null, tax_number text, contact_name text, email text, phone text, address text, notes text,
 active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.vehicles (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 customer_id uuid references public.customers(id) on delete set null,
 fleet_code text, registration text not null, vin text, make text not null, model text not null,
 model_year int check (model_year between 1950 and 2100), engine text, engine_code text, fuel_type text,
 transmission text, current_odometer bigint not null default 0 check (current_odometer >= 0),
 odometer_unit text not null default 'km' check (odometer_unit in ('km','mi')),
 status public.vehicle_status not null default 'active', first_registration date, notes text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (organization_id, registration), unique (organization_id, vin)
);
create index vehicles_customer_idx on public.vehicles(customer_id);
create index vehicles_org_status_idx on public.vehicles(organization_id,status);
create table public.vehicle_documents (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade,
 document_type text not null, title text not null, storage_path text not null, valid_until date, uploaded_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.odometer_readings (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, reading bigint not null check(reading >= 0),
 recorded_at timestamptz not null default now(), source text not null default 'manual', notes text,
 recorded_by uuid references public.profiles(id)
);
create index odometer_vehicle_date_idx on public.odometer_readings(vehicle_id,recorded_at desc);
create table public.maintenance_plans (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, name text not null, description text,
 interval_km bigint, interval_days int, last_done_km bigint, last_done_at date, next_due_km bigint, next_due_at date,
 active boolean not null default true, created_at timestamptz not null default now(),
 check(interval_km is not null or interval_days is not null)
);
create table public.maintenance_events (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, plan_id uuid references public.maintenance_plans(id) on delete set null,
 title text not null, description text, performed_at timestamptz not null default now(), odometer bigint,
 labour_cost numeric(12,2) not null default 0, parts_cost numeric(12,2) not null default 0,
 currency char(3) not null default 'EUR', performed_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create index maintenance_vehicle_date_idx on public.maintenance_events(vehicle_id,performed_at desc);
create table public.work_orders (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete restrict, customer_id uuid references public.customers(id) on delete set null,
 order_number text not null, title text not null, complaint text, diagnosis text, resolution text,
 status public.job_status not null default 'open', priority public.severity not null default 'info',
 opened_at timestamptz not null default now(), due_at timestamptz, completed_at timestamptz,
 appointment_at timestamptz,
 visit_type text not null default 'diagnosis' check (visit_type in ('diagnosis','repair')),
 duration_minutes integer not null default 60 check (duration_minutes between 15 and 600),
 procedure_instructions text not null default '',
 checklist jsonb not null default '[]'::jsonb,
 odometer_in bigint, odometer_out bigint, labour_cost numeric(12,2) not null default 0,
 parts_cost numeric(12,2) not null default 0, currency char(3) not null default 'EUR',
 assigned_to uuid references public.profiles(id), technician_name text, created_by uuid references public.profiles(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,order_number)
);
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

create table public.parts (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 sku text, name text not null, brand text, supplier text, unit text not null default 'piece',
 quantity numeric(12,2) not null default 0, purchase_price numeric(12,2) not null default 0,
 sale_price numeric(12,2) not null default 0, currency char(3) not null default 'EUR', created_at timestamptz not null default now()
);
create table public.work_order_items (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 work_order_id uuid not null references public.work_orders(id) on delete cascade,
 item_type text not null check(item_type in ('part','labour','other')), part_id uuid references public.parts(id) on delete set null,
 description text not null, quantity numeric(12,2) not null default 1, unit_price numeric(12,2) not null default 0,
 line_total numeric(12,2) generated always as (quantity * unit_price) stored, created_at timestamptz not null default now()
);
create table public.diagnostic_records (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, work_order_id uuid references public.work_orders(id) on delete set null,
 control_module text, fault_code text, description text, severity public.severity not null default 'info',
 status text not null default 'open' check(status in ('open','investigating','resolved','recurring')),
 freeze_frame jsonb not null default '{}'::jsonb, measurements jsonb not null default '{}'::jsonb,
 observed_at timestamptz not null default now(), recorded_by uuid references public.profiles(id)
);
create table public.expenses (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid references public.vehicles(id) on delete set null, customer_id uuid references public.customers(id) on delete set null,
 category text not null, description text, amount numeric(12,2) not null check(amount >= 0), currency char(3) not null default 'EUR',
 expense_date date not null default current_date, supplier text, created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.attachments (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid references public.vehicles(id) on delete cascade, work_order_id uuid references public.work_orders(id) on delete cascade,
 maintenance_event_id uuid references public.maintenance_events(id) on delete cascade,
 file_name text not null, storage_path text not null, mime_type text, uploaded_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.telematics_devices (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, provider text not null default 'traccar', external_device_id text,
 imei text, device_model text, installed_at date, last_seen_at timestamptz, active boolean not null default true,
 created_at timestamptz not null default now(), unique(provider,external_device_id)
);
create table public.telemetry_records (
 id bigserial primary key, organization_id uuid not null references public.organizations(id) on delete cascade,
 vehicle_id uuid not null references public.vehicles(id) on delete cascade, recorded_at timestamptz not null,
 latitude double precision, longitude double precision, speed_kph numeric(8,2), ignition_on boolean,
 odometer bigint, engine_hours numeric(12,2), parameters jsonb not null default '{}'::jsonb
);
create index telemetry_vehicle_time_idx on public.telemetry_records(vehicle_id,recorded_at desc);
create table public.audit_logs (
 id bigserial primary key, organization_id uuid references public.organizations(id) on delete cascade,
 actor_id uuid references public.profiles(id), action text not null, entity_table text not null,
 entity_id text, before_data jsonb, after_data jsonb, created_at timestamptz not null default now()
);

-- Security: authenticated users can only access rows belonging to their organization.
-- The first deployment should create one KARVAN organization and assign the owner profile.
create or replace function public.current_org_id() returns uuid language sql stable security definer set search_path=public
as $$ select organization_id from public.profiles where id=auth.uid() and active=true limit 1 $$;
create or replace function public.current_role() returns public.app_role language sql stable security definer set search_path=public
as $$ select role from public.profiles where id=auth.uid() and active=true limit 1 $$;

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
-- RLS enabled for all tenant-owned business tables.
do $$ declare t text; begin
 foreach t in array array['customers','vehicles','vehicle_documents','odometer_readings','maintenance_plans','maintenance_events','work_orders','parts','work_order_items','diagnostic_records','expenses','attachments','telematics_devices','telemetry_records','audit_logs'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy tenant_select on public.%I for select to authenticated using (organization_id = public.current_org_id())',t);
  execute format('create policy tenant_insert on public.%I for insert to authenticated with check (organization_id = public.current_org_id() and public.current_role() in (''owner'',''admin'',''technician''))',t);
  execute format('create policy tenant_update on public.%I for update to authenticated using (organization_id = public.current_org_id() and public.current_role() in (''owner'',''admin'',''technician'')) with check (organization_id = public.current_org_id() and public.current_role() in (''owner'',''admin'',''technician''))',t);
  execute format('create policy tenant_delete on public.%I for delete to authenticated using (organization_id = public.current_org_id() and public.current_role() in (''owner'',''admin''))',t);
 end loop;
end $$;
create policy org_select on public.organizations for select to authenticated using (id=public.current_org_id());
create policy profile_select on public.profiles for select to authenticated using (id=auth.uid() or organization_id=public.current_org_id());
-- Profile role/organization changes are intentionally not permitted from the client.
-- Manage profiles through a trusted server-side admin operation using the service role.


