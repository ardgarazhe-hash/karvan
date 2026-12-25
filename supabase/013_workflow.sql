begin;
alter table public.work_orders add column if not exists client_confirmed_at timestamptz;

create or replace function public.auto_inspection() returns trigger
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select id into t from public.inspection_templates
   where organization_id = new.organization_id and active limit 1;
  if t is not null then
    insert into public.inspections(organization_id, vehicle_id, template_id)
    values (new.organization_id, new.id, t);
  end if;
  return new;
end $$;
drop trigger if exists vehicle_auto_inspection on public.vehicles;
create trigger vehicle_auto_inspection after insert on public.vehicles
  for each row execute function public.auto_inspection();

create or replace function public.sync_vehicle_km() returns trigger
language plpgsql security definer set search_path = public as $$
declare km bigint;
begin
  if tg_table_name = 'inspections' then km := new.odometer; else km := new.odometer_out; end if;
  if new.status::text in ('closed','completed') and new.status is distinct from old.status and km is not null then
    update public.vehicles set current_odometer = km
     where id = new.vehicle_id and organization_id = new.organization_id and current_odometer < km;
  end if;
  return new;
end $$;
drop trigger if exists sync_km on public.inspections;
create trigger sync_km after update on public.inspections for each row execute function public.sync_vehicle_km();
drop trigger if exists sync_km on public.work_orders;
create trigger sync_km after update on public.work_orders for each row execute function public.sync_vehicle_km();

create or replace function public.require_client_confirmation() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.current_role()::text = 'technician' and new.client_confirmed_at is distinct from old.client_confirmed_at then
    raise exception 'Only the admin can record client confirmation.';
  end if;
  if new.source_inspection_id is not null and new.status::text = 'approved'
     and old.status::text = 'open' and new.client_confirmed_at is null then
    raise exception 'Ruani shpenzimet dhe konfirmimin e klientit para miratimit.';
  end if;
  return new;
end $$;
drop trigger if exists client_confirmation on public.work_orders;
create trigger client_confirmation before update on public.work_orders
  for each row execute function public.require_client_confirmation();
commit;
