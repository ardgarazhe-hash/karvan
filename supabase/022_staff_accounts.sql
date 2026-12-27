-- KARVAN: staff accounts. Run after 021_service_plans.sql. Safe to run again.
-- The admin invites a person with a private link. The person chooses a password, and the account joins the organization.
begin;

create table if not exists public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  token_hash bytea not null unique, -- the link itself is never stored
  email text not null, full_name text not null,
  role public.app_role not null check (role in ('admin','technician')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz, accepted_by uuid references auth.users(id) on delete set null
);
create unique index if not exists staff_invites_one_open on public.staff_invites(organization_id, email) where accepted_at is null;
-- Only the functions below use this table.
alter table public.staff_invites enable row level security;
revoke all on public.staff_invites from anon, authenticated;

create or replace function public.open_jobs(p_technician uuid) returns int
language sql stable security definer set search_path = public as $$
  select ((select count(*) from public.work_orders where assigned_to = p_technician and status not in ('completed','cancelled'))
        + (select count(*) from public.inspections where performed_by = p_technician and status <> 'closed'))::int
$$;

create or replace function public.staff_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'email', u.email, 'role', p.role, 'active', p.active,
        'last_sign_in', u.last_sign_in_at, 'open_jobs', public.open_jobs(p.id), 'me', p.id = auth.uid()) order by p.active desc, p.full_name, p.id)
      from public.profiles p left join auth.users u on u.id = p.id where p.organization_id = public.current_org_id()), '[]'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.full_name, 'email', i.email, 'role', i.role, 'expires_at', i.expires_at) order by i.created_at desc)
      from public.staff_invites i where i.organization_id = public.current_org_id() and i.accepted_at is null), '[]'));
end $$;

create or replace function public.invite_staff(p_email text, p_name text, p_role text) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_org uuid := public.current_org_id(); v_email text := lower(btrim(p_email));
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  if nullif(btrim(p_name), '') is null then raise exception 'Enter the name.'; end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a valid email address.'; end if;
  if p_role is null or p_role not in ('admin','technician') then raise exception 'Choose a role.'; end if;
  if exists (select 1 from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = v_email and p.organization_id = v_org) then
    raise exception 'This person already has an account here.';
  end if;
  -- a new link replaces the old one
  delete from public.staff_invites where organization_id = v_org and email = v_email and accepted_at is null;
  insert into public.staff_invites(organization_id, token_hash, email, full_name, role, created_by)
  values (v_org, sha256(convert_to(v_token, 'UTF8')), v_email, left(btrim(p_name), 120), p_role::public.app_role, auth.uid());
  return v_token;
end $$;

create or replace function public.cancel_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  delete from public.staff_invites where id = p_invite and organization_id = public.current_org_id() and accepted_at is null;
end $$;

-- What the invited person sees before having an account.
create or replace function public.get_invite(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', o.name, 'name', i.full_name, 'email', i.email, 'role', i.role,
    'status', case when i.accepted_at is not null then 'used' when i.expires_at < now() then 'expired' else 'open' end)
  from public.staff_invites i join public.organizations o on o.id = i.organization_id
  where i.token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

create or replace function public.accept_invite(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.staff_invites%rowtype; v_email text;
begin
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is null then raise exception 'The signed-in user could not be identified.'; end if;
  select * into i from public.staff_invites where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then raise exception 'This link is not valid.'; end if;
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

-- Nobody changes their own role or access, so an organization always keeps someone who can manage it.
create or replace function public.update_staff(p_person uuid, p_name text, p_role text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p public.profiles%rowtype;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  select * into p from public.profiles where id = p_person and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Person not found.'; end if;
  if nullif(btrim(p_name), '') is null then raise exception 'Enter the name.'; end if;
  if (p_role, p_active) is distinct from (p.role::text, p.active) then
    if p.id = auth.uid() then raise exception 'You cannot change your own role or access.'; end if;
    if p.role = 'owner' then raise exception 'The owner cannot be changed here.'; end if;
    if p_active is null or p_role is null or (p_role <> p.role::text and p_role not in ('admin','technician')) then raise exception 'Choose a role.'; end if;
    if p_role <> p.role::text and public.open_jobs(p.id) > 0 then raise exception 'This technician has open jobs. Give them to someone else first.'; end if;
  elsif p.role = 'owner' and p.id <> auth.uid() then raise exception 'The owner cannot be changed here.';
  end if;
  update public.profiles set full_name = left(btrim(p_name), 120), role = p_role::public.app_role, active = p_active where id = p.id;
end $$;

do $$ declare f text; begin
  foreach f in array array['open_jobs(uuid)','staff_overview()','invite_staff(text,text,text)','cancel_invite(uuid)','get_invite(text)','accept_invite(text)','update_staff(uuid,text,text,boolean)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    if f not like 'open_jobs%' then execute 'grant execute on function public.' || f || ' to authenticated' || case when f like 'get_invite%' then ', anon' else '' end; end if;
  end loop;
end $$;
commit;
