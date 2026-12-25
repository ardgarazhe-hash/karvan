begin;

-- Lidh dokumentet ekzistuese me inspektimin përkatës.
alter table public.attachments
  add column if not exists inspection_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'attachments_inspection_fk'
      and conrelid = 'public.attachments'::regclass
  ) then
    alter table public.attachments
      add constraint attachments_inspection_fk
      foreign key (organization_id, inspection_id)
      references public.inspections(organization_id, id)
      on delete cascade;
  end if;
end $$;

-- Lidh kodet diagnostikuese me inspektimin.
alter table public.diagnostic_records
  add column if not exists inspection_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'diagnostic_records_inspection_fk'
      and conrelid = 'public.diagnostic_records'::regclass
  ) then
    alter table public.diagnostic_records
      add constraint diagnostic_records_inspection_fk
      foreign key (organization_id, inspection_id)
      references public.inspections(organization_id, id)
      on delete set null (inspection_id);
  end if;
end $$;

create index if not exists attachments_inspection_idx
  on public.attachments(organization_id, inspection_id)
  where inspection_id is not null;

create index if not exists diagnostic_records_inspection_idx
  on public.diagnostic_records(organization_id, inspection_id)
  where inspection_id is not null;

-- Pjesët e rekomanduara nga tekniku.
-- Nuk përmban çmime ose furnitorë.
-- Garanton lidhjen e rezultatit me organizaten perkatese.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.inspection_results'::regclass
      and conname = 'inspection_results_org_id_id_key'
  ) then
    alter table public.inspection_results
      add constraint inspection_results_org_id_id_key
      unique (organization_id, id);
  end if;
end $$;
create table if not exists public.inspection_recommended_parts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  inspection_id uuid not null,
  inspection_result_id uuid,
  part_number text not null,
  description text,
  quantity numeric(12,2) not null default 1
    check (quantity > 0),
  unit text not null default 'piece',
  reason text,
  work_order_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),

  constraint inspection_recommended_parts_inspection_fk
    foreign key (organization_id, inspection_id)
    references public.inspections(organization_id, id)
    on delete cascade,

  constraint inspection_recommended_parts_result_fk
    foreign key (organization_id, inspection_result_id)
    references public.inspection_results(organization_id, id)
    on delete set null (inspection_result_id),

  constraint inspection_recommended_parts_work_order_fk
    foreign key (organization_id, work_order_id)
    references public.work_orders(organization_id, id)
    on delete set null (work_order_id),

  constraint inspection_recommended_parts_created_by_fk
    foreign key (organization_id, created_by)
    references public.profiles(organization_id, id)
    on delete set null (created_by)
);

create index if not exists inspection_recommended_parts_inspection_idx
  on public.inspection_recommended_parts(organization_id, inspection_id);

create index if not exists inspection_recommended_parts_work_order_idx
  on public.inspection_recommended_parts(organization_id, work_order_id)
  where work_order_id is not null;
-- RLS: recommended parts
alter table public.inspection_recommended_parts enable row level security;

drop policy if exists inspection_recommended_parts_admin_all
  on public.inspection_recommended_parts;

create policy inspection_recommended_parts_admin_all
on public.inspection_recommended_parts
for all to authenticated
using (
  organization_id = public.current_org_id()
  and public.is_org_admin()
)
with check (
  organization_id = public.current_org_id()
  and public.is_org_admin()
);

drop policy if exists inspection_recommended_parts_technician_select
  on public.inspection_recommended_parts;

create policy inspection_recommended_parts_technician_select
on public.inspection_recommended_parts
for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and exists (
    select 1
    from public.inspections i
    where i.id = inspection_id
      and i.organization_id = inspection_recommended_parts.organization_id
      and i.performed_by = auth.uid()
  )
);

drop policy if exists inspection_recommended_parts_technician_insert
  on public.inspection_recommended_parts;

create policy inspection_recommended_parts_technician_insert
on public.inspection_recommended_parts
for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and created_by = auth.uid()
  and work_order_id is null
  and exists (
    select 1
    from public.inspections i
    where i.id = inspection_id
      and i.organization_id = inspection_recommended_parts.organization_id
      and i.performed_by = auth.uid()
      and i.status = 'draft'
  )
);

-- Technician may read attachments linked to their assigned inspections.
drop policy if exists attachments_technician_inspection_select
  on public.attachments;

create policy attachments_technician_inspection_select
on public.attachments
for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and inspection_id is not null
  and exists (
    select 1
    from public.inspections i
    where i.id = attachments.inspection_id
      and i.organization_id = attachments.organization_id
      and i.vehicle_id = attachments.vehicle_id
      and i.performed_by = auth.uid()
  )
);

