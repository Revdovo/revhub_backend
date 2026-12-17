-- Align convert_hold_to_order on-the-road fee rules with Decree 10/2022/ND-CP
-- and Circular 60/2023/TT-BTC amended by Circular 71/2025/TT-BTC (effective 2025-07-01).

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
  is_zone_one boolean;
  is_high_reg boolean;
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

  norm_province := trim(regexp_replace(replace(lower(coalesce(p_province, '')), '.', ' '), '\s+', ' ', 'g'));
  is_zone_one := norm_province like '%hồ chí minh%' or norm_province like '%ho chi minh%' or norm_province like '%hcm%'
    or norm_province like '%hà nội%' or norm_province like '%ha noi%' or norm_province = 'hn';
  is_high_reg := is_zone_one
    or norm_province like '%đà nẵng%' or norm_province like '%da nang%'
    or norm_province like '%hải phòng%' or norm_province like '%hai phong%'
    or norm_province like '%cần thơ%' or norm_province like '%can tho%'
    or norm_province like '%huế%' or norm_province like '%hue%'
    or norm_province ~ '(^|\s)(tp|thành phố|thanh pho|thị xã|thi xa)(\s|$)';
  reg_fee := round(pm.base_price * (case when is_high_reg then 0.05 else 0.02 end));
  plate_fee := case
    when is_zone_one and pm.base_price > 40000000 then 4000000
    when is_zone_one and pm.base_price > 15000000 then 2000000
    when is_zone_one then 1000000
    else 150000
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
