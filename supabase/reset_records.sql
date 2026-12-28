-- FULL RESET: deletes ALL vehicles, inspections, maintenance, work orders, quotes, fault codes and vehicle expenses,
-- for every vehicle, archived ones included. This cannot be undone.
-- NOT a migration: run it by hand in the Supabase SQL editor. One run is enough.
--
-- Kept: accounts, drivers, customers, repair guides, inspection checklists, the parts list, and
-- expenses that are not linked to a vehicle.
-- If anything fails, nothing is deleted. The result lists how many rows were deleted and how many are left.

drop table if exists pg_temp.reset_report;
create temp table reset_report (step int, table_name text, deleted bigint, rows_left bigint);

do $$
declare
  t text; n bigint; found_tables text[];
  wanted text[] := array['driver_reports','work_order_plans','service_links','service_approvals','service_programs','attachments','inspection_recommended_parts','diagnostic_records','maintenance_events','job_part_prices','payments','charges','quote_additions','quotes',
    'work_order_items','inspection_results','work_orders','inspections','visit_quote_links','visit_quote_vehicles','visit_quotes','maintenance_plans','vehicle_documents',
    'odometer_readings','telemetry_records','telematics_devices','expenses','vehicles'];
begin
  select array_agg(x order by i) into found_tables from unnest(wanted) with ordinality w(x, i)
   where to_regclass('public.' || x) is not null;

  -- Closed inspections are locked, so the rules are paused while deleting.
  foreach t in array found_tables || 'drivers'::text loop execute format('alter table public.%I disable trigger user', t); end loop;
  foreach t in array found_tables loop
    execute format('delete from public.%I where %s', t, case when t = 'expenses' then 'vehicle_id is not null' else 'true' end);
    get diagnostics n = row_count;
    insert into pg_temp.reset_report values (1, t, n, null);
  end loop;
  foreach t in array found_tables || 'drivers'::text loop execute format('alter table public.%I enable trigger user', t); end loop;

  -- Count every table in the app, so anything left over is visible.
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
    execute format('select count(*) from public.%I', t) into n;
    update pg_temp.reset_report set rows_left = n where table_name = t;
    if not found then insert into pg_temp.reset_report values (2, t, 0, n); end if;
  end loop;
end $$;

select table_name, deleted, rows_left from pg_temp.reset_report order by step, table_name;
