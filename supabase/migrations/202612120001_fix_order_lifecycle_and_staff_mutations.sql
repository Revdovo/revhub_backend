-- Fix order lifecycle, walk-in hold conversion, approval extension SQL, task outcomes, and staff handover

-- 1. Preserve explicit assigned_seller_id on walk-in hold-converted orders and link walk-in lead cleanly
create or replace function public.assign_checkout_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  seller uuid;
  lead uuid;
  buyer public.user_profiles;
  is_walkin boolean := coalesce(new.checkout_snapshot ? 'sourceHoldId', false);
begin
  select * into buyer from public.user_profiles where id = new.buyer_id and deleted_at is null;

  if new.assigned_seller_id is not null then
    seller := new.assigned_seller_id;
  else
    select p.id into seller from public.user_profiles p
      left join public.leads l on l.owner_seller_id = p.id and l.status = 'ACTIVE'
      where p.role = 'SELLER' and p.deleted_at is null
      group by p.id order by count(l.id), p.id limit 1;
    if seller is not null then
      update public.orders set assigned_seller_id = seller where id = new.id;
    end if;
  end if;

  if seller is not null then
    insert into public.leads(customer_id, owner_seller_id, name, phone, status)
    values (
      case when is_walkin then null else new.buyer_id end,
      seller,
      coalesce(nullif(new.checkout_snapshot->>'fullName', ''), buyer.full_name, ''),
      coalesce(nullif(new.checkout_snapshot->>'phone', ''), buyer.phone, ''),
      'ACTIVE'
    )
    returning id into lead;

    insert into public.lead_orders(lead_id, order_id) values (lead, new.id);
    insert into public.follow_up_tasks(lead_id, owner_seller_id, description, due_at)
    values (
      lead,
      seller,
      case when is_walkin then 'Theo dõi hồ sơ đơn chuyển đổi từ phiếu giữ xe tại quầy' else 'Follow up on new reservation' end,
      now() + interval '1 day'
    );
  end if;

  return new;
end;
$$;
revoke all on function public.assign_checkout_order() from public, anon, authenticated;

