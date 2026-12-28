-- KARVAN: a part the technician asks for during a repair is a request too. Run after 028_part_requests.sql. Safe to run more than once.
-- The admin confirms price and availability, the client accepts it as extra work, and only then does the job need it.
begin;

-- 1. approved_at: the job needs this part. Parts of the first quote always have it; the status of the job decides when they are reserved.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_parts' and column_name = 'approved_at') then
    alter table public.job_parts add column approved_at timestamptz;
    update public.job_parts set approved_at = now();
  end if;
end $$;
alter table public.job_parts add column if not exists client_state text check (client_state in ('offered','declined'));

-- The confirmed price until the client accepts. A table of its own, because technicians can read job_parts.
create table if not exists public.job_part_prices (
  job_part_id uuid primary key references public.job_parts(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  price numeric(12,2) not null check (price > 0)
);
create index if not exists job_part_prices_order_idx on public.job_part_prices(work_order_id);
alter table public.job_part_prices enable row level security;
revoke all on public.job_part_prices from anon, authenticated;
grant select on public.job_part_prices to authenticated;
drop policy if exists job_part_prices_admin on public.job_part_prices;
create policy job_part_prices_admin on public.job_part_prices for select to authenticated using (organization_id = public.current_org_id() and public.is_org_admin());

create or replace function public.part_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype;
begin
  select * into w from public.work_orders where id = new.work_order_id;
  new.confirmed_by := null; new.available_on := null; new.client_state := null; new.confirmed_at := now(); new.approved_at := now();
  if new.source_item_id is not null then -- the parts that come with a new job
    if w.status = 'open' and not w.planned_service and (w.source_inspection_id is not null or w.parent_order_id is not null) and w.created_at = now() then new.confirmed_at := null; end if;
  elsif public.current_role()::text = 'technician' then -- asked for during the repair
    new.confirmed_at := null; new.approved_at := null;
  end if;
  return new;
end $$;

-- The first quote waits for its parts. The record of a quote that was already accepted does not.
drop trigger if exists parts_confirmed on public.quotes;
create trigger parts_confirmed before insert on public.quotes for each row when (new.status = 'sent') execute function public.guard_unconfirmed_parts();

-- 2. Price and availability. Price 0, or a job without a quote: the part is added without asking the client.
create or replace function public.confirm_parts(p_order uuid, p_lines jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; x record; j public.job_parts%rowtype; v_client boolean;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() and status in ('open','approved','in_progress','waiting_parts') for update;
  if not found then raise exception 'This order is no longer open. Refresh the list.'; end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Choose at least one part.'; end if;
  v_client := (w.source_inspection_id is not null or w.parent_order_id is not null or w.planned_service) and public.order_accepted(w.id);
  for x in select (l->>'id')::uuid id, (l->>'quantity')::numeric quantity, (l->>'price')::numeric price, nullif(l->>'available_on', '')::date available_on from jsonb_array_elements(p_lines) l loop
    if x.quantity is null or x.quantity <= 0 then raise exception 'Enter a valid quantity.'; end if;
    if x.price is null or x.price < 0 then raise exception 'Enter the price of the part.'; end if;
    update public.job_parts set confirmed_at = now(), confirmed_by = auth.uid(), available_on = x.available_on
     where id = x.id and work_order_id = w.id and confirmed_at is null returning * into j;
    if not found then raise exception 'This request has changed. Refresh the list.'; end if;
    if j.source_item_id is not null then
      update public.work_order_items set quantity = x.quantity, unit_price = x.price where id = j.source_item_id;
    else
      update public.job_parts set quantity = x.quantity, approved_at = case when v_client and x.price > 0 then null else now() end where id = j.id;
      if v_client and x.price > 0 then
        insert into public.job_part_prices(job_part_id, organization_id, work_order_id, price) values (j.id, w.organization_id, w.id, x.price) on conflict (job_part_id) do update set price = excluded.price;
      end if;
    end if;
  end loop;
end $$;

-- 3. Extra work for the client. As in 025; a line can name the requested part it is for.
create or replace function public.send_quote_addition(p_order uuid, p_items jsonb, p_reason text default '', p_by_phone boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare w public.work_orders%rowtype; v_quote uuid; v_items jsonb; v_total numeric; v_id uuid; v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  select * into w from public.work_orders where id = p_order and organization_id = public.current_org_id() for update;
  if not found or w.status in ('draft','completed','cancelled') or not (w.source_inspection_id is not null or w.parent_order_id is not null or w.planned_service) or not public.order_accepted(w.id) then
    raise exception 'An addition is only possible while the client has accepted the quote and the job is open.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) x where nullif(btrim(coalesce(x->>'description', '')), '') is null or coalesce(x->>'type', '') not in ('part','labour','other')
      or coalesce((x->>'quantity')::numeric, 0) <= 0 or coalesce((x->>'unit_price')::numeric, -1) < 0) then raise exception 'Check the quantities and prices.'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) x where nullif(x->>'job_part', '') is not null and not exists (select 1 from public.job_parts j
      where j.id = (x->>'job_part')::uuid and j.work_order_id = w.id and j.confirmed_at is not null and j.approved_at is null)) then raise exception 'This request has changed. Refresh the list.'; end if;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('job_part', nullif(x->>'job_part', ''))) || jsonb_build_object('type', x->>'type', 'sq', left(btrim(x->>'description'), 500), 'en', left(btrim(x->>'description'), 500), 'quantity', (x->>'quantity')::numeric(12,2),
      'unit_price', (x->>'unit_price')::numeric(12,2), 'total', round((x->>'quantity')::numeric(12,2) * (x->>'unit_price')::numeric(12,2), 2)) order by n) into v_items from jsonb_array_elements(p_items) with ordinality t(x, n);
  select sum((x->>'total')::numeric) into v_total from jsonb_array_elements(v_items) x;
  if v_items is null or v_total <= 0 then raise exception 'Enter the prices before sending the quote.'; end if;

  select id into v_quote from public.quotes where work_order_id = w.id and status = 'accepted' order by created_at desc limit 1;
  if v_quote is null then -- accepted by phone or with the plan, without a link: the accepted lines become the quote
    insert into public.quotes(organization_id, work_order_id, token_hash, status, items, total, currency, created_by, created_at, responded_at)
    select w.organization_id, w.id, sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'accepted', coalesce(jsonb_agg(jsonb_build_object('type', i.item_type, 'sq', i.description, 'en', coalesce(nullif(i.description_en, ''), i.description),
      'quantity', i.quantity, 'unit_price', i.unit_price, 'total', i.line_total) order by i.item_type desc, i.created_at, i.description), '[]'), w.labour_cost + w.parts_cost, w.currency, auth.uid(), w.client_confirmed_at, w.client_confirmed_at
    from public.work_order_items i where i.work_order_id = w.id and i.quantity > 0 returning id into v_quote;
  end if;

  update public.quote_additions set items = v_items, total = v_total, reason = nullif(left(btrim(coalesce(p_reason, '')), 1000), ''), token_hash = sha256(convert_to(v_token, 'UTF8')),
    created_at = now(), expires_at = now() + interval '14 days', opened_at = null where work_order_id = w.id and status = 'sent' returning id into v_id;
  if v_id is null then
    insert into public.quote_additions(organization_id, work_order_id, quote_id, number, token_hash, reason, items, total)
    values (w.organization_id, w.id, v_quote, (select coalesce(max(number), 0) + 1 from public.quote_additions where work_order_id = w.id), sha256(convert_to(v_token, 'UTF8')),
      nullif(left(btrim(coalesce(p_reason, '')), 1000), ''), v_items, v_total) returning id into v_id;
  end if;
  if p_by_phone then perform public.accept_addition(v_id, null, null, auth.uid()); return null; end if;
  return v_token;
