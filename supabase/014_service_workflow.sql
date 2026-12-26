-- Run once, after 013_workflow.sql. Safe to run again.
-- Service workflow: new car -> assigned inspection -> evaluation -> quote ->
-- client confirmation -> repair with photos and DTC report -> car card updated.
begin;

-- 1. A new car gets an inspection for the technician chosen in the form ------
alter table public.vehicles add column if not exists intake_technician_id uuid references public.profiles(id) on delete set null;
alter table public.inspection_templates add column if not exists instructions text not null default '';
alter table public.inspections
  add column if not exists instructions text not null default '',
  add column if not exists vin_read text;

update public.inspection_templates set instructions =
'Lidhni skanerin OBD dhe ngarkoni raportin PDF.
Kontrolloni që VIN dhe kilometrazhi i lexuar përputhen me automjetin.
Plotësoni çdo pikë të listës së kontrollit.
Për çdo defekt shënoni rëndësinë dhe përshkruani problemin.
Shtoni pjesët e nevojshme dhe dërgoni inspektimin për shqyrtim.'
where instructions = '';

create or replace function public.inspection_instructions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.instructions = '' then
    select coalesce(instructions, '') into new.instructions from public.inspection_templates
     where id = new.template_id and organization_id = new.organization_id;
    new.instructions := coalesce(new.instructions, '');
  elsif tg_op = 'UPDATE' and public.current_role() = 'technician' and new.instructions is distinct from old.instructions then
    raise exception 'Only the admin can change the instructions.';
  end if;
  return new;
end $$;
drop trigger if exists inspection_instructions on public.inspections;
create trigger inspection_instructions before insert or update on public.inspections
  for each row execute function public.inspection_instructions();

create or replace function public.auto_inspection() returns trigger
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select id into t from public.inspection_templates
   where organization_id = new.organization_id and active order by created_at limit 1;
  if t is not null then
    insert into public.inspections(organization_id, vehicle_id, template_id, performed_by)
    values (new.organization_id, new.id, t, new.intake_technician_id);
  end if;
  return new;
end $$;

-- 2. Repair guide: what to do and which parts, per defect or DTC code --------
create table if not exists public.repair_guides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  match_type text not null check (match_type in ('defect','dtc')),
  match_value text not null check (btrim(match_value) <> ''),
  steps_sq text not null default '', steps_en text not null default '',
  -- one part per line, same order in both languages
  parts_sq text not null default '', parts_en text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, match_type, match_value)
);
alter table public.repair_guides enable row level security;
drop policy if exists repair_guides_admin_all on public.repair_guides;
create policy repair_guides_admin_all on public.repair_guides for all to authenticated
  using (organization_id = public.current_org_id() and public.is_org_admin())
  with check (organization_id = public.current_org_id() and public.is_org_admin());
drop policy if exists repair_guides_technician_select on public.repair_guides;
create policy repair_guides_technician_select on public.repair_guides for select to authenticated
  using (organization_id = public.current_org_id() and public.current_role() = 'technician');
revoke all on public.repair_guides from anon;
grant select, insert, update, delete on public.repair_guides to authenticated;

-- 3. Evaluation and quote lines on the automatic work order ------------------
alter table public.work_orders
  add column if not exists evaluation jsonb not null default '[]'::jsonb,
  add column if not exists remaining_codes text[] not null default '{}';
alter table public.work_order_items add column if not exists description_en text;