-- 2. Fix convert_hold_to_order XOR constraint (product_id = null) and auto-create SCHEDULED showroom appointment
create or replace function public.convert_hold_to_order(
  p_hold_id uuid,
  p_actor_id uuid,
  p_province text,
  p_paperwork_package text,
  p_identity_number text default ''
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role public.user_role;
  h public.vehicle_holds;
  v public.individual_vehicles;
  pv public.product_variants;
  pm public.product_models;
  existing_order public.orders;
  new_order public.orders;
  norm_province text;
  is_major boolean;
  reg_fee numeric(14,0);
  plate_fee numeric(14,0);
  service_fee numeric(14,0);
  insurance_fee numeric(14,0) := 66000;
  total_amt numeric(14,0);
  fees jsonb;
  snapshot jsonb;
  code text;
begin
  select role into actor_role from public.user_profiles where id = p_actor_id and deleted_at is null;
  if actor_role not in ('SELLER', 'ADMIN') then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_paperwork_package not in ('SELF', 'FULL') then
    raise exception 'invalid paperwork package' using errcode = '22023';
  end if;

  perform public.expire_holds();
  select * into h from public.vehicle_holds where id = p_hold_id for update;
  if not found then raise exception 'hold not found' using errcode = 'P0002'; end if;
  if actor_role <> 'ADMIN' and h.holder_id <> p_actor_id then
    raise exception 'not assigned to this hold' using errcode = '42501';
  end if;
  if h.status <> 'ACTIVE' or h.expires_at <= now() then
    raise exception 'hold is no longer active' using errcode = 'P0001';
  end if;

  select o.* into existing_order
  from public.orders o
  where o.idempotency_key = 'hold:' || h.id::text and o.deleted_at is null
  limit 1;
  if found then
    return existing_order;
  end if;

  select * into v from public.individual_vehicles where id = h.vehicle_id and deleted_at is null for update;
  if not found or v.status <> 'RESERVED' then
    raise exception 'vehicle is not reserved by this hold' using errcode = 'P0001';
  end if;
  select * into pv from public.product_variants where id = v.variant_id;
  select * into pm from public.product_models where id = pv.product_model_id;

  norm_province := lower(coalesce(p_province, ''));
  is_major := norm_province like '%hồ chí minh%' or norm_province like '%ho chi minh%' or norm_province like '%hcm%'
    or norm_province like '%hà nội%' or norm_province like '%ha noi%' or norm_province = 'hn';
  reg_fee := round(pm.base_price * (case when is_major then 0.05 else 0.02 end));
  plate_fee := case
    when is_major and pm.base_price > 40000000 then 2000000
    when is_major and pm.base_price >= 15000000 then 1000000
    else 500000
  end;
  service_fee := case when p_paperwork_package = 'FULL' then 1500000 else 0 end;
  total_amt := pm.base_price + reg_fee + plate_fee + insurance_fee + service_fee;
  fees := jsonb_build_object(
    'registration', reg_fee,
    'licensePlate', plate_fee,
    'insurance', insurance_fee,
    'service', service_fee,
    'delivery', 0
  );
  snapshot := jsonb_build_object(
    'fullName', h.customer_name,
    'phone', h.customer_phone,
    'identityNumber', coalesce(trim(p_identity_number), ''),
    'province', coalesce(nullif(trim(p_province), ''), 'TP. Hồ Chí Minh'),
    'deliveryMethod', 'STORE',
    'paperworkPackage', p_paperwork_package,
    'sourceHoldId', h.id::text
  );
  code := 'RH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.orders(
    buyer_id, assigned_seller_id, order_code, status,
    total_amount, deposit_amount, checkout_snapshot, idempotency_key
  ) values (
    h.holder_id, h.holder_id, code, 'DEPOSITED',
    total_amt, h.deposit_amount, snapshot, 'hold:' || h.id::text
  ) returning * into new_order;

  -- Keep product_id NULL to satisfy order_items XOR constraint ((vehicle_id is not null) <> (product_id is not null))
  insert into public.order_items(
    order_id, vehicle_id, product_id, product_name_snapshot,
    variant_snapshot, quantity, base_price, tax_amount, fees_snapshot, total_amount
  ) values (
    new_order.id, v.id, null, pm.name,
    jsonb_build_object('color', pv.color, 'variantId', pv.id, 'productModelId', pm.id), 1, pm.base_price, reg_fee, fees, total_amt
  );

  insert into public.order_payments(
    order_id, payment_kind, amount, provider, idempotency_key, created_by
  ) values (
    new_order.id, 'DEPOSIT', h.deposit_amount, 'dealer', 'deposit:' || new_order.id::text, p_actor_id
  ) on conflict(idempotency_key) do nothing;

  insert into public.appointments(
    order_id, customer_id, staff_id, appointment_type, status, starts_at
  ) values (
    new_order.id, h.holder_id, p_actor_id, 'HANDOVER', 'SCHEDULED', now()
  ) on conflict do nothing;

  update public.vehicle_holds
    set deposit_received_at = coalesce(deposit_received_at, now()),
        expires_at = greatest(expires_at, now() + interval '48 hours')
    where id = h.id;

  insert into public.order_status_history(order_id, old_status, new_status, actor_id, reason)
    values (new_order.id, 'PENDING', 'DEPOSITED', p_actor_id, 'Converted from showroom walk-in hold');

  return new_order;