end $$;

create or replace function public.accept_addition(p_addition uuid, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.quote_additions%rowtype; w public.work_orders%rowtype; x jsonb;
begin
  select * into a from public.quote_additions where id = p_addition;
  select * into w from public.work_orders where id = a.work_order_id for update;
  update public.quote_additions set status = 'accepted', responded_at = now(), recorded_by = p_by,
    client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''), client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = a.id;
  perform set_config('karvan.addition', 'on', true);
  for x in select value from jsonb_array_elements(a.items) loop
    perform set_config('karvan.job_part', coalesce(x->>'job_part', ''), true); -- the part the technician asked for joins this line
    insert into public.work_order_items(organization_id, work_order_id, item_type, description, description_en, quantity, unit_price, addition_id)
    values (a.organization_id, w.id, x->>'type', x->>'sq', nullif(x->>'en', x->>'sq'), (x->>'quantity')::numeric, (x->>'unit_price')::numeric, a.id);
  end loop;
  perform set_config('karvan.job_part', '', true);
  perform set_config('karvan.addition', '', true);
  -- the technician gets the new work on the checklist; a job already handed in goes back
  update public.work_orders set extended_at = now(), technician_submitted_at = null,
    status = case when w.technician_submitted_at is not null then 'in_progress'::public.job_status else status end,
    checklist = checklist || (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', t.item->>'sq', 'done', false) order by n) from jsonb_array_elements(a.items) with ordinality t(item, n))
  where id = w.id;
end $$;

-- Follows the answer of the client on every requested part of the addition.
create or replace function public.addition_parts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    update public.job_parts set client_state = null where work_order_id = new.work_order_id and approved_at is null and id in (select nullif(x->>'job_part', '')::uuid from jsonb_array_elements(old.items) x);
  end if;
  if new.status in ('sent','declined') then
    update public.job_parts set client_state = case new.status when 'sent' then 'offered' else 'declined' end
     where work_order_id = new.work_order_id and approved_at is null and id in (select nullif(x->>'job_part', '')::uuid from jsonb_array_elements(new.items) x);
  end if;
  return null;
end $$;
drop trigger if exists addition_parts on public.quote_additions;
create trigger addition_parts after insert or update of status, items on public.quote_additions for each row execute function public.addition_parts();

-- 4. As in 018. An accepted request keeps its row, and only approved parts are reserved, ordered and used.
create or replace function public.sync_job_parts() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_part uuid := nullif(current_setting('karvan.job_part', true), '')::uuid; -- set only while an accepted addition is added
begin
  if tg_op = 'DELETE' then
    delete from public.job_parts where source_item_id = old.id and used_at is null;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if v_part is not null and new.addition_id is not null then
      update public.job_parts set source_item_id = new.id, approved_at = now(), client_state = null, description = left(new.description, 500), quantity = new.quantity
       where id = v_part and work_order_id = new.work_order_id and approved_at is null;
      if found then return new; end if;
    end if;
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

create or replace function public.job_parts_status(p_order uuid default null)
returns table (id uuid, work_order_id uuid, order_number text, plate text, vehicle text, part_id uuid, part_name text, location text,
  description text, description_en text, quantity numeric, state text, expected_at date, counted boolean, paused boolean)
language sql stable security definer set search_path = public as $$
  with incoming as (
    select l.part_id, sum(l.quantity - l.received) as quantity, min(o.expected_at) as expected_at
    from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id
    where o.organization_id = public.current_org_id() and o.status = 'ordered' and l.received < l.quantity group by l.part_id
  ), needs as (
    select j.*, w.order_number, w.assigned_to, public.job_needs_parts(w) and j.approved_at is not null as counted, w.parts_waiting_since is not null as paused,
           v.registration, concat_ws(' ', v.make, v.model) as car, w.created_at as job_at, w.status as job_status
    from public.job_parts j join public.work_orders w on w.id = j.work_order_id join public.vehicles v on v.id = w.vehicle_id
    where j.organization_id = public.current_org_id() and (w.status not in ('completed','cancelled') or w.id = p_order)
  ), ranked as (
    -- older jobs get the stock first
    select n.*, sum(case when n.counted and n.used_at is null then n.quantity else 0 end) over (partition by n.part_id order by n.counted desc, n.job_at, n.created_at, n.id) as upto
    from needs n
  )
  select r.id, r.work_order_id, r.order_number, r.registration, r.car, r.part_id, p.name, p.location, r.description, r.description_en, r.quantity,
    case when r.used_at is not null then 'used'
         when r.approved_at is null then case when r.client_state = 'declined' then 'declined' when r.confirmed_at is null then 'asked' else 'client' end
         when r.part_id is null then 'unlinked'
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
    where j.part_id = p.id and j.used_at is null and j.approved_at is not null and public.job_needs_parts(w)) r
  cross join lateral (select coalesce(sum(l.quantity - l.received), 0) n from public.part_order_lines l join public.part_orders o on o.id = l.part_order_id
    where l.part_id = p.id and o.status = 'ordered') i
  where p.organization_id = public.current_org_id() and p.active and public.is_org_admin()
  order by p.name
$$;

create or replace function public.use_job_parts() returns trigger
language plpgsql security definer set search_path = public as $$
declare j record;
begin
  for j in select x.id, x.part_id, x.quantity, p.purchase_price from public.job_parts x join public.parts p on p.id = x.part_id
           where x.work_order_id = new.id and x.used_at is null and x.approved_at is not null order by x.part_id loop
    perform public.stock_move(j.part_id, 'use', -j.quantity, j.purchase_price, new.id, null, null);
    update public.job_parts set used_at = now() where id = j.id;
  end loop;
  return null;
end $$;

-- A job is not closed while a requested part is undecided. A part the client declined does not hold it.
create or replace function public.settle_part_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.job_parts where work_order_id = new.id and approved_at is null and client_state is distinct from 'declined') then
    raise exception 'The technician asked for a part that is not decided yet. Confirm it or remove it first.';
  end if;
  return new;
end $$;
drop trigger if exists settle_part_requests on public.work_orders;
create trigger settle_part_requests before update of status on public.work_orders for each row
  when (new.status = 'completed' and old.status is distinct from 'completed') execute function public.settle_part_requests();

revoke all on function public.addition_parts(), public.settle_part_requests() from public, anon, authenticated;
commit;
