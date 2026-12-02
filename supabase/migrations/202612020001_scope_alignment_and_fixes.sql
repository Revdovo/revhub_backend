-- Scope alignment, workflow closure, and bug fixes (Phase 1 & 2)

-- 1. Fix decide_deposit_refund notification idempotency on retry (prevents 23505 unique_violation)
create or replace function public.decide_deposit_refund(p_actor_id uuid, p_request_id uuid, p_decision text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_role public.user_role; r public.deposit_refund_requests; o public.orders; s public.checkout_payment_sessions;
begin
  select role into actor_role from public.user_profiles where id=p_actor_id and deleted_at is null;
  if actor_role <> 'ADMIN' then raise exception 'admin role required' using errcode='42501'; end if;
  if p_decision not in ('APPROVED','REJECTED') then raise exception 'invalid refund decision' using errcode='22023'; end if;
  if p_decision='REJECTED' and char_length(trim(coalesce(p_reason,''))) < 3 then raise exception 'rejection reason is required' using errcode='22023'; end if;
  select * into r from public.deposit_refund_requests where id=p_request_id for update;
  if not found then raise exception 'refund request not found' using errcode='P0002'; end if;
  select * into o from public.orders where id=r.order_id for update;
  if p_decision='REJECTED' then
    if r.status='REJECTED' then return jsonb_build_object('request',to_jsonb(r),'providerSessionId',null); end if;
    if r.status <> 'PENDING' then raise exception 'refund can no longer be rejected' using errcode='23514'; end if;
    update public.deposit_refund_requests set status='REJECTED',failure_reason=trim(p_reason),reviewed_by=p_actor_id,reviewed_at=now(),updated_at=now() where id=r.id returning * into r;
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
      values(r.buyer_id,'REFUND_DECISION','Yêu cầu hoàn cọc bị từ chối',trim(p_reason),'ORDER',o.id,'refund:'||r.id||':rejected')
      on conflict(event_key) do nothing;
    if o.assigned_seller_id is not null then
      insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
        values(o.assigned_seller_id,'REFUND_DECISION','Yêu cầu hoàn cọc bị từ chối',trim(p_reason),'ORDER',o.id,'refund:'||r.id||':rejected:seller')
        on conflict(event_key) do nothing;
    end if;
    return jsonb_build_object('request',to_jsonb(r),'providerSessionId',null);
  end if;
  if r.status='REFUNDED' then return jsonb_build_object('request',to_jsonb(r),'providerSessionId',null); end if;
  if r.status not in ('PENDING','PROCESSING','FAILED') or o.status <> 'DEPOSITED' then raise exception 'order or refund request is not eligible' using errcode='23514'; end if;
  select * into s from public.checkout_payment_sessions where order_id=o.id and provider='stripe';
  if not found then raise exception 'Stripe checkout session not found' using errcode='23514'; end if;
  if r.status='FAILED' then
    if r.provider_status not in ('failed','canceled') then raise exception 'refund provider outcome must be reconciled before retry' using errcode='23514'; end if;
    update public.deposit_refund_requests set status='PROCESSING',attempt_no=attempt_no+1,idempotency_key='stripe-refund:'||r.id::text||':'||(attempt_no+1)::text,reviewed_by=p_actor_id,reviewed_at=now(),failure_reason=null,updated_at=now() where id=r.id returning * into r;
  elsif r.status='PENDING' then
    update public.deposit_refund_requests set status='PROCESSING',attempt_no=1,idempotency_key='stripe-refund:'||r.id::text||':1',reviewed_by=p_actor_id,reviewed_at=now(),failure_reason=null,updated_at=now() where id=r.id returning * into r;
  else
    update public.deposit_refund_requests set status='PROCESSING',reviewed_by=p_actor_id,reviewed_at=coalesce(reviewed_at,now()),failure_reason=null,updated_at=now() where id=r.id returning * into r;
  end if;
  insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
    values(r.buyer_id,'REFUND_DECISION','Yêu cầu hoàn cọc đang được xử lý','Quản trị viên đã duyệt yêu cầu.','ORDER',o.id,'refund:'||r.id||':processing')
    on conflict(event_key) do nothing;
  if o.assigned_seller_id is not null then
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
      values(o.assigned_seller_id,'REFUND_DECISION','Yêu cầu hoàn cọc đang được xử lý','Quản trị viên đã duyệt yêu cầu.','ORDER',o.id,'refund:'||r.id||':processing:seller')
      on conflict(event_key) do nothing;
  end if;
  return jsonb_build_object('request',to_jsonb(r),'providerSessionId',s.session_id);
end $$;

-- 2. Fix expire_holds so vehicles in DOCS_PROCESSING or READY_FOR_HANDOVER do not expire mid-paperwork
create or replace function public.expire_holds()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare h record; n integer := 0;
begin
  perform set_config('revhub.allow_vehicle_status', 'on', true);
  for h in
    select vh.id, vh.vehicle_id from public.vehicle_holds vh
    where vh.status = 'ACTIVE'
      and vh.deposit_received_at is null
      and vh.expires_at <= now()
      and not exists (
        select 1
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where oi.vehicle_id = vh.vehicle_id
          and o.deleted_at is null
          and o.status in ('DOCS_PROCESSING', 'READY_FOR_HANDOVER')
      )
    order by vh.expires_at for update skip locked
  loop
    update public.vehicle_holds
      set status='EXPIRED', released_at=now(), payment_code=null, payment_expires_at=null
      where id=h.id;
    update public.individual_vehicles set status='AVAILABLE' where id=h.vehicle_id and status='RESERVED';
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 3. Fix hold_vehicle_for_customer to read min_deposit_amount from system_configs
create or replace function public.hold_vehicle_for_customer(
  p_vehicle_id uuid,
  p_holder_id uuid,
  p_duration interval,
  p_reason text,
  p_customer_name text,
  p_customer_phone text
)
returns public.vehicle_holds
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.individual_vehicles;
  h public.vehicle_holds;
  hold_until timestamptz;
  configured_deposit numeric(14,0);
begin
  if nullif(trim(p_customer_name), '') is null then
    raise exception 'customer name is required' using errcode='22023';
  end if;
  if nullif(trim(p_customer_phone), '') is null then
    raise exception 'customer phone is required' using errcode='22023';
  end if;
  if p_duration not in (interval '24 hours', interval '48 hours', interval '72 hours') then
    raise exception 'hold duration must be 24, 48, or 72 hours' using errcode='22023';
  end if;

  select coalesce(nullif((value #>> '{}')::numeric, 0), 2000000) into configured_deposit
  from public.system_configs where key = 'min_deposit_amount';
  if configured_deposit is null or configured_deposit <= 0 then
    configured_deposit := 2000000;
  end if;

  perform public.expire_holds();
  select * into v from public.individual_vehicles
    where id=p_vehicle_id and deleted_at is null for update;
  if not found then raise exception 'vehicle not found' using errcode='P0002'; end if;
  if v.status <> 'AVAILABLE' then raise exception 'vehicle is no longer available' using errcode='P0001'; end if;

  hold_until := now() + p_duration;
  insert into public.vehicle_holds(
    vehicle_id, holder_id, reason, customer_name, customer_phone,
    deposit_amount, expires_at, payment_expires_at
  ) values (
    p_vehicle_id, p_holder_id, nullif(trim(p_reason), ''), trim(p_customer_name), trim(p_customer_phone),
    configured_deposit, hold_until, hold_until
  ) returning * into h;

  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='RESERVED' where id=p_vehicle_id;
  return h;
end;
$$;

-- 4. Convert an active showroom walk-in hold into a DEPOSITED order (closes UC-04 -> UC-05)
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

  -- Idempotency: return existing order if already converted for this hold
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

  insert into public.order_items(
    order_id, vehicle_id, product_id, product_name_snapshot,
    variant_snapshot, quantity, base_price, tax_amount, fees_snapshot, total_amount
  ) values (
    new_order.id, v.id, pm.id, pm.name,
    jsonb_build_object('color', pv.color, 'variantId', pv.id), 1, pm.base_price, reg_fee, fees, total_amt
  );

  insert into public.order_payments(
    order_id, payment_kind, amount, provider, idempotency_key, created_by
  ) values (
    new_order.id, 'DEPOSIT', h.deposit_amount, 'dealer', 'deposit:' || new_order.id::text, p_actor_id
  ) on conflict(idempotency_key) do nothing;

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

-- 5. Keep product_models.rating and product_models.reviews_count in sync with reviews
create or replace function public.sync_product_model_review_stats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare target_model_id uuid;
begin
  target_model_id := coalesce(new.product_model_id, old.product_model_id);
  if target_model_id is not null then
    update public.product_models pm
    set
      reviews_count = coalesce(stats.cnt, 0),
      rating = coalesce(stats.avg_rating, 0)
    from (
      select
        count(*)::integer as cnt,
        round(avg((rating_fuel + rating_comfort) / 2.0)::numeric, 1) as avg_rating
      from public.reviews
      where product_model_id = target_model_id
    ) stats
    where pm.id = target_model_id;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_sync_product_model_review_stats on public.reviews;
create trigger trg_sync_product_model_review_stats
  after insert or update or delete on public.reviews
  for each row execute function public.sync_product_model_review_stats();
