-- KARVAN: the technician of a visit. Run after 026_inspection_rules.sql. Safe to run more than once.
begin;

-- The technician chosen in the visit quote gets the inspections at once, so they see the planned visit before the client answers.
-- The admin can still appoint someone else afterwards. Started inspections are refused by this function, so none changes hands.
create or replace function public.send_visit_quote(p_id uuid, p_customer uuid, p_vehicles jsonb, p_visit_fee numeric, p_visit_at timestamptz, p_place text, p_technician uuid, p_note text, p_by_phone boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.visit_quotes%rowtype; v_org uuid := public.current_org_id(); v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_busy text;
begin
  if not public.is_org_admin() then raise exception 'Only the admin can send a quote.'; end if;
  perform 1 from public.customers where id = p_customer and organization_id = v_org for update;
  if not found then raise exception 'Choose the customer.'; end if;
  if p_id is not null then
    select * into q from public.visit_quotes where id = p_id and organization_id = v_org and customer_id = p_customer and status in ('sent','declined') for update;
    if not found then raise exception 'This visit can no longer be changed.'; end if;
  end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(p_vehicles, '[]'))) then raise exception 'Choose at least one vehicle.'; end if;
  if exists (select 1 from jsonb_array_elements(p_vehicles) x left join public.vehicles v on v.id = (x->>'id')::uuid and v.organization_id = v_org and v.customer_id = p_customer and v.status not in ('inactive','sold') where v.id is null) then
    raise exception 'A vehicle does not belong to this customer. Open the quote again.';
  end if;
  if p_visit_fee is null or p_visit_fee < 0 or exists (select 1 from jsonb_array_elements(p_vehicles) x where coalesce((x->>'fee')::numeric, -1) < 0) then raise exception 'Check the fees.'; end if;
  if p_visit_fee + (select sum((x->>'fee')::numeric) from jsonb_array_elements(p_vehicles) x) <= 0 then raise exception 'Enter the visit fee or the diagnosis fee.'; end if;
  if not exists (select 1 from public.profiles where id = p_technician and organization_id = v_org and active and role = 'technician') then raise exception 'Choose an active technician.'; end if;
  select string_agg(distinct v.registration, ', ') into v_busy from jsonb_array_elements(p_vehicles) x join public.vehicles v on v.id = (x->>'id')::uuid
   where exists (select 1 from public.inspections i where i.vehicle_id = v.id and i.status = 'draft' and i.scanned_at is not null)
      or exists (select 1 from public.visit_quote_vehicles c join public.visit_quotes o on o.id = c.visit_quote_id where c.vehicle_id = v.id and o.status in ('sent','declined') and o.id is distinct from p_id)
      or exists (select 1 from public.inspections i join public.visit_quotes o on o.id = i.visit_quote_id where i.vehicle_id = v.id and i.status = 'draft' and o.status = 'accepted');
  if v_busy is not null then raise exception 'A chosen vehicle already has an open visit or a started inspection.' using detail = v_busy; end if;

  if q.id is null then
    insert into public.visit_quotes(organization_id, customer_id, visit_at, place, note, technician_id, visit_fee)
    values (v_org, p_customer, p_visit_at, nullif(left(btrim(p_place), 300), ''), nullif(left(btrim(p_note), 1000), ''), p_technician, p_visit_fee) returning * into q;
  else
    update public.visit_quotes set status = 'sent', visit_at = p_visit_at, place = nullif(left(btrim(p_place), 300), ''), note = nullif(left(btrim(p_note), 1000), ''), technician_id = p_technician, visit_fee = p_visit_fee,
      created_at = now(), expires_at = now() + interval '14 days', opened_at = null, responded_at = null, client_name = null, client_note = null where id = q.id returning * into q;
    update public.inspections set visit_quote_id = null, visit_waiting = false where visit_quote_id = q.id and status = 'draft';
    delete from public.visit_quote_vehicles where visit_quote_id = q.id;
  end if;
  insert into public.visit_quote_vehicles(visit_quote_id, vehicle_id, organization_id, fee) select distinct on (x->>'id') q.id, (x->>'id')::uuid, v_org, (x->>'fee')::numeric from jsonb_array_elements(p_vehicles) x;
  update public.inspections i set visit_quote_id = q.id, visit_waiting = true, visit_at = q.visit_at, visit_place = q.place, performed_by = p_technician from public.visit_quote_vehicles c
   where c.visit_quote_id = q.id and i.vehicle_id = c.vehicle_id and i.status = 'draft';
  if p_by_phone then perform public.accept_visit(q.id, null, null, auth.uid()); v_token := null;
  else insert into public.visit_quote_links(token_hash, visit_quote_id) values (sha256(convert_to(v_token, 'UTF8')), q.id); end if;
  return jsonb_build_object('id', q.id, 'token', v_token);
end $$;

-- A technician who left in the meantime must not stop the client from accepting: the admin is asked to appoint another one.
create or replace function public.accept_visit(p_visit uuid, p_name text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q public.visit_quotes%rowtype; c record; v_template uuid; v_technician uuid;
begin
  update public.visit_quotes set status = 'accepted', responded_at = now(), recorded_by = p_by, client_name = nullif(left(btrim(coalesce(p_name, '')), 120), ''),
    client_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = p_visit returning * into q;
  select id into v_technician from public.profiles where id = q.technician_id and active and role = 'technician'; -- otherwise the notification asks for one
  select id into v_template from public.inspection_templates where organization_id = q.organization_id and active order by created_at limit 1;
  for c in select x.vehicle_id from public.visit_quote_vehicles x join public.vehicles v on v.id = x.vehicle_id where x.visit_quote_id = q.id and v.status not in ('inactive','sold') loop
    update public.inspections set visit_waiting = false, visit_quote_id = q.id, visit_at = q.visit_at, visit_place = q.place, performed_by = coalesce(
        (select p.id from public.profiles p where p.id = performed_by and p.active and p.role = 'technician'), v_technician) where vehicle_id = c.vehicle_id and status = 'draft';
    if not found then
      insert into public.inspections(organization_id, vehicle_id, template_id, performed_by, visit_quote_id, visit_at, visit_place)
      values (q.organization_id, c.vehicle_id, v_template, v_technician, q.id, q.visit_at, q.place);
    end if;
  end loop;
end $$;

-- Visits already sent
update public.inspections i set performed_by = p.id from public.visit_quotes q join public.profiles p on p.id = q.technician_id and p.active and p.role = 'technician'
 where q.id = i.visit_quote_id and q.organization_id = i.organization_id and i.status = 'draft' and i.visit_waiting and i.performed_by is null;
commit;
