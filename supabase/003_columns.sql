-- Run once, after 002_security.sql. Adds columns the app screens need.
alter table public.maintenance_events add column if not exists next_due date;
alter table public.work_orders add column if not exists technician_name text;
alter table public.expenses add column if not exists quantity numeric(12,2) not null default 1;
alter type public.vehicle_status add value if not exists 'attention';