create or replace function public.evaluate_inspection(p_org uuid, p_inspection uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) - 'rank' order by x.rank desc, x.source), '[]'::jsonb) from (
    select 'defect' as kind, r.label as source, r.category, r.severity::text as severity, coalesce(r.comment, '') as comment,
           g.steps_sq, g.steps_en, g.parts_sq, g.parts_en,
           case r.severity when 'critical' then 3 when 'warning' then 2 else 1 end as rank
    from public.inspection_results r
    left join lateral (select * from public.repair_guides g
      where g.organization_id = p_org and g.active and g.match_type = 'defect'
        and lower(btrim(g.match_value)) in (lower(r.label), lower(r.category))
      order by (lower(btrim(g.match_value)) = lower(r.label)) desc limit 1) g on true
    where r.organization_id = p_org and r.inspection_id = p_inspection and r.result = 'defect'
    union all
    select 'dtc', d.fault_code, coalesce(d.control_module, ''), d.severity::text, coalesce(d.description, ''),
           g.steps_sq, g.steps_en, g.parts_sq, g.parts_en,
           case d.severity when 'critical' then 3 when 'warning' then 2 else 1 end
    from public.diagnostic_records d
    -- the longest match wins: P0301 before P030
    left join lateral (select * from public.repair_guides g
      where g.organization_id = p_org and g.active and g.match_type = 'dtc'
        and left(upper(d.fault_code), length(btrim(g.match_value))) = upper(btrim(g.match_value))
      order by length(btrim(g.match_value)) desc limit 1) g on true
    where d.organization_id = p_org and d.inspection_id = p_inspection
  ) x
$$;
revoke all on function public.evaluate_inspection(uuid, uuid) from public, anon, authenticated;

create or replace function public.work_order_evaluation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source_inspection_id is not null then
    new.evaluation := public.evaluate_inspection(new.organization_id, new.source_inspection_id);
  end if;
  return new;
end $$;
drop trigger if exists work_order_evaluation on public.work_orders;
create trigger work_order_evaluation before insert on public.work_orders
  for each row execute function public.work_order_evaluation();

create or replace function public.work_order_quote_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source_inspection_id is null then return new; end if;
  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  select new.organization_id, new.id, 'part', concat_ws(' - ', p.part_number, nullif(p.description, '')), null, p.quantity
  from public.inspection_recommended_parts p
  where p.organization_id = new.organization_id and p.inspection_id = new.source_inspection_id;

  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  select distinct on (lower(btrim(s.line))) new.organization_id, new.id, 'part', btrim(s.line), nullif(btrim(e.line), ''), 1
  from jsonb_array_elements(new.evaluation) x
  cross join lateral regexp_split_to_table(coalesce(x->>'parts_sq', ''), '\r?\n') with ordinality s(line, n)
  left join lateral regexp_split_to_table(coalesce(x->>'parts_en', ''), '\r?\n') with ordinality e(line, n) on e.n = s.n
  where btrim(s.line) <> ''
  order by lower(btrim(s.line));

  insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity)
  values (new.organization_id, new.id, 'labour', 'Puna (orë)', 'Labour (hours)', 1);
  return new;
end $$;
drop trigger if exists work_order_quote_lines on public.work_orders;
create trigger work_order_quote_lines after insert on public.work_orders
  for each row execute function public.work_order_quote_lines();

-- 4. Quote sent to the client through a private link -------------------------
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  token_hash bytea not null unique, -- the link itself is never stored
  status text not null default 'sent' check (status in ('sent','accepted','declined','replaced')),
  items jsonb not null, total numeric(12,2) not null, currency char(3) not null default 'EUR',
  client_name text, client_note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  responded_at timestamptz
);
create index if not exists quotes_order_idx on public.quotes(work_order_id, created_at desc);
create unique index if not exists quotes_one_open on public.quotes(work_order_id) where status = 'sent';
alter table public.quotes enable row level security;
drop policy if exists quotes_admin_select on public.quotes;
create policy quotes_admin_select on public.quotes for select to authenticated
  using (organization_id = public.current_org_id() and public.is_org_admin());
revoke all on public.quotes from anon, authenticated;
grant select on public.quotes to authenticated;

-- Totals follow the quote lines, and changing a line withdraws a sent quote.
create or replace function public.quote_lines_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid; v public.work_orders%rowtype;
begin
  if tg_op = 'DELETE' then v_order := old.work_order_id; else v_order := new.work_order_id; end if;
  select * into v from public.work_orders where id = v_order;
  if not found or v.source_inspection_id is null then return null; end if;
  if v.status not in ('draft','open') then
    raise exception 'The quote can no longer be changed.';
  end if;
  update public.quotes set status = 'replaced' where work_order_id = v_order and status = 'sent';
  update public.work_orders w set labour_cost = t.labour, parts_cost = t.parts
  from (select coalesce(sum(line_total) filter (where item_type = 'labour'), 0) labour,
               coalesce(sum(line_total) filter (where item_type <> 'labour'), 0) parts
        from public.work_order_items where work_order_id = v_order) t
  where w.id = v_order and (w.labour_cost, w.parts_cost) is distinct from (t.labour, t.parts);
  return null;
