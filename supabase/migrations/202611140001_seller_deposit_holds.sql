alter table public.vehicle_holds
  add column customer_name text not null default '',
  add column customer_phone text not null default '',
  add column deposit_amount numeric(14,0) not null default 2000000 check (deposit_amount >= 0),
  add column payment_code text,
  add column payment_expires_at timestamptz,
  add column deposit_received_at timestamptz,
  add column deposit_provider_ref text;

create unique index vehicle_holds_deposit_provider_ref_idx
  on public.vehicle_holds(deposit_provider_ref)
  where deposit_provider_ref is not null;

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
    select id, vehicle_id from public.vehicle_holds
    where status='ACTIVE' and deposit_received_at is null and expires_at <= now()
    order by expires_at for update skip locked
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

create or replace function public.release_hold(p_hold_id uuid)
returns public.vehicle_holds
language plpgsql
security definer
set search_path = ''
as $$
declare h public.vehicle_holds;
begin
  select * into h from public.vehicle_holds where id=p_hold_id for update;
  if not found then raise exception 'hold not found' using errcode='P0002'; end if;
  if h.status <> 'ACTIVE' then raise exception 'hold is not active' using errcode='P0001'; end if;
  if h.deposit_received_at is not null then raise exception 'deposit is already received; refund is required before release' using errcode='P0001'; end if;
  update public.vehicle_holds
    set status='RELEASED', released_at=now(), payment_code=null, payment_expires_at=null
    where id=h.id returning * into h;
  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='AVAILABLE' where id=h.vehicle_id and status='RESERVED';
  return h;
end;
$$;

create function public.hold_vehicle_for_customer(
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
    2000000, hold_until, hold_until
  ) returning * into h;

  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='RESERVED' where id=p_vehicle_id;
  return h;
end;
$$;

create function public.extend_hold(p_hold_id uuid, p_actor_id uuid, p_additional_hours integer default 24)
returns public.vehicle_holds
language plpgsql
security definer
set search_path = ''
as $$
declare
  h public.vehicle_holds;
  actor_role public.user_role;
  next_expiry timestamptz;
begin
  if p_additional_hours not in (24, 48, 72) then
    raise exception 'extension must be 24, 48, or 72 hours' using errcode='22023';
  end if;
  select role into actor_role from public.user_profiles where id=p_actor_id and deleted_at is null;
  select * into h from public.vehicle_holds where id=p_hold_id for update;
  if not found then raise exception 'hold not found' using errcode='P0002'; end if;
  if actor_role <> 'ADMIN' and h.holder_id <> p_actor_id then
    raise exception 'not assigned to this hold' using errcode='42501';
  end if;
  if h.status <> 'ACTIVE' or h.expires_at <= now() then
    raise exception 'hold is no longer active' using errcode='P0001';
  end if;

  next_expiry := h.expires_at + make_interval(hours => p_additional_hours);
  if next_expiry > now() + interval '168 hours' then
    raise exception 'hold cannot exceed 168 hours from now' using errcode='22023';
  end if;
  update public.vehicle_holds
    set expires_at=next_expiry, payment_expires_at=next_expiry
    where id=h.id returning * into h;
  return h;
end;
$$;

create table public.hold_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  hold_id uuid not null references public.vehicle_holds(id) on delete restrict,
  provider_ref text not null unique,
  amount numeric(14,0) not null check (amount > 0),
  paid_at timestamptz not null,
  outcome text not null check (outcome in ('ACCEPTED', 'REFUND_REQUIRED')),
  created_at timestamptz not null default now()
);
alter table public.hold_payment_attempts enable row level security;
revoke all on table public.hold_payment_attempts from public, anon, authenticated;
grant all on table public.hold_payment_attempts to service_role;

create function public.reconcile_hold_deposit(
  p_hold_id uuid,
  p_provider_ref text,
  p_amount numeric,
  p_paid_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  h public.vehicle_holds;
  v public.individual_vehicles;
  prior public.hold_payment_attempts;
  decision text := 'REFUND_REQUIRED';
  next_expiry timestamptz;
begin
  if nullif(trim(p_provider_ref), '') is null or p_paid_at is null or p_amount is null or p_amount <= 0 then
    raise exception 'valid payment details are required' using errcode='22023';
  end if;
  if p_paid_at > now() then
    raise exception 'payment timestamp is in the future' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(trim(p_provider_ref), 0));
  select * into prior from public.hold_payment_attempts where provider_ref=trim(p_provider_ref);
  if found then
    if prior.hold_id <> p_hold_id then raise exception 'provider reference is already linked to another hold' using errcode='23505'; end if;
    return jsonb_build_object('outcome', prior.outcome, 'payment', prior);
  end if;

  perform public.expire_holds();
  select * into h from public.vehicle_holds where id=p_hold_id for update;
  if not found then raise exception 'hold not found' using errcode='P0002'; end if;
  select * into v from public.individual_vehicles where id=h.vehicle_id for update;
  if not found then raise exception 'vehicle not found' using errcode='P0002'; end if;

  if p_amount >= h.deposit_amount and h.deposit_received_at is null then
    if h.status='ACTIVE' and v.status='RESERVED' then
      decision := 'ACCEPTED';
    elsif h.status='EXPIRED' and v.status='AVAILABLE'
      and not exists (select 1 from public.vehicle_holds other where other.vehicle_id=h.vehicle_id and other.status='ACTIVE') then
      decision := 'ACCEPTED';
      perform set_config('revhub.allow_vehicle_status', 'on', true);
      update public.individual_vehicles set status='RESERVED' where id=v.id;
      next_expiry := now() + interval '24 hours';
      update public.vehicle_holds set status='ACTIVE', released_at=null, expires_at=next_expiry, payment_expires_at=next_expiry where id=h.id;
    end if;
  end if;

  insert into public.hold_payment_attempts(hold_id,provider_ref,amount,paid_at,outcome)
    values (h.id,trim(p_provider_ref),p_amount,p_paid_at,decision);
  if decision='ACCEPTED' then
    update public.vehicle_holds
      set deposit_received_at=p_paid_at, deposit_provider_ref=trim(p_provider_ref), payment_code=null, payment_expires_at=null
      where id=h.id;
  end if;
  return jsonb_build_object(
    'outcome', decision,
    'policy', 'Late deposits are accepted only if the vehicle remains available; otherwise refund is required.'
  );
end;
$$;

revoke all on function public.hold_vehicle_for_customer(uuid, uuid, interval, text, text, text) from public, anon, authenticated;
revoke all on function public.extend_hold(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.reconcile_hold_deposit(uuid, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.hold_vehicle_for_customer(uuid, uuid, interval, text, text, text) to service_role;
grant execute on function public.extend_hold(uuid, uuid, integer) to service_role;
grant execute on function public.reconcile_hold_deposit(uuid, text, numeric, timestamptz) to service_role;
