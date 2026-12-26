-- KARVAN: parts needed by jobs, supplier orders, deliveries and stock. Run after 017_checklists.sql.
begin;

-- 1. Parts and their numbers ------------------------------------------------------
alter table public.parts
  add column if not exists location text,
  add column if not exists min_quantity numeric(12,2) not null default 0 check (min_quantity >= 0),
  add column if not exists notes text,
  add column if not exists active boolean not null default true;

-- "1K0 615 301 AA" and "1k0615301aa" are the same number. A 13-digit code that starts with 0 is a 12-digit UPC.
create or replace function public.part_key(p text) returns text language sql immutable as $$
  select regexp_replace(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '^0([0-9]{12})$', '\1')
$$;

create table if not exists public.part_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete cascade,
  code text not null,
  code_key text generated always as (public.part_key(code)) stored check (code_key <> ''),
  unique (organization_id, code_key)
);
create index if not exists part_codes_part_idx on public.part_codes(part_id);

create table if not exists public.part_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  supplier text not null, reference text, expected_at date,
  status text not null default 'ordered' check (status in ('ordered','received','cancelled')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), closed_at timestamptz
);
create index if not exists part_orders_org_idx on public.part_orders(organization_id, status, created_at desc);

create table if not exists public.part_order_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  part_order_id uuid not null references public.part_orders(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete restrict,
  quantity numeric(12,2) not null check (quantity > 0),
  received numeric(12,2) not null default 0 check (received >= 0 and received <= quantity),
  unit_cost numeric(12,2) check (unit_cost >= 0),
  unique (part_order_id, part_id)
);
create index if not exists part_order_lines_part_idx on public.part_order_lines(part_id);

-- Every change of stock is a row here; parts.quantity is their total.
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete restrict,
  kind text not null check (kind in ('receive','use','count')),
  quantity numeric(12,2) not null, unit_cost numeric(12,2),
  work_order_id uuid references public.work_orders(id) on delete set null,
  part_order_id uuid references public.part_orders(id) on delete set null,
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists stock_movements_idx on public.stock_movements(organization_id, created_at desc);
create index if not exists stock_movements_part_idx on public.stock_movements(part_id, created_at desc);

-- What a job needs. Separate from the quote, so stock work never changes what the client accepted.
create table if not exists public.job_parts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  source_item_id uuid unique references public.work_order_items(id) on delete set null,
  part_id uuid references public.parts(id) on delete set null,
  description text not null check (btrim(description) <> '' and length(description) <= 500), description_en text,
  quantity numeric(12,2) not null default 1 check (quantity > 0),
  used_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists job_parts_order_idx on public.job_parts(work_order_id);
create index if not exists job_parts_part_idx on public.job_parts(part_id) where used_at is null;

