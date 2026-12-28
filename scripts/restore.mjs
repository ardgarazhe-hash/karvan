// Turns a copy from Settings into SQL that puts the records back. See "Backup and restore" in CLAUDE.md.
//   node scripts/restore.mjs <folder of the unpacked copy>            adds only records that are missing
//   node scripts/restore.mjs <folder of the unpacked copy> --replace  puts the organization back exactly as it was in the copy
import fs from 'node:fs';
import path from 'node:path';

const [folder, option] = process.argv.slice(2);
if (!folder || (option && option !== '--replace')) { console.error('Usage: node scripts/restore.mjs <folder> [--replace]'); process.exit(1); }
const copy = JSON.parse(fs.readFileSync(path.join(folder, 'data.json'), 'utf8'));
if (copy.app !== 'KARVAN Fleet Control' || !/^[0-9a-f-]{36}$/.test(copy.organization_id)) { console.error('This is not a KARVAN copy.'); process.exit(1); }
const text = value => `'${String(value).replace(/'/g, "''")}'`;
const tables = Object.entries(copy.tables), org = text(copy.organization_id);
const own = t => t === 'organizations' ? `id = ${org}` : t === 'visit_quote_links' ? `visit_quote_id in (select id from public.visit_quotes where organization_id = ${org})` : `organization_id = ${org}`;

const sql = [`-- Copy made at ${copy.made_at}
begin;
set local standard_conforming_strings = on;
set local session_replication_role = replica; -- the rows go in as they were: no triggers, any order
create or replace function pg_temp.put(p_table text, p_rows jsonb) returns void language plpgsql as $$
declare v_columns text; v_sequence text;
begin
  if to_regclass('public.' || quote_ident(p_table)) is null then raise exception 'Table % is missing: run the numbered files in supabase/ first.', p_table; end if;
  select string_agg(quote_ident(attname), ',') into v_columns from pg_attribute
   where attrelid = to_regclass('public.' || quote_ident(p_table)) and attnum > 0 and not attisdropped and attgenerated = '' and (p_rows -> 0) ? attname::text;
  execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict do nothing', p_table, v_columns, v_columns, p_table) using p_rows;
  if (p_rows -> 0) ? 'id' then
    v_sequence := pg_get_serial_sequence('public.' || quote_ident(p_table), 'id');
    if v_sequence is not null then execute format('select setval(%L, greatest((select max(id) from public.%I), 1))', v_sequence, p_table); end if;
  end if;
end $$;`];
if (option) {
  sql.push(`delete from public.visit_quote_links where ${own('visit_quote_links')};`); // found through visit_quotes, so before it
  for (const [t] of tables) if (t !== 'visit_quote_links') sql.push(`delete from public."${t.replace(/"/g, '')}" where ${own(t)};`);
}
for (const [t, rows] of tables) for (let i = 0; i < rows.length; i += 500) sql.push(`select pg_temp.put(${text(t)}, ${text(JSON.stringify(rows.slice(i, i + 500)))});`);
sql.push('commit;');
const out = path.join(folder, 'restore.sql');
fs.writeFileSync(out, sql.join('\n'));
console.log(`${out}\n${tables.reduce((n, [, r]) => n + r.length, 0)} records in ${tables.length} tables, made at ${copy.made_at}`);
