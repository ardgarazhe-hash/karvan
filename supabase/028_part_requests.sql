-- KARVAN: parts asked for by an inspection arrive as a request. Run after 027_visit_technician.sql. Safe to run more than once.
-- The admin confirms price and availability first; only then can the repair quote be sent.
begin;

alter table public.job_parts
  add column if not exists confirmed_at timestamptz, -- empty: a request that waits for the admin
  add column if not exists confirmed_by uuid references public.profiles(id) on delete set null,
  add column if not exists available_on date;        -- when a part that is not in stock can be here
create index if not exists job_parts_requests_idx on public.job_parts(organization_id, created_at) where confirmed_at is null;

-- Parts that already are in a quote, or need none, are not requests.
update public.job_parts j set confirmed_at = now() from public.work_orders w
 where w.id = j.work_order_id and j.confirmed_at is null
   and (j.source_item_id is null or w.status <> 'open' or w.planned_service or (w.source_inspection_id is null and w.parent_order_id is null)
     or w.client_confirmed_at is not null or exists (select 1 from public.quotes q where q.work_order_id = w.id and q.status in ('sent','accepted')));

-- The parts that come with a new job, from the technician or the repair guide, are requests.
-- A part the admin adds later is the admin's own decision and needs no confirmation.
create or replace function public.part_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.confirmed_by := null; new.available_on := null;
  new.confirmed_at := case when new.source_item_id is not null and exists (select 1 from public.work_orders w where w.id = new.work_order_id and w.status = 'open'
    and not w.planned_service and (w.source_inspection_id is not null or w.parent_order_id is not null) and w.created_at = now()) then null else now() end;
  return new;
end $$;
drop trigger if exists part_request on public.job_parts;
create trigger part_request before insert on public.job_parts for each row execute function public.part_request();

create or replace function public.guard_unconfirmed_parts() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_order uuid := case when tg_table_name = 'quotes' then (to_jsonb(new)->>'work_order_id')::uuid else (to_jsonb(new)->>'id')::uuid end;
begin
  if tg_table_name = 'work_orders' and exists (select 1 from public.quotes where work_order_id = v_order and status in ('sent','accepted')) then return new; end if;
  if exists (select 1 from public.job_parts where work_order_id = v_order and confirmed_at is null) then
    raise exception 'Confirm the requested parts first.';
  end if;
  return new;
end $$;
drop trigger if exists parts_confirmed on public.quotes;
create trigger parts_confirmed before insert on public.quotes for each row execute function public.guard_unconfirmed_parts();
drop trigger if exists parts_confirmed on public.work_orders; -- accepted by phone, without a quote link
create trigger parts_confirmed before update of client_confirmed_at on public.work_orders for each row
  when (new.client_confirmed_at is not null and old.client_confirmed_at is null) execute function public.guard_unconfirmed_parts();

-- Price and availability of requested parts. The price goes into the quote. Parts that are left out keep waiting.
create or replace function public.confirm_parts(p_order uuid, p_lines jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); x record; v_item uuid;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  perform 1 from public.work_orders where id = p_order and organization_id = v_org and status = 'open' for update;
  if not found then raise exception 'This order is no longer open. Refresh the list.'; end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Choose at least one part.'; end if;
  for x in select (l->>'id')::uuid id, (l->>'quantity')::numeric quantity, (l->>'price')::numeric price, nullif(l->>'available_on', '')::date available_on from jsonb_array_elements(p_lines) l loop
    if x.quantity is null or x.quantity <= 0 then raise exception 'Enter a valid quantity.'; end if;
    if x.price is null or x.price < 0 then raise exception 'Enter the price of the part.'; end if;
    update public.job_parts set confirmed_at = now(), confirmed_by = auth.uid(), available_on = x.available_on
     where id = x.id and work_order_id = p_order and confirmed_at is null returning source_item_id into v_item;
    if not found then raise exception 'This request has changed. Refresh the list.'; end if;
    update public.work_order_items set quantity = x.quantity, unit_price = x.price where id = v_item;
  end loop;
end $$;
revoke all on function public.part_request(), public.guard_unconfirmed_parts(), public.confirm_parts(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_parts(uuid, jsonb) to authenticated;
commit;