-- Technician may upload only to their own draft inspection.
drop policy if exists attachments_technician_inspection_insert
  on public.attachments;

create policy attachments_technician_inspection_insert
on public.attachments
for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and inspection_id is not null
  and work_order_id is null
  and vehicle_id is not null
  and uploaded_by = auth.uid()
  and exists (
    select 1
    from public.inspections i
    where i.id = attachments.inspection_id
      and i.organization_id = attachments.organization_id
      and i.vehicle_id = attachments.vehicle_id
      and i.performed_by = auth.uid()
      and i.status = 'draft'
  )
);

-- Technician may read DTC records linked to their inspections.
drop policy if exists diagnostic_records_technician_inspection_select
  on public.diagnostic_records;

create policy diagnostic_records_technician_inspection_select
on public.diagnostic_records
for select to authenticated
using (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and inspection_id is not null
  and exists (
    select 1
    from public.inspections i
    where i.id = diagnostic_records.inspection_id
      and i.organization_id = diagnostic_records.organization_id
      and i.vehicle_id = diagnostic_records.vehicle_id
      and i.performed_by = auth.uid()
  )
);

-- Technician may add DTC records only to their own draft inspection.
drop policy if exists diagnostic_records_technician_inspection_insert
  on public.diagnostic_records;

create policy diagnostic_records_technician_inspection_insert
on public.diagnostic_records
for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and public.current_role() = 'technician'
  and inspection_id is not null
  and work_order_id is null
  and recorded_by = auth.uid()
  and exists (
    select 1
    from public.inspections i
    where i.id = diagnostic_records.inspection_id
      and i.organization_id = diagnostic_records.organization_id
      and i.vehicle_id = diagnostic_records.vehicle_id
      and i.performed_by = auth.uid()
      and i.status = 'draft'
  )
);
-- Private storage bucket for inspection scanner reports.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'inspection-reports',
  'inspection-reports',
  false,
  26214400,
  array['application/pdf']::text[]
)
on conflict (id) do nothing;
-- STORAGE: akses sipas aksesit te kartela e automjetit.

-- Leximi i PDF-ve: p�rdoruesi duhet t� ket� akses
-- te dokumenti p�rmes tabel�s attachments.
drop policy if exists inspection_reports_vehicle_select
on storage.objects;

create policy inspection_reports_vehicle_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'inspection-reports'
  and exists (
    select 1
    from public.attachments a
    where a.storage_path = storage.objects.name
      and a.organization_id = public.current_org_id()
  )
);

-- Ngarkimi nga tekniku: vet�m n� inspektimin e tij aktiv.
-- Struktura e emrit:
-- organization_id/vehicle_id/inspection_id/emri.pdf

drop policy if exists inspection_reports_technician_insert
on storage.objects;

create policy inspection_reports_technician_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'inspection-reports'
  and exists (
    select 1
    from public.inspections i
    where i.organization_id = public.current_org_id()
      and i.performed_by = auth.uid()
      and i.status = 'draft'
      and storage.objects.name like
        i.organization_id::text || '/' ||
        i.vehicle_id::text || '/' ||
        i.id::text || '/%'
  )
);

-- Administratori mund t� ngarkoj� dokumente
-- p�r automjetet e organizat�s.
drop policy if exists inspection_reports_admin_insert
on storage.objects;

create policy inspection_reports_admin_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'inspection-reports'
  and public.is_org_admin()
  and exists (
    select 1
    from public.vehicles v
    where v.organization_id = public.current_org_id()
      and storage.objects.name like
        v.organization_id::text || '/' ||
        v.id::text || '/%'
  )
);

-- Vet�m administratori mund t� ndryshoj� ose fshij� PDF.
drop policy if exists inspection_reports_admin_update
on storage.objects;

create policy inspection_reports_admin_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'inspection-reports'
  and public.is_org_admin()
  and name like public.current_org_id()::text || '/%'
)
with check (
  bucket_id = 'inspection-reports'
  and public.is_org_admin()
  and name like public.current_org_id()::text || '/%'
);

drop policy if exists inspection_reports_admin_delete
on storage.objects;

create policy inspection_reports_admin_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'inspection-reports'
  and public.is_org_admin()
  and name like public.current_org_id()::text || '/%'
);

