-- Run once, after schema.sql.
begin;

-- 1. A row may only point to records of its own organization.
-- For every foreign key between organization-owned tables, add a matching
-- (organization_id, column) key. The original keys stay in place.
do $$
declare r record; action text;
begin
 for r in
  select c.conrelid::regclass as child, c.confrelid::regclass as parent,
         a.attname as col, c.confdeltype as del, c.conname
  from pg_constraint c
  join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
  where c.contype='f' and c.connamespace='public'::regnamespace and cardinality(c.conkey)=1
   and a.attname<>'organization_id'
   and exists (select 1 from pg_attribute x where x.attrelid=c.conrelid and x.attname='organization_id')
   and exists (select 1 from pg_attribute x where x.attrelid=c.confrelid and x.attname='organization_id')
 loop
  if not exists (select 1 from pg_constraint where conrelid=r.parent and conname=(select relname from pg_class where oid=r.parent)||'_org_id_key') then
   execute format('alter table %s add constraint %I unique (organization_id, id)', r.parent,
    (select relname from pg_class where oid=r.parent)||'_org_id_key');
  end if;
  action := case r.del when 'c' then 'on delete cascade'
                       when 'n' then format('on delete set null (%I)', r.col)
                       else '' end;
  execute format('alter table %s add constraint %I foreign key (organization_id, %I) references %s (organization_id, id) %s',
   r.child, left(r.conname,59)||'_org', r.col, r.parent, action);
 end loop;
end $$;

-- 2. Signed-in users can read the audit log but cannot write to it.
drop policy tenant_insert on public.audit_logs;
drop policy tenant_update on public.audit_logs;
drop policy tenant_delete on public.audit_logs;
revoke insert, update, delete, truncate on public.audit_logs from anon, authenticated;

create function public.block_audit_update() returns trigger language plpgsql as
$$ begin raise exception 'audit log entries cannot be changed'; end $$;
create trigger audit_logs_no_update before update on public.audit_logs
 for each row execute function public.block_audit_update();

commit;
