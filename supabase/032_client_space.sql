-- KARVAN: the client's own space. Run after 031_payments.sql. Safe to run more than once.
-- A client account is never a row in profiles, so none of the staff rules apply to it and it reads no table.
-- Everything it sees comes from client_space(): its quotes, payments, finished work and next services. Never inspection results, photos or notes.
begin;

create table if not exists public.client_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  active boolean not null default true, created_at timestamptz not null default now(),
  primary key (user_id, customer_id)
);
create index if not exists client_accounts_customer_idx on public.client_accounts(customer_id);
create table if not exists public.client_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  token_hash bytea not null unique, -- the link itself is never stored
  email text not null, created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz, accepted_by uuid references auth.users(id) on delete set null
);
create unique index if not exists client_invites_one_open on public.client_invites(customer_id, email) where accepted_at is null;
-- Only the functions below use these tables.
alter table public.client_accounts enable row level security;
alter table public.client_invites enable row level security;
revoke all on public.client_accounts, public.client_invites from anon, authenticated;

-- 1. Actions of the admin --------------------------------------------------------------------------------------
create or replace function public.invite_client(p_customer uuid, p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_org uuid := public.current_org_id(); v_email text := lower(btrim(p_email));
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if not exists (select 1 from public.customers where id = p_customer and organization_id = v_org) then raise exception 'Choose the customer.'; end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a valid email address.'; end if;
  if exists (select 1 from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = v_email and p.organization_id = v_org) then raise exception 'This email belongs to a staff account.'; end if;
  if exists (select 1 from auth.users u join public.client_accounts a on a.user_id = u.id where lower(u.email) = v_email and a.customer_id = p_customer) then raise exception 'This person already has an account here.'; end if;
  delete from public.client_invites where customer_id = p_customer and email = v_email and accepted_at is null; -- a new link replaces the old one
  insert into public.client_invites(organization_id, customer_id, token_hash, email, created_by) values (v_org, p_customer, sha256(convert_to(v_token, 'UTF8')), v_email, auth.uid());
  return v_token;
end $$;

create or replace function public.cancel_client_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  delete from public.client_invites where id = p_invite and organization_id = public.current_org_id() and accepted_at is null;
end $$;

create or replace function public.set_client_access(p_customer uuid, p_user uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.client_accounts set active = coalesce(p_active, false) where customer_id = p_customer and user_id = p_user and organization_id = public.current_org_id();
  if not found then raise exception 'Person not found.'; end if;
end $$;

create or replace function public.client_access(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.user_id, 'email', u.email, 'active', a.active, 'last_sign_in', u.last_sign_in_at) order by a.created_at, u.email)
      from public.client_accounts a join auth.users u on u.id = a.user_id where a.customer_id = p_customer and a.organization_id = public.current_org_id()), '[]'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'expires_at', i.expires_at) order by i.created_at desc)
      from public.client_invites i where i.customer_id = p_customer and i.organization_id = public.current_org_id() and i.accepted_at is null), '[]'));
end $$;

-- 2. The invitation, on the same page as for staff ---------------------------------------------------------------
create or replace function public.get_invite(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', o.name, 'name', i.name, 'email', i.email, 'role', i.role,
    'status', case when i.accepted_at is not null then 'used' when i.expires_at < now() then 'expired' else 'open' end)
  from (select organization_id, full_name as name, email, role::text as role, accepted_at, expires_at from public.staff_invites where token_hash = sha256(convert_to(p_token, 'UTF8'))
    union all select c.organization_id, k.name, c.email, 'client', c.accepted_at, c.expires_at from public.client_invites c join public.customers k on k.id = c.customer_id where c.token_hash = sha256(convert_to(p_token, 'UTF8'))) i
  join public.organizations o on o.id = i.organization_id
$$;

