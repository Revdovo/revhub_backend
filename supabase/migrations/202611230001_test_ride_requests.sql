create table if not exists public.test_ride_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references auth.users(id) on delete set null,
  contact_name text not null check (char_length(contact_name) between 2 and 120),
  contact_phone text not null check (char_length(contact_phone) between 8 and 32),
  product_model_id uuid references public.product_models(id) on delete set null,
  preferred_showroom text check (preferred_showroom is null or char_length(preferred_showroom) <= 160),
  preferred_time_window text not null check (char_length(preferred_time_window) between 3 and 160),
  consented_at timestamptz not null default now(),
  idempotency_key uuid not null unique,
  status text not null default 'PENDING' check (status in ('PENDING','CONTACTED','CLOSED')),
  staff_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists test_ride_requests_status_created_idx on public.test_ride_requests(status, created_at desc);
alter table public.test_ride_requests enable row level security;
revoke all on public.test_ride_requests from anon, authenticated;

create or replace function public.create_test_ride_request(
  p_name text, p_phone text, p_product_model_id uuid, p_showroom text,
  p_time_window text, p_consent boolean, p_idempotency_key uuid
) returns table(request_id uuid, request_status text)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not p_consent or char_length(trim(p_name)) not between 2 and 120
    or char_length(trim(p_phone)) not between 8 and 32
    or char_length(trim(p_time_window)) not between 3 and 160
    or (p_showroom is not null and char_length(trim(p_showroom)) > 160) then
    raise exception 'invalid test ride request';
  end if;
  if p_product_model_id is not null and not exists (
    select 1 from public.product_models where id = p_product_model_id and is_active = true and deleted_at is null
  ) then raise exception 'invalid product'; end if;
  insert into public.test_ride_requests(contact_name, contact_phone, product_model_id, preferred_showroom, preferred_time_window, idempotency_key)
  values(trim(p_name), trim(p_phone), p_product_model_id, nullif(trim(p_showroom), ''), trim(p_time_window), p_idempotency_key)
  on conflict(idempotency_key) do update set idempotency_key = excluded.idempotency_key
  returning id, status into v_id, request_status;
  request_id := v_id;
  return next;
end $$;
revoke all on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) from public, anon, authenticated;
grant execute on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) to service_role;

create or replace function public.staff_update_test_ride_request(p_actor uuid, p_request_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_role public.user_role; v_before jsonb; v_after jsonb;
begin
  select role into v_role from public.user_profiles where id=p_actor and deleted_at is null;
  if v_role not in ('SELLER','ADMIN') then raise exception 'staff role required' using errcode='42501'; end if;
  if p_status not in ('CONTACTED','CLOSED') then raise exception 'invalid request status' using errcode='22023'; end if;
  select to_jsonb(r) into v_before from public.test_ride_requests r where id=p_request_id for update;
  if v_before is null or v_before->>'status'='CLOSED' then raise exception 'request not found or closed' using errcode='P0002'; end if;
  if v_before->>'status'='CONTACTED' and p_status='CONTACTED' then raise exception 'request already contacted' using errcode='23505'; end if;
  update public.test_ride_requests set status=p_status, staff_note=coalesce(nullif(trim(p_note),''),staff_note), updated_at=now()
  where id=p_request_id returning to_jsonb(test_ride_requests) into v_after;
  insert into public.audit_logs(actor_id,action,entity,entity_id,before_data,after_data)
  values(p_actor,'TEST_RIDE_REQUEST_UPDATED','TEST_RIDE_REQUEST',p_request_id,v_before,v_after);
  return jsonb_build_object('id',p_request_id,'status',p_status,'updated_at',v_after->>'updated_at');
end $$;
revoke all on function public.staff_update_test_ride_request(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.staff_update_test_ride_request(uuid,uuid,text,text) to service_role;
