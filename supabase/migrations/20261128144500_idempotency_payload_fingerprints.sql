create table if not exists public.checkout_request_fingerprints (
  buyer_id uuid not null references public.user_profiles(id) on delete cascade,
  idempotency_key text not null,
  request_fingerprint text not null,
  created_at timestamptz not null default now(),
  primary key (buyer_id, idempotency_key)
);
create table if not exists public.test_ride_request_fingerprints (
  idempotency_key uuid primary key,
  request_fingerprint text not null,
  created_at timestamptz not null default now()
);
alter table public.checkout_request_fingerprints enable row level security;
alter table public.test_ride_request_fingerprints enable row level security;
revoke all on public.checkout_request_fingerprints, public.test_ride_request_fingerprints from public, anon, authenticated;
grant all on public.checkout_request_fingerprints, public.test_ride_request_fingerprints to service_role;

alter function public.create_order(uuid,uuid,text,jsonb,jsonb,numeric) rename to create_order_unchecked;
revoke all on function public.create_order_unchecked(uuid,uuid,text,jsonb,jsonb,numeric) from public, anon, authenticated, service_role;
create function public.create_order(
  p_buyer_id uuid, p_variant_id uuid, p_idempotency_key text,
  p_fees_snapshot jsonb default '{}'::jsonb, p_checkout_snapshot jsonb default '{}'::jsonb,
  p_deposit_amount numeric default 0
) returns public.orders language plpgsql security definer set search_path = '' as $$
declare fingerprint text; prior text; result public.orders;
begin
  fingerprint := md5(jsonb_build_object('variant',p_variant_id,'fees',coalesce(p_fees_snapshot,'{}'::jsonb),'checkout',coalesce(p_checkout_snapshot,'{}'::jsonb),'deposit',p_deposit_amount)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_buyer_id::text || ':' || p_idempotency_key,0));
  select request_fingerprint into prior from public.checkout_request_fingerprints where buyer_id=p_buyer_id and idempotency_key=p_idempotency_key;
  if prior is not null and prior <> fingerprint then raise exception 'idempotency key reused with different checkout data' using errcode='23505'; end if;
  insert into public.checkout_request_fingerprints(buyer_id,idempotency_key,request_fingerprint)
    values(p_buyer_id,p_idempotency_key,fingerprint) on conflict(buyer_id,idempotency_key) do nothing;
  result := public.create_order_unchecked(p_buyer_id,p_variant_id,p_idempotency_key,p_fees_snapshot,p_checkout_snapshot,p_deposit_amount);
  return result;
end $$;
revoke all on function public.create_order(uuid,uuid,text,jsonb,jsonb,numeric) from public, anon, authenticated;
grant execute on function public.create_order(uuid,uuid,text,jsonb,jsonb,numeric) to service_role;

alter function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) rename to create_test_ride_request_unchecked;
revoke all on function public.create_test_ride_request_unchecked(text,text,uuid,text,text,boolean,uuid) from public, anon, authenticated, service_role;
create function public.create_test_ride_request(
  p_name text, p_phone text, p_product_model_id uuid, p_showroom text,
  p_time_window text, p_consent boolean, p_idempotency_key uuid
) returns table(request_id uuid, request_status text) language plpgsql security definer set search_path = '' as $$
declare fingerprint text; prior text;
begin
  fingerprint := md5(jsonb_build_object('name',trim(p_name),'phone',trim(p_phone),'product',p_product_model_id,'showroom',nullif(trim(p_showroom),''),'timeWindow',trim(p_time_window),'consent',p_consent)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text,0));
  select request_fingerprint into prior from public.test_ride_request_fingerprints where idempotency_key=p_idempotency_key;
  if prior is not null and prior <> fingerprint then raise exception 'idempotency key reused with different request data' using errcode='23505'; end if;
  insert into public.test_ride_request_fingerprints(idempotency_key,request_fingerprint) values(p_idempotency_key,fingerprint) on conflict(idempotency_key) do nothing;
  return query select * from public.create_test_ride_request_unchecked(p_name,p_phone,p_product_model_id,p_showroom,p_time_window,p_consent,p_idempotency_key);
end $$;
revoke all on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) to service_role;
