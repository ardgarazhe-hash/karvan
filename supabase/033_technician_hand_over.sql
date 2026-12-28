-- KARVAN: the technician confirms that the vehicle was handed over. Run after 032_client_space.sql. Safe to run more than once.
-- The technician of the job confirms it. The admin still can, for example when that technician has left.
begin;

alter table public.work_orders add column if not exists handed_over_by uuid references public.profiles(id) on delete set null;

create or replace function public.hand_over_vehicle(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_admin() and not (coalesce(public.current_role()::text, '') = 'technician' and exists (select 1 from public.work_orders
      where vehicle_id = p_vehicle and organization_id = public.current_org_id() and assigned_to = auth.uid() and ready_at is not null and handed_over_at is null)) then
    raise exception 'Only the admin or the assigned technician can do this.';
  end if;
  perform 1 from public.vehicles where id = p_vehicle and organization_id = public.current_org_id() and stage = 'ready' for update;
  if not found then raise exception 'This vehicle is not ready for pickup.'; end if;
  perform set_config('karvan.hand_over', 'on', true);
  update public.work_orders set handed_over_at = now(), handed_over_by = auth.uid() where vehicle_id = p_vehicle and ready_at is not null and handed_over_at is null;
  perform set_config('karvan.hand_over', '', true);
end $$;
revoke all on function public.hand_over_vehicle(uuid) from public, anon;
grant execute on function public.hand_over_vehicle(uuid) to authenticated;

-- A technician cannot change a finished job. The function above is the only exception.
drop trigger if exists guard_technician_work_order_update on public.work_orders;
create trigger guard_technician_work_order_update before update on public.work_orders for each row
  when (coalesce(current_setting('karvan.hand_over', true), '') <> 'on') execute function public.guard_technician_work_order_update();
drop trigger if exists guard_repair_form on public.work_orders;
create trigger guard_repair_form before update on public.work_orders for each row
  when (coalesce(current_setting('karvan.hand_over', true), '') <> 'on') execute function public.guard_repair_form();
commit;
