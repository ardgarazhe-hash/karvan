-- KARVAN: quotes and client history. Run after 022_staff_accounts.sql. Safe to run again.
-- Everything sent to a client remembers that client, also after the vehicle is sold to someone else.
begin;

alter table public.quotes add column if not exists customer_id uuid, add column if not exists opened_at timestamptz;
alter table public.service_approvals add column if not exists customer_id uuid, add column if not exists opened_at timestamptz;
alter table public.driver_reports add column if not exists customer_id uuid;

-- Calls, messages and visits written down by the admin.
create table if not exists public.customer_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  kind text not null check (kind in ('call','message','visit','note')),
  note text not null check (btrim(note) <> '' and length(note) <= 2000),
  happened_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete cascade
);
create index if not exists customer_contacts_idx on public.customer_contacts(customer_id, happened_at desc);
alter table public.customer_contacts enable row level security;
revoke all on public.customer_contacts from anon, authenticated;
grant select, insert, delete on public.customer_contacts to authenticated;
drop policy if exists customer_contacts_admin on public.customer_contacts;
create policy customer_contacts_admin on public.customer_contacts for all to authenticated
  using (organization_id = public.current_org_id() and public.is_org_admin())
  with check (organization_id = public.current_org_id() and public.is_org_admin() and created_by = auth.uid());

do $$ declare t text; begin
  foreach t in array array['quotes','service_approvals','driver_reports'] loop
    if not exists (select 1 from pg_constraint where conrelid = ('public.' || t)::regclass and conname = t || '_customer') then
      execute format('alter table public.%I add constraint %I foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete set null (customer_id)', t, t || '_customer');
    end if;
    execute format('create index if not exists %I on public.%I(customer_id)', t || '_customer_idx', t);
  end loop;
end $$;
create index if not exists work_orders_customer_idx on public.work_orders(customer_id);

-- The client at that moment.
create or replace function public.stamp_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.customer_id is not null then return new; end if;
  if tg_table_name = 'quotes' then
    select coalesce(w.customer_id, v.customer_id) into new.customer_id from public.work_orders w join public.vehicles v on v.id = w.vehicle_id where w.id = new.work_order_id;
  else
    select customer_id into new.customer_id from public.vehicles where id = new.vehicle_id;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['quotes','service_approvals','driver_reports','work_orders'] loop
    execute format('drop trigger if exists stamp_customer on public.%I', t);
    execute format('create trigger stamp_customer before insert on public.%I for each row execute function public.stamp_customer()', t);
  end loop;
end $$;

-- A vehicle that had no client yet: its history goes to the first one.
create or replace function public.first_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.work_orders set customer_id = new.customer_id where vehicle_id = new.id and customer_id is null;
  update public.quotes q set customer_id = new.customer_id from public.work_orders w where w.id = q.work_order_id and w.vehicle_id = new.id and q.customer_id is null;
  update public.service_approvals set customer_id = new.customer_id where vehicle_id = new.id and customer_id is null;
  update public.driver_reports set customer_id = new.customer_id where vehicle_id = new.id and customer_id is null;
  return null;
end $$;
drop trigger if exists first_customer on public.vehicles;
create trigger first_customer after update of customer_id on public.vehicles
  for each row when (old.customer_id is null and new.customer_id is not null) execute function public.first_customer();

-- Earlier records: the client of the order, or otherwise today's client of the vehicle. The other rules are paused, because nothing else changes.
do $$ declare t text; begin
  foreach t in array array['work_orders','quotes','service_approvals','driver_reports'] loop execute format('alter table public.%I disable trigger user', t); end loop;
  update public.work_orders w set customer_id = v.customer_id from public.vehicles v where v.id = w.vehicle_id and w.customer_id is null and v.customer_id is not null;
  update public.quotes q set customer_id = w.customer_id from public.work_orders w where w.id = q.work_order_id and q.customer_id is null and w.customer_id is not null;
  update public.service_approvals a set customer_id = v.customer_id from public.vehicles v where v.id = a.vehicle_id and a.customer_id is null and v.customer_id is not null;
  update public.driver_reports r set customer_id = v.customer_id from public.vehicles v where v.id = r.vehicle_id and r.customer_id is null and v.customer_id is not null;
  foreach t in array array['work_orders','quotes','service_approvals','driver_reports'] loop execute format('alter table public.%I enable trigger user', t); end loop;
end $$;

-- The first time the client opens the link. Staff who look at it are not counted.
create or replace function public.link_opened(p_kind text, p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then return; end if;
  if p_kind = 'quote' then
    update public.quotes set opened_at = now() where token_hash = sha256(convert_to(p_token, 'UTF8')) and opened_at is null and status = 'sent' and expires_at > now();
  elsif p_kind = 'plan' then
    update public.service_approvals a set opened_at = now() from public.service_links l
     where l.token_hash = sha256(convert_to(p_token, 'UTF8')) and l.expires_at > now() and a.vehicle_id = l.vehicle_id and a.opened_at is null and a.status = 'sent';
  end if;
end $$;
revoke all on function public.link_opened(text, text), public.stamp_customer(), public.first_customer() from public, anon, authenticated;
grant execute on function public.link_opened(text, text) to anon, authenticated;
commit;