end;
$$;
revoke all on function public.convert_hold_to_order(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.convert_hold_to_order(uuid, uuid, text, text, text) to service_role;

-- 3. Allow rescheduling existing SCHEDULED appointment inside schedule_order_appointment
create or replace function public.schedule_order_appointment(p_order_id uuid, p_buyer_id uuid, p_starts_at timestamptz)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  item public.order_items;
  appointment public.appointments;
  hold_expiry timestamptz;
begin
  select * into o from public.orders where id = p_order_id and buyer_id = p_buyer_id for update;
  if not found or o.status <> 'DEPOSITED' then
    raise exception 'order is not ready for appointment' using errcode = '23514';
  end if;
  select * into item from public.order_items where order_id = o.id and vehicle_id is not null limit 1;
  select expires_at into hold_expiry from public.vehicle_holds where vehicle_id = item.vehicle_id and status = 'ACTIVE' and expires_at > now() for update;
  if hold_expiry is null or p_starts_at <= now() or p_starts_at > hold_expiry then
    raise exception 'appointment is outside the active hold' using errcode = '23514';
  end if;

  update public.appointments
    set starts_at = p_starts_at, updated_at = now()
    where order_id = o.id and status = 'SCHEDULED'
    returning * into appointment;

  if appointment.id is null then
    insert into public.appointments(order_id, customer_id, appointment_type, starts_at)
    values (o.id, o.buyer_id, 'HANDOVER', p_starts_at)
    returning * into appointment;
  end if;

  return appointment;
end;
$$;
revoke all on function public.schedule_order_appointment(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.schedule_order_appointment(uuid, uuid, timestamptz) to service_role;

-- 4. Allow READY_FOR_HANDOVER -> COMPLETED even if hold expires_at > 48h passed during paperwork
create or replace function public.transition_order(p_order_id uuid, p_new_status public.order_status, p_actor_id uuid, p_reason text default null)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  item public.order_items;
  allowed boolean := false;
  previous_status public.order_status;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  previous_status := o.status;
  allowed := case o.status
    when 'PENDING' then p_new_status in ('DEPOSITED', 'CANCELLED')
    when 'DEPOSITED' then p_new_status in ('DOCS_PROCESSING', 'CANCELLED')
    when 'DOCS_PROCESSING' then p_new_status in ('READY_FOR_HANDOVER', 'CANCELLED')
    when 'READY_FOR_HANDOVER' then p_new_status in ('COMPLETED', 'CANCELLED')
    else false end;
  if not allowed then raise exception 'invalid order status transition' using errcode = 'P0001'; end if;
  if p_new_status = 'CANCELLED' and nullif(trim(p_reason), '') is null then
    raise exception 'cancellation reason required' using errcode = '22023';
  end if;
  select * into item from public.order_items where order_id = o.id and vehicle_id is not null limit 1 for update;
  if p_new_status = 'COMPLETED' and item.vehicle_id is not null and not exists (
    select 1 from public.vehicle_holds where vehicle_id = item.vehicle_id and status = 'ACTIVE'
  ) then
    raise exception 'active vehicle hold is required to complete order' using errcode = 'P0001';
  end if;

  update public.orders set status = p_new_status where id = o.id returning * into o;
  insert into public.order_status_history(order_id, old_status, new_status, actor_id, reason)
    values (o.id, previous_status, p_new_status, p_actor_id, p_reason);

  if item.vehicle_id is not null and p_new_status in ('COMPLETED', 'CANCELLED') then
    update public.vehicle_holds
      set status = case when p_new_status = 'COMPLETED' then 'CONVERTED'::public.hold_status else 'RELEASED'::public.hold_status end,
          released_at = now()
      where vehicle_id = item.vehicle_id and status = 'ACTIVE';
    perform set_config('revhub.allow_vehicle_status', 'on', true);
    update public.individual_vehicles
      set status = case when p_new_status = 'COMPLETED' then 'SOLD'::public.vehicle_status else 'AVAILABLE'::public.vehicle_status end
      where id = item.vehicle_id and status = 'RESERVED';
  end if;
  return o;
end;
$$;
revoke all on function public.transition_order(uuid, public.order_status, uuid, text) from public, anon, authenticated;
grant execute on function public.transition_order(uuid, public.order_status, uuid, text) to service_role;

-- 5. Fix revhub_staff_mutation: make_interval(hours => ...), CONTACTED task completion, and deposited hold handover
create or replace function public.revhub_staff_mutation(
  p_actor uuid,
  p_action text,
  p_entity_id uuid default null,
  p_data jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role public.user_role;
  before_row jsonb;
  after_row jsonb;
  new_id uuid;
  item record;
  key text;
  value jsonb;
begin
  select role into actor_role from public.user_profiles where id=p_actor and deleted_at is null;
  if actor_role is null then raise exception 'active actor required' using errcode='42501'; end if;

  case p_action
    when 'update_product' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(pm) into before_row from public.product_models pm where id=p_entity_id and deleted_at is null for update;
      if before_row is null then raise exception 'product not found' using errcode='P0002'; end if;
      update public.product_models set
        name=coalesce(p_data->>'name',name), name_en=coalesce(p_data->>'nameEn',name_en),
        base_price=coalesce((p_data->>'basePrice')::numeric,base_price), description=coalesce(p_data->>'description',description),
        description_en=coalesce(p_data->>'descriptionEn',description_en), highlight_reason=coalesce(p_data->>'highlightReason',highlight_reason),
        highlight_reason_en=coalesce(p_data->>'highlightReasonEn',highlight_reason_en),
        is_active=coalesce((p_data->>'isActive')::boolean,is_active), is_new_arrival=coalesce((p_data->>'isNewArrival')::boolean,is_new_arrival),
        is_best_seller=coalesce((p_data->>'isBestSeller')::boolean,is_best_seller)
      where id=p_entity_id returning to_jsonb(product_models) into after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'PRODUCT_UPDATED','PRODUCT',p_entity_id,before_row,after_row);
    when 'create_vehicle' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      insert into public.individual_vehicles(variant_id,vin,status) values((p_data->>'variantId')::uuid,upper(trim(p_data->>'vin')),'AVAILABLE') returning id,to_jsonb(individual_vehicles) into new_id,after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,after_data) values(p_actor,'VEHICLE_CREATED','VEHICLE',new_id,after_row);
    when 'update_vehicle' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(v) into before_row from public.individual_vehicles v where id=p_entity_id and deleted_at is null for update;
      if before_row is null then raise exception 'vehicle not found' using errcode='P0002'; end if;
      if exists(select 1 from public.vehicle_holds h where h.vehicle_id=p_entity_id and h.status='ACTIVE') or exists(select 1 from public.order_items oi join public.orders o on o.id=oi.order_id where oi.vehicle_id=p_entity_id and o.status not in ('COMPLETED','CANCELLED')) then raise exception 'vehicle has an active hold or order' using errcode='23505'; end if;
      update public.individual_vehicles set vin=coalesce(upper(trim(p_data->>'vin')),vin),variant_id=coalesce((p_data->>'variantId')::uuid,variant_id) where id=p_entity_id returning to_jsonb(individual_vehicles) into after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'VEHICLE_UPDATED','VEHICLE',p_entity_id,before_row,after_row);
    when 'deactivate_vehicle' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      if exists(select 1 from public.vehicle_holds h where h.vehicle_id=p_entity_id and h.status='ACTIVE') or exists(select 1 from public.order_items oi join public.orders o on o.id=oi.order_id where oi.vehicle_id=p_entity_id and o.status not in ('COMPLETED','CANCELLED')) then raise exception 'vehicle has an active hold or order' using errcode='23505'; end if;
      update public.individual_vehicles set deleted_at=now() where id=p_entity_id and deleted_at is null returning to_jsonb(individual_vehicles) into after_row;
      if after_row is null then raise exception 'vehicle not found' using errcode='P0002'; end if;
      insert into public.audit_logs(actor_id,action,entity,entity_id,after_data) values(p_actor,'VEHICLE_DEACTIVATED','VEHICLE',p_entity_id,after_row);
    when 'task_outcome' then
      select to_jsonb(t) into before_row from public.follow_up_tasks t where id=p_entity_id and (actor_role='ADMIN' or owner_seller_id=p_actor) for update;
      if before_row is null then raise exception 'task not found or not assigned to actor' using errcode='42501'; end if;
      if actor_role not in ('SELLER','ADMIN') then raise exception 'staff role required' using errcode='42501'; end if;
      if p_data->>'outcome' not in ('CONTACTED','CALL_BACK','NO_ANSWER','INVALID_PHONE','LOST_CUSTOMER') then raise exception 'invalid outcome' using errcode='22023'; end if;
      update public.follow_up_tasks set attempts=attempts+1,last_outcome=p_data->>'outcome',status=case when p_data->>'outcome' in ('CONTACTED','INVALID_PHONE','LOST_CUSTOMER') then 'COMPLETED' else 'PENDING' end,due_at=coalesce((p_data->>'callbackAt')::timestamptz,due_at) where id=p_entity_id returning to_jsonb(follow_up_tasks) into after_row;
      if nullif(trim(p_data->>'note'),'') is not null then update public.leads set notes=concat_ws(E'\n',nullif(notes,''),trim(p_data->>'note')) where id=(before_row->>'lead_id')::uuid; end if;
      if p_data->>'outcome'='INVALID_PHONE' then update public.leads set status='INVALID_PHONE' where id=(before_row->>'lead_id')::uuid; end if;
      if p_data->>'outcome'='LOST_CUSTOMER' then update public.leads set status='LOST_CUSTOMER' where id=(before_row->>'lead_id')::uuid; end if;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'TASK_OUTCOME_RECORDED','TASK',p_entity_id,before_row,after_row);
    when 'reassign_lead' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(l) into before_row from public.leads l where id=p_entity_id for update;
      if before_row is null then raise exception 'lead not found' using errcode='P0002'; end if;
      if not exists(select 1 from public.user_profiles where id=(p_data->>'ownerSellerId')::uuid and role='SELLER' and deleted_at is null) then raise exception 'active seller required' using errcode='22023'; end if;
      update public.leads set owner_seller_id=(p_data->>'ownerSellerId')::uuid where id=p_entity_id returning to_jsonb(leads) into after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'LEAD_REASSIGNED','LEAD',p_entity_id,before_row,after_row);
    when 'create_approval' then
      if actor_role <> 'SELLER' then raise exception 'seller role required' using errcode='42501'; end if;
      if p_data->>'type' not in ('DISCOUNT','HOLD_EXTENSION') then raise exception 'invalid approval type' using errcode='22023'; end if;
      if nullif(p_data->>'leadId','') is not null and not exists(select 1 from public.leads where id=(p_data->>'leadId')::uuid and owner_seller_id=p_actor) then raise exception 'lead is not assigned to actor' using errcode='42501'; end if;
      if p_data->>'type'='HOLD_EXTENSION' and (
        nullif(p_data->>'vehicleId','') is null or
        (p_data->>'requestedValue')::numeric < 1 or (p_data->>'requestedValue')::numeric > 168 or
        (p_data->>'requestedValue')::numeric <> trunc((p_data->>'requestedValue')::numeric) or
        not exists(select 1 from public.vehicle_holds where vehicle_id=(p_data->>'vehicleId')::uuid and holder_id=p_actor and status='ACTIVE' and expires_at>now())
      ) then raise exception 'an active owned hold and an integer extension from 1 to 168 hours are required' using errcode='22023'; end if;
      insert into public.approvals(seller_id,lead_id,vehicle_id,approval_type,requested_value,reason,expires_at)
      values(p_actor,nullif(p_data->>'leadId','')::uuid,nullif(p_data->>'vehicleId','')::uuid,p_data->>'type',(p_data->>'requestedValue')::numeric,trim(p_data->>'reason'),now()+interval '7 days') returning id,to_jsonb(approvals) into new_id,after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,after_data) values(p_actor,'APPROVAL_REQUESTED','APPROVAL',new_id,after_row);
    when 'decide_approval' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(a) into before_row from public.approvals a where id=p_entity_id and status='PENDING' and expires_at>now() for update;
      if before_row is null then raise exception 'pending approval not found' using errcode='P0002'; end if;
      if p_data->>'decision' not in ('APPROVED','REJECTED') then raise exception 'invalid decision' using errcode='22023'; end if;
      if p_data->>'decision'='REJECTED' and nullif(trim(p_data->>'reason'),'') is null then raise exception 'rejection reason required' using errcode='22023'; end if;
      update public.approvals set status=p_data->>'decision',decided_by=p_actor,decision_reason=nullif(trim(p_data->>'reason'),'') where id=p_entity_id returning to_jsonb(approvals) into after_row;
      if p_data->>'decision'='APPROVED' and before_row->>'approval_type'='HOLD_EXTENSION' then
        update public.vehicle_holds set expires_at=greatest(expires_at,now())+make_interval(hours => least(168,(before_row->>'requested_value')::integer)) where vehicle_id=(before_row->>'vehicle_id')::uuid and status='ACTIVE';
        if not found then raise exception 'active hold is required for an extension' using errcode='P0001'; end if;
      end if;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'APPROVAL_DECIDED','APPROVAL',p_entity_id,before_row,after_row);
    when 'update_settings' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      for key,value in select * from jsonb_each(p_data) loop
        if key not in ('seller_hold_hours','checkout_hold_minutes','min_deposit_amount','avg_gas_price_per_liter') or jsonb_typeof(value) <> 'number' or (value #>> '{}')::numeric < 0 then raise exception 'invalid setting' using errcode='22023'; end if;
        select to_jsonb(c) into before_row from public.system_configs c where c.key=key for update;
        insert into public.system_configs(key,value,updated_by) values(key,value,p_actor) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by returning to_jsonb(system_configs) into after_row;
        insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'SETTING_UPDATED','SETTING',null,before_row,after_row);
      end loop;
      return jsonb_build_object('updated',true);
    when 'update_staff' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(p) into before_row from public.user_profiles p where id=p_entity_id and role='SELLER' and deleted_at is null for update;
      if before_row is null then raise exception 'seller not found' using errcode='P0002'; end if;
      update public.user_profiles set full_name=coalesce(p_data->>'fullName',full_name),phone=coalesce(p_data->>'phone',phone),department=coalesce(p_data->>'department',department) where id=p_entity_id returning to_jsonb(user_profiles) into after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'STAFF_UPDATED','STAFF',p_entity_id,before_row,after_row);
    when 'promote_to_seller' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      select to_jsonb(p) into before_row from public.user_profiles p where id=p_entity_id and role='CUSTOMER' and deleted_at is null for update;
      if before_row is null then raise exception 'new staff profile not found' using errcode='P0002'; end if;
      update public.user_profiles set role='SELLER',full_name=coalesce(p_data->>'fullName',full_name),phone=coalesce(p_data->>'phone',phone),department=p_data->>'department' where id=p_entity_id returning to_jsonb(user_profiles) into after_row;
      insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data) values(p_actor,'STAFF_CREATED','STAFF',p_entity_id,before_row,after_row);
    when 'deactivate_staff' then
      if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
      if not exists(select 1 from public.user_profiles where id=(p_data->>'replacementSellerId')::uuid and role='SELLER' and deleted_at is null and id<>p_entity_id) then raise exception 'active replacement seller required' using errcode='22023'; end if;
      update public.leads set owner_seller_id=(p_data->>'replacementSellerId')::uuid where owner_seller_id=p_entity_id;
      update public.follow_up_tasks set owner_seller_id=(p_data->>'replacementSellerId')::uuid where owner_seller_id=p_entity_id;
      update public.orders set assigned_seller_id=(p_data->>'replacementSellerId')::uuid where assigned_seller_id=p_entity_id and status not in ('COMPLETED','CANCELLED');
      -- Transfer deposited holds to replacement seller; release only unpaid active holds
      update public.vehicle_holds set holder_id=(p_data->>'replacementSellerId')::uuid where holder_id=p_entity_id and status='ACTIVE' and deposit_received_at is not null;
      for item in select id from public.vehicle_holds where holder_id=p_entity_id and status='ACTIVE' and deposit_received_at is null loop perform public.release_hold(item.id); end loop;
      update public.user_profiles set deleted_at=now() where id=p_entity_id and role='SELLER' and deleted_at is null returning to_jsonb(user_profiles) into after_row;
      if after_row is null then raise exception 'seller not found' using errcode='P0002'; end if;
      insert into public.audit_logs(actor_id,action,entity,entity_id,after_data) values(p_actor,'STAFF_DEACTIVATED','STAFF',p_entity_id,after_row);
    else
      raise exception 'unsupported staff mutation' using errcode='22023';
  end case;
  return coalesce(after_row,jsonb_build_object('id',new_id));
end;
$$;
revoke all on function public.revhub_staff_mutation(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.revhub_staff_mutation(uuid,text,uuid,jsonb) to service_role;