end $$;
drop trigger if exists quote_lines_changed on public.work_order_items;
create trigger quote_lines_changed after insert or update or delete on public.work_order_items
  for each row execute function public.quote_lines_changed();

create or replace function public.create_quote_link(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v public.work_orders%rowtype; v_items jsonb; v_total numeric; v_token text;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  select * into v from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or v.status <> 'open' then raise exception 'This order is not waiting for a quote.'; end if;
  if v.assigned_to is null or not exists (select 1 from public.profiles
      where id = v.assigned_to and organization_id = v.organization_id and role = 'technician' and active) then
    raise exception 'Assign a technician before confirming this work order.';
  end if;
  select jsonb_agg(jsonb_build_object('type', item_type, 'sq', description, 'en', coalesce(nullif(description_en, ''), description),
           'quantity', quantity, 'unit_price', unit_price, 'total', line_total) order by item_type desc, created_at, description), sum(line_total)
    into v_items, v_total from public.work_order_items where work_order_id = v.id and quantity > 0;
  if v_items is null or v_total <= 0 then raise exception 'Enter the prices before sending the quote.'; end if;

  update public.quotes set status = 'replaced' where work_order_id = v.id and status = 'sent';
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.quotes(organization_id, work_order_id, token_hash, items, total, currency, created_by)
  values (v.organization_id, v.id, sha256(convert_to(v_token, 'UTF8')), v_items, v_total, v.currency, auth.uid());
  return v_token;
end $$;

create or replace function public.get_quote(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', o.name, 'order_number', w.order_number,
    'vehicle', concat_ws(' ', v.make, v.model), 'plate', v.registration,
    'status', case when q.status = 'sent' and q.expires_at < now() then 'expired' else q.status end,
    'items', q.items, 'total', q.total, 'currency', q.currency, 'expires_at', q.expires_at,
    'findings', (select coalesce(jsonb_agg(jsonb_build_object('source', e->>'source', 'severity', e->>'severity')), '[]'::jsonb)
                 from jsonb_array_elements(w.evaluation) e))
  from public.quotes q
  join public.work_orders w on w.id = q.work_order_id
  join public.vehicles v on v.id = w.vehicle_id
  join public.organizations o on o.id = q.organization_id
  where q.token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

create or replace function public.respond_quote(p_token text, p_accept boolean, p_name text, p_note text default '') returns text
language plpgsql security definer set search_path = public as $$
declare q public.quotes%rowtype;
begin
  select * into q from public.quotes where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then raise exception 'This link is not valid.'; end if;
  if q.status <> 'sent' then raise exception 'This quote has already been answered or replaced.'; end if;
  if q.expires_at < now() then raise exception 'This quote has expired.'; end if;
  if p_accept is null or nullif(btrim(p_name), '') is null then raise exception 'Enter your name.'; end if;

  update public.quotes set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now(),
    client_name = left(btrim(p_name), 120), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '')
  where id = q.id;
  if p_accept then
    update public.work_orders set client_confirmed_at = now() where id = q.work_order_id;
    begin -- the job goes straight to the technician
      update public.work_orders set status = 'approved' where id = q.work_order_id and status = 'open';
    exception when raise_exception then null; -- e.g. technician deactivated: the admin approves it by hand
    end;
  end if;
  return case when p_accept then 'accepted' else 'declined' end;
end $$;

revoke all on function public.create_quote_link(uuid) from public, anon;
grant execute on function public.create_quote_link(uuid) to authenticated;
revoke all on function public.get_quote(text) from public;
revoke all on function public.respond_quote(text, boolean, text, text) from public;
grant execute on function public.get_quote(text) to anon, authenticated;
grant execute on function public.respond_quote(text, boolean, text, text) to anon, authenticated;

