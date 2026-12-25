-- Rebuild only (new database): run after 006b and before 007.
-- On your live database it stops at the first "already exists" and changes nothing.
begin;
create table public.inspection_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid, name text not null, active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete set null (customer_id)
);
create table public.inspection_template_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  template_id uuid not null, category text not null, label text not null,
  position integer not null default 0,
  foreign key (organization_id, template_id) references public.inspection_templates(organization_id, id) on delete cascade
);
create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null, template_id uuid, performed_by uuid,
  status text not null default 'draft' check (status in ('draft','closed')),
  odometer bigint, notes text,
  started_at timestamptz not null default now(), closed_at timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, vehicle_id) references public.vehicles(organization_id, id) on delete restrict,
  foreign key (organization_id, template_id) references public.inspection_templates(organization_id, id) on delete set null (template_id),
  foreign key (organization_id, performed_by) references public.profiles(organization_id, id) on delete set null (performed_by)
);
create table public.inspection_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  inspection_id uuid not null, category text not null, label text not null,
  result text not null default 'ok' check (result in ('ok','defect','na')),
  severity public.severity, comment text, photos text[] not null default '{}',
  repair_status text not null default 'open' check (repair_status in ('open','in_repair','repaired')),
  repair_comment text, repair_photos text[] not null default '{}',
  repaired_at timestamptz, work_order_id uuid,
  check (result <> 'defect' or severity is not null),
  foreign key (organization_id, inspection_id) references public.inspections(organization_id, id) on delete cascade,
  foreign key (organization_id, work_order_id) references public.work_orders(organization_id, id) on delete set null (work_order_id)
);

-- Assumed definitions: created only if missing.
do $$ begin
  if to_regprocedure('public.is_admin()') is null then
    create function public.is_admin() returns boolean language sql stable security definer set search_path = public
    as 'select coalesce(public.current_role() in (''owner'',''admin''), false)';
  end if;
  if to_regprocedure('public.is_staff()') is null then
    create function public.is_staff() returns boolean language sql stable security definer set search_path = public
    as 'select coalesce(public.current_role() in (''owner'',''admin'',''technician''), false)';
  end if;
end $$;

do $$ declare t text; begin
  foreach t in array array['inspection_templates','inspection_template_items','inspections','inspection_results'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['inspection_templates','inspection_template_items'] loop
    execute format('create policy admin_write on public.%I for all to authenticated using (organization_id = public.current_org_id() and public.is_admin()) with check (organization_id = public.current_org_id() and public.is_admin())', t);
    execute format('create policy tenant_select on public.%I for select to authenticated using (organization_id = public.current_org_id() and public.is_staff())', t);
  end loop;
end $$;
create policy client_select on public.inspections for select to authenticated
  using (organization_id = public.current_org_id() and status = 'closed' and vehicle_id in (select id from public.vehicles));
create policy client_select on public.inspection_results for select to authenticated
  using (organization_id = public.current_org_id() and inspection_id in (select id from public.inspections));

create function public.lock_inspections() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'closed' then raise exception 'closed inspections cannot be deleted'; end if;
    return old;
  end if;
  if old.status = 'closed' then raise exception 'closed inspections cannot be changed'; end if;
  if new.status = 'closed' and old.status = 'draft' then new.closed_at := now(); end if;
  return new;
end $$;
create trigger inspections_lock before update or delete on public.inspections
  for each row execute function public.lock_inspections();

create function public.lock_results() returns trigger language plpgsql as $$
begin return coalesce(new, old); end $$;  -- real body is set by 008
create trigger results_lock before insert or update or delete on public.inspection_results
  for each row execute function public.lock_results();
commit;
