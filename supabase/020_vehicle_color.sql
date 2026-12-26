-- KARVAN: the colour of a vehicle, shown on its card. Run after 019_vehicle_scan_and_driver_reports.sql. Safe to run again.
begin;
alter table public.vehicles add column if not exists color text;
alter table public.vehicles drop constraint if exists vehicles_color_check;
alter table public.vehicles add constraint vehicles_color_check
  check (color in ('white','silver','grey','black','blue','red','green','yellow','orange','brown','beige'));
notify pgrst, 'reload schema';
commit;