create or replace function public.accept_client_invite(p_token text, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.client_invites%rowtype;
begin
  select * into i from public.client_invites where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then raise exception 'This link is not valid.'; end if;
  if i.accepted_by = auth.uid() then return; end if; -- pressed twice
  if i.accepted_at is not null then raise exception 'This invitation has already been used.'; end if;
  if i.expires_at < now() then raise exception 'This invitation has expired.'; end if;
  if p_email <> i.email then raise exception 'This invitation is for another email address.'; end if;
  if exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'This email belongs to a staff account.'; end if;
  insert into public.client_accounts(user_id, customer_id, organization_id) values (auth.uid(), i.customer_id, i.organization_id) on conflict do nothing;
  update public.client_invites set accepted_at = now(), accepted_by = auth.uid() where id = i.id;
end $$;

-- As in 022. The only change: a link that is not for staff may be for a client.
create or replace function public.accept_invite(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.staff_invites%rowtype; v_email text;
begin
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is null then raise exception 'The signed-in user could not be identified.'; end if;
  select * into i from public.staff_invites where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then perform public.accept_client_invite(p_token, v_email); return; end if;
  if exists (select 1 from public.client_accounts where user_id = auth.uid()) then raise exception 'This email belongs to a client account.'; end if;
  if i.accepted_by = auth.uid() then return; end if; -- pressed twice
  if i.accepted_at is not null then raise exception 'This invitation has already been used.'; end if;
  if i.expires_at < now() then raise exception 'This invitation has expired.'; end if;
  if v_email <> i.email then raise exception 'This invitation is for another email address.'; end if;
  if exists (select 1 from public.profiles where id = auth.uid() and organization_id is not null) then
    raise exception 'This account already belongs to an organization.';
  end if;
  insert into public.profiles(id, organization_id, full_name, role, active) values (auth.uid(), i.organization_id, i.full_name, i.role, true)
  on conflict (id) do update set organization_id = excluded.organization_id, full_name = excluded.full_name, role = excluded.role, active = true;
  update public.staff_invites set accepted_at = now(), accepted_by = auth.uid() where id = i.id;
end $$;

-- 3. What the client sees --------------------------------------------------------------------------------------------
create or replace function public.is_client() returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from public.client_accounts where user_id = auth.uid() and active) $$;

-- A repair with its extra work. What the inspection found stays out.
create or replace function public.client_job(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.quote_json(public.current_quote(w.id)) - 'findings' - 'progress' - 'previous' || jsonb_build_object('cancelled', w.status = 'cancelled') from public.work_orders w where w.id = p_order
$$;

create or replace function public.client_space() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'company', o.name, 'name', k.name,
    -- one quote for each visit with all its phases, as in the client's link
    'quotes', (select coalesce(jsonb_agg(z.quote order by z.since desc), '[]') from (
        select q.first_at as since, jsonb_build_object('id', q.id, 'since', q.first_at, 'visit', public.visit_json(q.id), 'jobs', (select coalesce(jsonb_agg(public.client_job(w.id) order by w.created_at, w.id), '[]')
          from public.work_orders w where w.visit_quote_id = q.id and w.customer_id = k.id and exists (select 1 from public.quotes where work_order_id = w.id))) as quote
        from public.visit_quotes q where q.customer_id = k.id and q.status <> 'withdrawn'
        union all
        select min(w.created_at), jsonb_build_object('id', coalesce(w.quote_root, w.id), 'since', min(w.created_at), 'visit', null, 'jobs', jsonb_agg(public.client_job(w.id) order by w.created_at, w.id))
        from public.work_orders w where w.customer_id = k.id and w.visit_quote_id is null and exists (select 1 from public.quotes where work_order_id = w.id) group by coalesce(w.quote_root, w.id)) z),
    -- the note of a payment is for the office only
    'payments', (select coalesce(jsonb_agg(x - 'customer' - 'customer_id' - 'visit_id' - 'order_id' - 'released' - 'blocking'
          || jsonb_build_object('payments', (select coalesce(jsonb_agg(y - 'note' - 'id' order by m), '[]') from jsonb_array_elements(x->'payments') with ordinality v(y, m))) order by n), '[]')
        from jsonb_array_elements(public.charge_list(k.organization_id, k.id)) with ordinality t(x, n)),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'number', w.order_number, 'title', w.title, 'plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model),
          'completed_at', w.completed_at, 'km', w.odometer_out, 'work_done', nullif(w.resolution, '')) order by w.completed_at desc, w.id), '[]')
        from public.work_orders w join public.vehicles v on v.id = w.vehicle_id where w.customer_id = k.id and w.status = 'completed'),
    -- only plans the admin has checked, and only vehicles that still belong to the client
    'vehicles', (select coalesce(jsonb_agg(jsonb_build_object('plate', v.registration, 'vehicle', concat_ws(' ', v.make, v.model),
          'services', (select coalesce(jsonb_agg(jsonb_build_object('sq', m.name, 'en', coalesce(nullif(m.name_en, ''), m.name), 'at', coalesce(m.expected_at, m.next_due_at), 'km', m.next_due_km) order by coalesce(m.expected_at, m.next_due_at) nulls last, m.name), '[]')
            from public.maintenance_plans m where m.vehicle_id = v.id and m.active and (m.expected_at is not null or m.next_due_at is not null or m.next_due_km is not null)
              and not exists (select 1 from public.service_programs s where s.vehicle_id = v.id and s.status <> 'active')),
          'appointment', (select jsonb_build_object('at', w.appointment_at, 'state', w.appointment_state) from public.work_orders w where w.vehicle_id = v.id and w.customer_id = k.id and w.planned_service
            and w.status in ('open','approved') and w.appointment_sent_at is not null and w.appointment_at >= now() order by w.appointment_at limit 1)) order by v.registration), '[]')
        from public.vehicles v where v.customer_id = k.id and v.status not in ('inactive','sold'))
  ) order by k.name, k.id), '[]')
  from public.client_accounts a join public.customers k on k.id = a.customer_id join public.organizations o on o.id = k.organization_id
  where a.user_id = auth.uid() and a.active
$$;

do $$ declare f text; begin
  foreach f in array array['accept_client_invite(text,text)','client_job(uuid)','invite_client(uuid,text)','cancel_client_invite(uuid)','set_client_access(uuid,uuid,boolean)','client_access(uuid)',
    'get_invite(text)','accept_invite(text)','is_client()','client_space()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f !~ '^(accept_client_invite|client_job)' then execute 'grant execute on function public.' || f || ' to authenticated' || case when f like 'get_invite%' then ', anon' else '' end; end if;
  end loop;
end $$;
commit;