-- Zgjerimi i automatizimit: checklist, DTC dhe pjese te rekomanduara.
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

  -- Kontrollo nese ekziston te pakten nje gjetje.
  if not (
    exists (
      select 1 from public.inspection_results r
      where r.organization_id = new.organization_id
        and r.inspection_id = new.id
        and r.result = 'defect'
    )
    or exists (
      select 1 from public.diagnostic_records d
      where d.organization_id = new.organization_id
        and d.inspection_id = new.id
    )
    or exists (
      select 1 from public.inspection_recommended_parts p
      where p.organization_id = new.organization_id
        and p.inspection_id = new.id
    )
  ) then
    return new;
  end if;

  -- Prioriteti me i larte nga defektet dhe DTC.
  select
    case greatest(
      coalesce((
        select max(
          case r.severity
            when 'critical' then 3
            when 'warning' then 2
            when 'info' then 1
            else 0
          end
        )
        from public.inspection_results r
        where r.organization_id = new.organization_id
          and r.inspection_id = new.id
          and r.result = 'defect'
      ), 0),
      coalesce((
        select max(
          case d.severity
            when 'critical' then 3
            when 'warning' then 2
            when 'info' then 1
            else 0
          end
        )
        from public.diagnostic_records d
        where d.organization_id = new.organization_id
          and d.inspection_id = new.id
      ), 0)
    )
      when 3 then 'critical'::public.severity
      when 2 then 'warning'::public.severity
      else 'info'::public.severity
    end
  into v_priority;

  -- Raporti i gjetjeve ne pershkrimin e urdhrit.
  select string_agg(x.item, E'\n' order by x.sort_order, x.item)
  into v_complaint
  from (
    select
      1 as sort_order,
      concat_ws(': ', r.category, r.label)
        || coalesce(' - ' || nullif(r.comment, ''), '')
        || ' [' || r.severity::text || ']' as item
    from public.inspection_results r
    where r.organization_id = new.organization_id
      and r.inspection_id = new.id
      and r.result = 'defect'

    union all

    select
      2,
      'DTC ' || d.fault_code
        || coalesce(' - ' || nullif(d.control_module, ''), '')
        || coalesce(' - ' || nullif(d.description, ''), '')
        || ' [' || d.severity::text || ']'
    from public.diagnostic_records d
    where d.organization_id = new.organization_id
      and d.inspection_id = new.id

    union all

    select
      3,
      'Pjese e rekomanduar: ' || p.part_number
        || coalesce(' - ' || nullif(p.description, ''), '')
        || ' | Sasia: ' || p.quantity::text || ' ' || p.unit
        || coalesce(' | Arsyeja: ' || nullif(p.reason, ''), '')
    from public.inspection_recommended_parts p
    where p.organization_id = new.organization_id
      and p.inspection_id = new.id
  ) x;

  -- Krijo checklist per administratorin nga te gjitha gjetjet.
  select jsonb_agg(
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'text', x.item,
      'done', false
    )
    order by x.sort_order, x.item
  )
  into v_checklist
  from (
    select
      1 as sort_order,
      concat_ws(' - ', r.category, r.label, nullif(r.comment, ''))
        || ' ['
        || r.severity::text
        || ']' as item
    from public.inspection_results r
    where r.organization_id = new.organization_id
      and r.inspection_id = new.id
      and r.result = 'defect'

    union all

    select
      2,
      'Kontrollo DTC ' || d.fault_code
        || coalesce(' - ' || nullif(d.description, ''), '')
    from public.diagnostic_records d
    where d.organization_id = new.organization_id
      and d.inspection_id = new.id

    union all

    select
      3,
      'Kontrollo pjesen ' || p.part_number
        || ' | Sasia: ' || p.quantity::text || ' ' || p.unit
    from public.inspection_recommended_parts p
    where p.organization_id = new.organization_id
      and p.inspection_id = new.id
  ) x;

  -- Krijo vetem nje urdher pune per inspektim.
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
    'Urdher i krijuar automatikisht. Administratori duhet te kontrolloje gjetjet, pjeset dhe proceduren para miratimit.',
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

  -- Nese ekziston urdhri, perdor te njejtin.
  if v_work_order_id is null then
    select id into v_work_order_id
    from public.work_orders
    where organization_id = new.organization_id
      and source_inspection_id = new.id;
  end if;

  -- Lidh defektet me urdhrin.
  update public.inspection_results
  set work_order_id = v_work_order_id
  where organization_id = new.organization_id
    and inspection_id = new.id
    and result = 'defect';

  -- Lidh kodet diagnostikuese me urdhrin.
  update public.diagnostic_records
  set work_order_id = v_work_order_id
  where organization_id = new.organization_id
    and inspection_id = new.id;

  -- Lidh pjeset e rekomanduara me urdhrin.
  update public.inspection_recommended_parts
  set work_order_id = v_work_order_id
  where organization_id = new.organization_id
    and inspection_id = new.id;

  return new;
end;
$$;
commit;