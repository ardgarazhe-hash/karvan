-- 035: problems of the app itself are reported to the admin, and the admin can download a complete copy of the data.
-- Run after 034_grouped_visits.sql. Safe to run again.
begin;

-- 1. One row for each different problem. "times" counts how often it happened.
create table if not exists public.app_errors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  page text not null,
  message text not null,
  detail text,
  who text not null check (who in ('staff','client','visitor')),
  times int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  solved_at timestamptz
);
create unique index if not exists app_errors_open on public.app_errors(organization_id, page, md5(message)) where solved_at is null;
create index if not exists app_errors_recent on public.app_errors(organization_id, first_at);
alter table public.app_errors enable row level security;
revoke all on public.app_errors from public, anon, authenticated;
grant select on public.app_errors to authenticated;
drop policy if exists app_errors_admin on public.app_errors;
create policy app_errors_admin on public.app_errors for select to authenticated
  using (organization_id = public.current_org_id() and public.is_org_admin());

-- Called by the app when something breaks. A signed-out visitor is known only by the private link they have open.
create or replace function public.report_app_error(p_page text, p_message text, p_detail text default null, p_key text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); v_who text := 'staff'; v_hash bytea; v_page text := left(coalesce(nullif(btrim(p_page), ''), '/'), 80);
  v_message text := left(btrim(coalesce(p_message, '')), 300);
begin
  if v_message = '' then return; end if;
  if v_org is null and auth.uid() is not null then
    select organization_id into v_org from public.client_accounts where user_id = auth.uid() limit 1;
    v_who := 'client';
  end if;
  if v_org is null and length(p_key) between 16 and 200 then
    v_who := 'visitor';
    v_hash := sha256(convert_to(p_key, 'UTF8'));
    select o into v_org from (
      select organization_id o from public.quotes where token_hash = v_hash
      union all select organization_id from public.quote_additions where token_hash = v_hash
      union all select q.organization_id from public.visit_quote_links l join public.visit_quotes q on q.id = l.visit_quote_id where l.token_hash = v_hash
      union all select organization_id from public.service_links where token_hash = v_hash
      union all select organization_id from public.staff_invites where token_hash = v_hash
      union all select organization_id from public.client_invites where token_hash = v_hash
      union all select organization_id from public.vehicles where id::text = lower(p_key)) x limit 1;
  end if;
  if v_org is null then return; end if;
  update public.app_errors set times = times + 1, last_at = now()
   where organization_id = v_org and page = v_page and md5(message) = md5(v_message) and solved_at is null;
  if found then return; end if;
  -- a broken page, or somebody playing with a link, never fills the list
  if (select count(*) from public.app_errors where organization_id = v_org and first_at > now() - interval '1 hour' and (who = 'visitor') = (v_who = 'visitor')) >= 20 then return; end if;
  insert into public.app_errors(organization_id, page, message, detail, who) values (v_org, v_page, v_message, left(p_detail, 2000), v_who)
  on conflict do nothing;
  delete from public.app_errors where organization_id = v_org and last_at < now() - interval '90 days';
end $$;

create or replace function public.solve_app_errors() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  update public.app_errors set solved_at = now() where organization_id = public.current_org_id() and solved_at is null;
end $$;

-- 2. Everything the organization has saved, as it is at one moment. New tables are included by themselves when they have organization_id.
-- Passwords are not in it. Private links are stored only as fingerprints, so the copy cannot open them.
create or replace function public.backup_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid := public.current_org_id(); v_tables jsonb := '{}'; v_rows jsonb; r record;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can do this.'; end if;
  for r in select c.relname::text t, case c.relname
              when 'organizations' then 'x.id = $1'
              when 'visit_quote_links' then 'x.visit_quote_id in (select id from public.visit_quotes where organization_id = $1)'
              else 'x.organization_id = $1' end w
             from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relispartition
              and (c.relname in ('organizations','visit_quote_links')
                or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped))
            order by c.relname loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where %s', r.t, r.w) into v_rows using v_org;
    v_tables := v_tables || jsonb_build_object(r.t, v_rows);
  end loop;
  return jsonb_build_object('app', 'KARVAN Fleet Control', 'made_at', now(), 'organization_id', v_org, 'tables', v_tables,
    -- who signs in with which email: needed to open the accounts again in a new project
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email)), '[]') from auth.users u
      where u.id in (select id from public.profiles where organization_id = v_org union select user_id from public.client_accounts where organization_id = v_org)));
end $$;

do $$ declare f text; begin
  foreach f in array array['report_app_error(text,text,text,text)','solve_app_errors()','backup_data()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated' || case when f ~ '^report' then ', anon' else '' end;
  end loop;
end $$;
commit;