-- 2. Access: stock changes only through the functions below ------------------------
do $$ declare t text; begin
  foreach t in array array['part_codes','part_orders','part_order_lines','stock_movements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (organization_id = public.current_org_id() and public.is_org_admin())', t || '_admin_select', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
revoke all on public.parts from anon, authenticated;
grant select on public.parts to authenticated;

alter table public.job_parts enable row level security;
revoke all on public.job_parts from anon, authenticated;
grant select, insert, delete on public.job_parts to authenticated;
grant update (part_id, quantity) on public.job_parts to authenticated;
drop policy if exists job_parts_admin on public.job_parts;
create policy job_parts_admin on public.job_parts for all to authenticated
  using (organization_id = public.current_org_id() and public.is_org_admin())
  with check (organization_id = public.current_org_id() and public.is_org_admin());
drop policy if exists job_parts_technician_select on public.job_parts;
create policy job_parts_technician_select on public.job_parts for select to authenticated
  using (organization_id = public.current_org_id() and public.technician_can_access_order(work_order_id));
drop policy if exists job_parts_technician_insert on public.job_parts;
create policy job_parts_technician_insert on public.job_parts for insert to authenticated
  with check (organization_id = public.current_org_id() and public.current_role() = 'technician'
    and exists (select 1 from public.work_orders w where w.id = work_order_id and w.assigned_to = auth.uid()
      and w.status in ('approved','in_progress','waiting_parts') and w.technician_submitted_at is null));

-- 3. Parts of a job -----------------------------------------------------------------
create or replace function public.find_part(p_org uuid, p_text text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from (
    select c.part_id as id, 1 as n from public.part_codes c join public.parts p on p.id = c.part_id
     where c.organization_id = p_org and p.active and c.code_key in (public.part_key(p_text), public.part_key(split_part(p_text, ' - ', 1)))
    union all
    select p.id, 2 from public.parts p where p.organization_id = p_org and p.active and lower(btrim(p.name)) = lower(btrim(p_text))
  ) x order by n limit 1
$$;

create or replace function public.guard_job_part() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  if tg_op = 'DELETE' then
    if old.used_at is not null and exists (select 1 from public.work_orders where id = old.work_order_id) then
      raise exception 'This part has already been taken from stock.';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.used_at is not null and (new.part_id, new.quantity) is distinct from (old.part_id, old.quantity) and new.part_id is not null then
    raise exception 'This part has already been taken from stock.';
  end if;
  select status::text into v_status from public.work_orders where id = new.work_order_id and organization_id = new.organization_id;
  if tg_op = 'INSERT' then
    if v_status is null or v_status in ('completed','cancelled') then raise exception 'This job is closed.'; end if;
    if public.current_role() = 'technician' and pg_trigger_depth() = 1 then
      new.part_id := null; new.source_item_id := null; new.used_at := null;
    end if;
    new.created_by := auth.uid();
    if new.part_id is null then new.part_id := public.find_part(new.organization_id, new.description); end if;
  end if;
  if new.part_id is not null and not exists (select 1 from public.parts where id = new.part_id and organization_id = new.organization_id) then
    raise exception 'Part not found.';
  end if;
  return new;
end $$;
drop trigger if exists guard_job_part on public.job_parts;
create trigger guard_job_part before insert or update or delete on public.job_parts
  for each row execute function public.guard_job_part();

-- Part lines of a quote become needed parts. A need removed by the admin does not come back.
create or replace function public.sync_job_parts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from public.job_parts where source_item_id = old.id and used_at is null;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.item_type = 'part' and new.quantity > 0 and btrim(new.description) <> '' then
      insert into public.job_parts(organization_id, work_order_id, source_item_id, part_id, description, description_en, quantity)
      values (new.organization_id, new.work_order_id, new.id, new.part_id, left(new.description, 500), new.description_en, new.quantity);
    end if;
  elsif (new.description, new.description_en, new.quantity) is distinct from (old.description, old.description_en, old.quantity)
        and new.quantity > 0 and btrim(new.description) <> '' then
    update public.job_parts set description = left(new.description, 500), description_en = new.description_en, quantity = new.quantity,
      part_id = coalesce(part_id, public.find_part(organization_id, new.description))
     where source_item_id = new.id and used_at is null;
  end if;
  return new;
end $$;
drop trigger if exists sync_job_parts on public.work_order_items;
create trigger sync_job_parts after insert or update on public.work_order_items for each row execute function public.sync_job_parts();
drop trigger if exists sync_job_parts_delete on public.work_order_items;
create trigger sync_job_parts_delete before delete on public.work_order_items for each row execute function public.sync_job_parts();

-- Jobs that are already open.
insert into public.job_parts(organization_id, work_order_id, source_item_id, description, description_en, quantity)
select i.organization_id, i.work_order_id, i.id, left(i.description, 500), i.description_en, i.quantity
from public.work_order_items i join public.work_orders w on w.id = i.work_order_id
where i.item_type = 'part' and i.quantity > 0 and btrim(i.description) <> '' and w.status not in ('completed','cancelled')
  and not exists (select 1 from public.job_parts j where j.work_order_id = w.id);

-- 4. Overviews ------------------------------------------------------------------------
-- A part is reserved once the client has accepted, or when the job is already paused for parts.
create or replace function public.job_needs_parts(w public.work_orders) returns boolean language sql stable as $$
  select w.status in ('approved','in_progress','waiting_parts') or (w.status = 'open' and w.parts_waiting_since is not null)
$$;

-- For the admin, and for a technician only the technician's own jobs. No prices.
create or replace function public.job_parts_status(p_order uuid default null)
returns table (id uuid, work_order_id uuid, order_number text, plate text, vehicle text, part_id uuid, part_name text, location text,
  description text, description_en text, quantity numeric, state text, expected_at date, counted boolean, paused boolean)
language sql stable security definer set search_path = public as $$
  with incoming as (
    select l.part_id, sum(l.quantity - l.received) as quantity, min(o.expected_at) as expected_at
    from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id
    where o.organization_id = public.current_org_id() and o.status = 'ordered' and l.received < l.quantity group by l.part_id
  ), needs as (
    select j.*, w.order_number, w.assigned_to, public.job_needs_parts(w) as counted, w.parts_waiting_since is not null as paused,
           v.registration, concat_ws(' ', v.make, v.model) as car, w.created_at as job_at, w.status as job_status
    from public.job_parts j join public.work_orders w on w.id = j.work_order_id join public.vehicles v on v.id = w.vehicle_id
    where j.organization_id = public.current_org_id() and (w.status not in ('completed','cancelled') or w.id = p_order)
  ), ranked as (
    -- older jobs get the stock first
    select n.*, sum(case when n.counted and n.used_at is null then n.quantity else 0 end) over (partition by n.part_id order by n.counted desc, n.job_at, n.created_at, n.id) as upto
    from needs n
  )
  select r.id, r.work_order_id, r.order_number, r.registration, r.car, r.part_id, p.name, p.location, r.description, r.description_en, r.quantity,
    case when r.used_at is not null then 'used' when r.part_id is null then 'unlinked'
         when r.upto + case when r.counted then 0 else r.quantity end <= p.quantity then 'in_stock'
         when r.upto + case when r.counted then 0 else r.quantity end <= p.quantity + coalesce(i.quantity, 0) then 'incoming' else 'to_order' end,
    i.expected_at, r.counted, r.paused
  from ranked r left join public.parts p on p.id = r.part_id left join incoming i on i.part_id = r.part_id
  where (p_order is null or r.work_order_id = p_order)
    and (public.is_org_admin() or (public.current_role() = 'technician' and r.assigned_to = auth.uid()))
  order by r.job_at, r.created_at, r.id
$$;

create or replace function public.parts_overview()
returns table (id uuid, name text, brand text, supplier text, unit text, location text, notes text, quantity numeric, min_quantity numeric,
  purchase_price numeric, sale_price numeric, codes text[], reserved numeric, incoming numeric, short numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.brand, p.supplier, p.unit, p.location, p.notes, p.quantity, p.min_quantity, p.purchase_price, p.sale_price,
    array(select c.code from public.part_codes c where c.part_id = p.id order by c.code), r.n, i.n,
    greatest(0, p.min_quantity + r.n - p.quantity - i.n)
  from public.parts p
  cross join lateral (select coalesce(sum(j.quantity), 0) n from public.job_parts j join public.work_orders w on w.id = j.work_order_id
    where j.part_id = p.id and j.used_at is null and public.job_needs_parts(w)) r
  cross join lateral (select coalesce(sum(l.quantity - l.received), 0) n from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id
    where l.part_id = p.id and o.status = 'ordered') i
  where p.organization_id = public.current_org_id() and p.active and public.is_org_admin()
  order by p.name
$$;

-- 5. Actions of the admin ----------------------------------------------------------------
create or replace function public.stock_move(p_part uuid, p_kind text, p_quantity numeric, p_cost numeric, p_job uuid, p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  update public.parts set quantity = quantity + p_quantity where id = p_part returning organization_id into v_org;
  insert into public.stock_movements(organization_id, part_id, kind, quantity, unit_cost, work_order_id, part_order_id, note, created_by)
  values (v_org, p_part, p_kind, p_quantity, p_cost, p_job, p_order, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
end $$;

create or replace function public.save_part(p_id uuid, p_data jsonb, p_codes text[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); v_id uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if nullif(btrim(p_data->>'name'), '') is null then raise exception 'Enter the name of the part.'; end if;
  if p_id is null then
    insert into public.parts(organization_id, name) values (v_org, btrim(p_data->>'name')) returning id into v_id;
  else
    select id into v_id from public.parts where id = p_id and organization_id = v_org for update;
    if not found then raise exception 'Part not found.'; end if;
  end if;
  update public.parts set name = left(btrim(p_data->>'name'), 200), brand = nullif(btrim(p_data->>'brand'), ''), supplier = nullif(btrim(p_data->>'supplier'), ''),
    location = nullif(btrim(p_data->>'location'), ''), notes = nullif(btrim(p_data->>'notes'), ''),
    min_quantity = coalesce(nullif(p_data->>'min_quantity', '')::numeric, 0), purchase_price = coalesce(nullif(p_data->>'purchase_price', '')::numeric, 0),
    sale_price = coalesce(nullif(p_data->>'sale_price', '')::numeric, 0)
  where id = v_id;
  delete from public.part_codes where part_id = v_id;
  begin
    insert into public.part_codes(organization_id, part_id, code)
    select distinct on (public.part_key(c)) v_org, v_id, btrim(c) from unnest(p_codes) c where public.part_key(c) <> '';
  exception when unique_violation then raise exception 'This number already belongs to another part.';
  end;
  -- jobs that were waiting for exactly this number
  update public.job_parts j set part_id = v_id where j.organization_id = v_org and j.part_id is null and j.used_at is null and public.find_part(v_org, j.description) = v_id;
  return v_id;
end $$;

create or replace function public.archive_part(p_part uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if exists (select 1 from public.parts_overview() o where o.id = p_part and (o.quantity <> 0 or o.reserved > 0 or o.incoming > 0)) then
    raise exception 'This part is still in stock, reserved or on order.';
  end if;
  update public.parts set active = false where id = p_part and organization_id = public.current_org_id();
  delete from public.part_codes where part_id = p_part and organization_id = public.current_org_id();
end $$;

create or replace function public.count_stock(p_part uuid, p_counted numeric, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_now numeric;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select quantity into v_now from public.parts where id = p_part and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Part not found.'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'Enter a valid quantity.'; end if;
  if p_counted <> v_now then perform public.stock_move(p_part, 'count', p_counted - v_now, null, null, null, p_note); end if;
end $$;

create or replace function public.place_part_order(p_supplier text, p_reference text, p_expected date, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); v_id uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if nullif(btrim(p_supplier), '') is null then raise exception 'Enter the supplier.'; end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Choose at least one part.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'quantity')::numeric, 0) <= 0) then raise exception 'Enter a valid quantity.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where not exists
      (select 1 from public.parts p where p.id = (l->>'part_id')::uuid and p.organization_id = v_org and p.active)) then raise exception 'Part not found.'; end if;
  insert into public.part_orders(organization_id, supplier, reference, expected_at, created_by)
  values (v_org, left(btrim(p_supplier), 200), nullif(btrim(p_reference), ''), p_expected, auth.uid()) returning id into v_id;
  insert into public.part_order_lines(organization_id, part_order_id, part_id, quantity, unit_cost)
  select v_org, v_id, (l->>'part_id')::uuid, sum((l->>'quantity')::numeric), max(nullif(l->>'unit_cost', '')::numeric)
  from jsonb_array_elements(p_lines) l group by 3;
  update public.parts set supplier = btrim(p_supplier) where organization_id = v_org and supplier is null
    and id in (select (l->>'part_id')::uuid from jsonb_array_elements(p_lines) l);
  return v_id;
end $$;

create or replace function public.change_part_order(p_order uuid, p_reference text, p_expected date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.part_orders set reference = nullif(btrim(p_reference), ''), expected_at = p_expected
   where id = p_order and organization_id = public.current_org_id() and status = 'ordered';
  if not found then raise exception 'This order is already closed.'; end if;
end $$;

create or replace function public.receive_part(p_line uuid, p_quantity numeric, p_cost numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare l public.part_order_lines%rowtype; o public.part_orders%rowtype;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select x.* into o from public.part_orders x join public.part_order_lines y on y.part_order_id = x.id
   where y.id = p_line and x.organization_id = public.current_org_id() for update of x;
  if not found or o.status <> 'ordered' then raise exception 'This order is already closed.'; end if;
  select * into l from public.part_order_lines where id = p_line for update;
  if p_quantity is null or p_quantity <= 0 or p_cost < 0 then raise exception 'Enter a valid quantity.'; end if;
  if p_quantity > l.quantity - l.received then raise exception 'More parts than were ordered.'; end if;
  update public.part_order_lines set received = received + p_quantity, unit_cost = coalesce(p_cost, unit_cost) where id = l.id;
  perform public.stock_move(l.part_id, 'receive', p_quantity, coalesce(p_cost, l.unit_cost), null, o.id, null);
  if coalesce(p_cost, l.unit_cost) is not null then update public.parts set purchase_price = coalesce(p_cost, l.unit_cost) where id = l.part_id; end if;
  if not exists (select 1 from public.part_order_lines where part_order_id = o.id and received < quantity) then
    update public.part_orders set status = 'received', closed_at = now() where id = o.id;
  end if;
end $$;

-- What has arrived stays in stock; the rest is no longer expected.
create or replace function public.cancel_part_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.part_orders o set closed_at = now(),
    status = case when exists (select 1 from public.part_order_lines where part_order_id = o.id and received > 0) then 'received' else 'cancelled' end
   where id = p_order and organization_id = public.current_org_id() and status = 'ordered';
  if not found then raise exception 'This order is already closed.'; end if;
end $$;

-- 6. Closing a job takes its parts from stock. A missing count shows as a negative quantity to correct.
create or replace function public.use_job_parts() returns trigger
language plpgsql security definer set search_path = public as $$
declare j record;
begin
  for j in select x.id, x.part_id, x.quantity, p.purchase_price from public.job_parts x join public.parts p on p.id = x.part_id
           where x.work_order_id = new.id and x.used_at is null order by x.part_id loop
    perform public.stock_move(j.part_id, 'use', -j.quantity, j.purchase_price, new.id, null, null);
    update public.job_parts set used_at = now() where id = j.id;
  end loop;
  return null;
end $$;
drop trigger if exists use_job_parts on public.work_orders;
create trigger use_job_parts after update of status on public.work_orders
  for each row when (new.status = 'completed' and old.status is distinct from 'completed') execute function public.use_job_parts();

do $$ declare f text; begin
  foreach f in array array['find_part(uuid,text)','stock_move(uuid,text,numeric,numeric,uuid,uuid,text)','job_parts_status(uuid)','parts_overview()','save_part(uuid,jsonb,text[])',
    'archive_part(uuid)','count_stock(uuid,numeric,text)','place_part_order(text,text,date,jsonb)','change_part_order(uuid,text,date)','receive_part(uuid,numeric,numeric)','cancel_part_order(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f not like 'find_part%' and f not like 'stock_move%' then execute 'grant execute on function public.' || f || ' to authenticated'; end if;
  end loop;
end $$;

commit;