-- 5. Repair form: photos and a new DTC report --------------------------------
update storage.buckets set allowed_mime_types =
  array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif']
where id = 'inspection-reports';

-- Path: organization_id/vehicle_id/work_order_id/file
drop policy if exists work_order_files_technician_insert on storage.objects;
create policy work_order_files_technician_insert on storage.objects for insert to authenticated
with check (bucket_id = 'inspection-reports' and exists (
  select 1 from public.work_orders w
  where w.organization_id = public.current_org_id() and w.assigned_to = auth.uid()
    and w.status in ('approved','in_progress','waiting_parts') and w.technician_submitted_at is null
    and storage.objects.name like w.organization_id::text || '/' || w.vehicle_id::text || '/' || w.id::text || '/%'));

create or replace function public.guard_repair_form() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.current_role() = 'technician' and (new.evaluation, new.source_inspection_id)
     is distinct from (old.evaluation, old.source_inspection_id) then
    raise exception 'Technicians cannot change assignment, instructions, schedule or costs.';
  end if;
  if new.source_inspection_id is not null and new.technician_submitted_at is not null and old.technician_submitted_at is null then
    if new.odometer_out is null then raise exception 'Enter the mileage before submitting the work.'; end if;
    if not exists (select 1 from public.attachments where work_order_id = new.id and mime_type like 'image/%') then
      raise exception 'Add at least one photo before submitting the work.';
    end if;
    if not exists (select 1 from public.attachments where work_order_id = new.id and mime_type = 'application/pdf') then
      raise exception 'Upload the new DTC report before submitting the work.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_repair_form on public.work_orders;
create trigger guard_repair_form before update on public.work_orders
  for each row execute function public.guard_repair_form();

-- 6. The car card follows the work automatically -----------------------------
create or replace function public.refresh_vehicle_status(p_vehicle uuid) returns void
language sql security definer set search_path = public as $$
  update public.vehicles v set status = s.status, updated_at = now()
  from (select case
      when exists (select 1 from public.work_orders where vehicle_id = p_vehicle and status in ('approved','in_progress','waiting_parts')) then 'maintenance'
      when exists (select 1 from public.work_orders where vehicle_id = p_vehicle and status = 'open')
        or exists (select 1 from public.inspections where vehicle_id = p_vehicle and status = 'draft')
        or exists (select 1 from public.diagnostic_records where vehicle_id = p_vehicle and status = 'recurring') then 'attention'
      else 'active' end::public.vehicle_status as status) s
  where v.id = p_vehicle and v.status not in ('inactive','sold') and v.status is distinct from s.status
$$;
revoke all on function public.refresh_vehicle_status(uuid) from public, anon, authenticated;

create or replace function public.sync_vehicle_card() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'inspections' then
    if tg_op = 'UPDATE' and new.status = 'closed' and old.status <> 'closed' and new.vin_read is not null then
      begin
        update public.vehicles set vin = new.vin_read where id = new.vehicle_id and nullif(btrim(vin), '') is null;
      exception when unique_violation then null; -- another car already has this VIN
      end;
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'completed' and old.status <> 'completed' then
    update public.diagnostic_records d
       set status = case when upper(d.fault_code) = any (new.remaining_codes) then 'recurring' else 'resolved' end
     where d.organization_id = new.organization_id
       and (d.work_order_id = new.id or (new.source_inspection_id is not null and d.inspection_id = new.source_inspection_id));
    insert into public.diagnostic_records(organization_id, vehicle_id, work_order_id, fault_code, severity, status)
    select new.organization_id, new.vehicle_id, new.id, c, 'warning', 'recurring' from unnest(new.remaining_codes) c
    where not exists (select 1 from public.diagnostic_records d where d.vehicle_id = new.vehicle_id
      and upper(d.fault_code) = c and d.status <> 'resolved');
    update public.inspection_results set repair_status = 'repaired', repaired_at = now()
     where work_order_id = new.id and result = 'defect';
  end if;
  perform public.refresh_vehicle_status(new.vehicle_id);
  return null;
