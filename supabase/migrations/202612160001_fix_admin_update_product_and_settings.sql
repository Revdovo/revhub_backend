-- Fix missing revhub_admin_update_product on remote schema and ambiguous PL/pgSQL variable "key" in update_settings

create or replace function public.revhub_admin_update_product(
  p_actor uuid,
  p_product_id uuid,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role public.user_role;
  before_row jsonb;
  after_row jsonb;
begin
  if p_data is null or (p_data ? 'specs' and jsonb_typeof(p_data->'specs') <> 'object') then
    raise exception 'product specs must be a JSON object' using errcode = '22023';
  end if;

  select role into actor_role
  from public.user_profiles
  where id = p_actor and deleted_at is null;

  if actor_role is distinct from 'ADMIN'::public.user_role then
    raise exception 'active admin required' using errcode = '42501';
  end if;

  select to_jsonb(pm) into before_row
  from public.product_models pm
  where id = p_product_id and deleted_at is null
  for update;

  if before_row is null then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  update public.product_models set
    name = coalesce(p_data->>'name', name),
    name_en = coalesce(p_data->>'nameEn', name_en),
    base_price = coalesce((p_data->>'basePrice')::numeric, base_price),
    description = coalesce(p_data->>'description', description),
    description_en = coalesce(p_data->>'descriptionEn', description_en),
    highlight_reason = coalesce(p_data->>'highlightReason', highlight_reason),
    highlight_reason_en = coalesce(p_data->>'highlightReasonEn', highlight_reason_en),
    specs = case when p_data ? 'specs' then p_data->'specs' else specs end,
    is_active = coalesce((p_data->>'isActive')::boolean, is_active),
    is_new_arrival = coalesce((p_data->>'isNewArrival')::boolean, is_new_arrival),
    is_best_seller = coalesce((p_data->>'isBestSeller')::boolean, is_best_seller),
    updated_at = now()
  where id = p_product_id
  returning to_jsonb(product_models) into after_row;

  insert into public.audit_logs(actor_id, action, entity, entity_id, before_data, after_data)
  values (p_actor, 'PRODUCT_UPDATED', 'PRODUCT', p_product_id, before_row, after_row);

  return after_row;
end;
$$;

revoke all on function public.revhub_admin_update_product(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.revhub_admin_update_product(uuid, uuid, jsonb) to service_role;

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
  cfg_key text;
  cfg_value jsonb;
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
      for cfg_key, cfg_value in select * from jsonb_each(p_data) loop
        if cfg_key not in ('seller_hold_hours','checkout_hold_minutes','min_deposit_amount','avg_gas_price_per_liter') or jsonb_typeof(cfg_value) <> 'number' or (cfg_value #>> '{}')::numeric < 0 then raise exception 'invalid setting' using errcode='22023'; end if;
        select to_jsonb(c) into before_row from public.system_configs c where c.key=cfg_key for update;
        insert into public.system_configs(key,value,updated_by) values(cfg_key,cfg_value,p_actor) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by returning to_jsonb(system_configs) into after_row;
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