end $$;
drop trigger if exists zz_sync_vehicle_card on public.inspections;
create trigger zz_sync_vehicle_card after insert or update of status on public.inspections
  for each row execute function public.sync_vehicle_card();
drop trigger if exists zz_sync_vehicle_card on public.work_orders;
create trigger zz_sync_vehicle_card after insert or update of status on public.work_orders
  for each row execute function public.sync_vehicle_card();

-- 7. Starter guide. General advice only: the admin must review and extend it. -
insert into public.repair_guides(organization_id, match_type, match_value, steps_sq, steps_en, parts_sq, parts_en)
select o.id, g.* from public.organizations o cross join (values
 ('defect','Ferodot dhe disqet para','Matni trashësinë e ferodove dhe disqeve. Zëvendësoni në çift nëse janë nën minimumin e prodhuesit. Testoni frenimin.','Measure pad and disc thickness. Replace in pairs if below the manufacturer minimum. Test the brakes.',E'Ferodo para (set)\nDisqe para (çift)',E'Front brake pads (set)\nFront brake discs (pair)'),
 ('defect','Ferodot dhe disqet ose tamburët pas','Matni trashësinë dhe kontrolloni cilindrat. Zëvendësoni në çift dhe rregulloni frenin e dorës.','Measure thickness and check the cylinders. Replace in pairs and adjust the handbrake.','Ferodo pas (set)','Rear brake pads (set)'),
 ('defect','Vaji i frenave dhe tubat','Gjeni rrjedhjen, zëvendësoni tubin e dëmtuar, ndërroni vajin dhe nxirrni ajrin nga sistemi.','Find the leak, replace the damaged line, change the fluid and bleed the system.','Vaj frenash','Brake fluid'),
 ('defect','Freni i dorës','Kontrolloni kavon dhe rregullimin. Testoni mbajtjen në pjerrësi.','Check the cable and adjustment. Test holding on a slope.','Kavo e frenit të dorës','Handbrake cable'),
 ('defect','Gjendja dhe thellësia e gomave','Matni thellësinë. Zëvendësoni gomat e konsumuara në çift, balanconi dhe kontrolloni gjeometrinë.','Measure tread depth. Replace worn tyres in pairs, balance them and check wheel alignment.','Goma (çift)','Tyres (pair)'),
 ('defect','Presioni, përfshirë gomën rezervë','Vendosni presionin sipas prodhuesit dhe kontrolloni për shpime.','Set pressure to the manufacturer value and check for punctures.','',''),
 ('defect','Lojëra në timon dhe testina','Kontrolloni testinat, krahët dhe kremalierën. Zëvendësoni pjesët me lojë dhe bëni gjeometrinë.','Check ball joints, arms and steering rack. Replace parts with play and align the wheels.','Testinë timoni','Tie rod end'),
 ('defect','Amortizatorët dhe sustat','Kontrolloni për rrjedhje vaji dhe susta të thyera. Zëvendësoni në çift.','Check for oil leaks and broken springs. Replace in pairs.','Amortizatorë (çift)','Shock absorbers (pair)'),
 ('defect','Niveli i vajit dhe rrjedhje','Gjeni burimin e rrjedhjes, zëvendësoni guarnicionin dhe plotësoni nivelin.','Find the source of the leak, replace the gasket and top up the oil.',E'Vaj motori\nFiltër vaji',E'Engine oil\nOil filter'),
 ('defect','Antifrizi dhe sistemi i ftohjes','Lëreni motorin të ftohet. Testoni sistemin me presion, riparoni rrjedhjen dhe nxirrni ajrin.','Let the engine cool. Pressure-test the system, repair the leak and bleed the air.','Antifriz','Coolant'),
 ('defect','Rripat dhe tubat','Kontrolloni çarjet dhe tensionin. Zëvendësoni rripin dhe kontrolloni tensionuesin.','Check for cracks and tension. Replace the belt and check the tensioner.','Rrip aksesorësh','Accessory belt'),
 ('defect','Marmita dhe shkarkimi','Kontrolloni për rrjedhje gazi dhe mbajtëse të thyera. Riparoni ose zëvendësoni pjesën.','Check for gas leaks and broken mounts. Repair or replace the section.','Guarnicion shkarkimi','Exhaust gasket'),
 ('defect','Dritat dhe sinjalet','Kontrolloni llambën, siguresën dhe lidhjen. Zëvendësoni dhe testoni.','Check the bulb, fuse and connection. Replace and test.','Llambë','Bulb'),
 ('defect','Bateria dhe karikimi','Testoni baterinë dhe tensionin e karikimit. Zëvendësoni baterinë ose riparoni alternatorin.','Test the battery and charging voltage. Replace the battery or repair the alternator.','Bateri','Battery'),
 ('defect','Llambat paralajmëruese në panel','Lexoni kodet DTC dhe ndiqni udhëzuesin e kodit përkatës.','Read the DTC codes and follow the guide for each code.','',''),
 ('defect','Xhamat, pasqyrat dhe fshirëset','Zëvendësoni pjesët e dëmtuara dhe testoni fshirëset dhe spërkatësin.','Replace damaged parts and test the wipers and washers.','Fshirëse (çift)','Wiper blades (pair)'),
 ('defect','Dyert, rripat e sigurimit dhe ndenjëset','Kontrolloni bllokimin e dyerve dhe rripat. Një rrip i dëmtuar duhet zëvendësuar.','Check door locks and seat belts. A damaged seat belt must be replaced.','',''),
 ('defect','Trekëndëshi, fikësja dhe kutia e ndihmës së parë','Plotësoni pajisjet që mungojnë ose kanë skaduar.','Replace missing or expired equipment.','Pajisje sigurie','Safety equipment'),
 ('dtc','P0087','Matni presionin e karburantit. Kontrolloni filtrin, pompën dhe rrjedhjet.','Measure fuel pressure. Check the filter, pump and leaks.','Filtër karburanti','Fuel filter'),
 ('dtc','P0101','Kontrolloni filtrin e ajrit dhe tubat. Pastroni ose testoni sensorin MAF.','Check the air filter and hoses. Clean or test the MAF sensor.','Filtër ajri','Air filter'),
 ('dtc','P0128','Kontrolloni nivelin e antifrizit dhe termostatin.','Check the coolant level and thermostat.','Termostat','Thermostat'),
 ('dtc','P0171','Kërkoni hyrje ajri, kontrolloni sensorin MAF dhe presionin e karburantit.','Look for air leaks, check the MAF sensor and fuel pressure.','',''),
 ('dtc','P0299','Kontrolloni tubat e turbos, interkulerin dhe valvulën e kontrollit para turbos.','Check the turbo hoses, intercooler and control valve before the turbo itself.','',''),
 ('dtc','P030','Gjeni cilindrin që nuk ndizet. Kontrolloni ndezjen, injektorin dhe kompresionin.','Find the misfiring cylinder. Check ignition, injector and compression.','',''),
 ('dtc','P0401','Pastroni dhe testoni valvulën EGR dhe kanalet.','Clean and test the EGR valve and passages.','Guarnicion EGR','EGR gasket'),
 ('dtc','P0420','Kontrolloni rrjedhjet dhe sensorët e oksigjenit para se të zëvendësoni katalizatorin.','Check for leaks and oxygen sensors before replacing the catalytic converter.','',''),
 ('dtc','P0562','Testoni baterinë, alternatorin dhe lidhjet e masës.','Test the battery, alternator and ground connections.','',''),
 ('dtc','P2002','Kontrolloni ngarkesën e DPF dhe sensorin e presionit. Provoni rigjenerimin.','Check DPF loading and the pressure sensor. Try a regeneration.','',''),
 ('dtc','C0035','Kontrolloni sensorin ABS të rrotës para majtas, unazën dhe kabllon.','Check the front left ABS wheel sensor, ring and wiring.','Sensor ABS','ABS sensor'),
 ('dtc','U0100','Kontrolloni ushqimin e ECU, siguresat dhe rrjetin CAN.','Check ECU power supply, fuses and the CAN network.','','')
) g(match_type, match_value, steps_sq, steps_en, parts_sq, parts_en)
on conflict (organization_id, match_type, match_value) do nothing;
commit;
