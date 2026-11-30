create table public.checkout_session_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.user_profiles(id) on delete restrict,
  provider text not null check (provider in ('stripe','local')),
  provider_idempotency_key text not null unique,
  status text not null check (status in ('CREATING','READY','EXPIRED')),
  session_id text unique,
  checkout_url text,
  amount numeric(14,0) not null check (amount>0),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index checkout_session_one_creating_per_order_idx on public.checkout_session_attempts(order_id) where status='CREATING';
create index checkout_session_attempts_order_created_idx on public.checkout_session_attempts(order_id,created_at desc);
alter table public.checkout_session_attempts enable row level security;
revoke all on public.checkout_session_attempts from public,anon,authenticated;
grant all on public.checkout_session_attempts to service_role;
insert into public.checkout_session_attempts(order_id,buyer_id,provider,provider_idempotency_key,status,session_id,checkout_url,amount,expires_at)
select order_id,buyer_id,provider,'checkout-legacy:'||order_id::text,case when expires_at>now() then 'READY' else 'EXPIRED' end,session_id,checkout_url,amount,expires_at
from public.checkout_payment_sessions on conflict do nothing;

create or replace function public.claim_checkout_session(p_order_id uuid,p_buyer_id uuid,p_provider text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; a public.checkout_session_attempts;
begin
  if p_provider not in ('stripe','local') then raise exception 'invalid checkout provider' using errcode='22023'; end if;
  select * into o from public.orders where id=p_order_id and buyer_id=p_buyer_id and deleted_at is null for update;
  if not found then raise exception 'order not found' using errcode='P0002'; end if;
  if o.status<>'PENDING' or o.deposit_amount<=0 then raise exception 'order is not awaiting a deposit' using errcode='23514'; end if;
  select * into a from public.checkout_session_attempts where order_id=o.id and status in ('CREATING','READY') order by created_at desc limit 1 for update;
  if found then
    if a.provider<>p_provider then raise exception 'checkout provider changed while an attempt is active' using errcode='23514'; end if;
    if a.status='READY' and a.expires_at>now() then return jsonb_build_object('attempt',to_jsonb(a),'reused',true); end if;
    if a.status='CREATING' and a.expires_at>now() then return jsonb_build_object('attempt',to_jsonb(a),'reused',false); end if;
    update public.checkout_session_attempts set status='EXPIRED',updated_at=now() where id=a.id;
  end if;
  insert into public.checkout_session_attempts(order_id,buyer_id,provider,provider_idempotency_key,status,amount,expires_at)
   values(o.id,p_buyer_id,p_provider,'checkout-attempt:'||gen_random_uuid()::text,'CREATING',o.deposit_amount,now()+interval '31 minutes') returning * into a;
  return jsonb_build_object('attempt',to_jsonb(a),'reused',false);
end $$;
revoke all on function public.claim_checkout_session(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_checkout_session(uuid,uuid,text) to service_role;

create or replace function public.complete_checkout_session_attempt(p_attempt_id uuid,p_buyer_id uuid,p_session_id text,p_url text,p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.checkout_session_attempts; stored public.checkout_payment_sessions;
begin
  select * into a from public.checkout_session_attempts where id=p_attempt_id and buyer_id=p_buyer_id for update;
  if not found then raise exception 'checkout attempt not found' using errcode='P0002'; end if;
  if a.status='READY' then
    if a.session_id<>p_session_id then raise exception 'checkout attempt response mismatch' using errcode='23505'; end if;
    return jsonb_build_object('attempt',to_jsonb(a));
  end if;
  if a.status<>'CREATING' or p_expires_at<=now() then raise exception 'checkout attempt is no longer active' using errcode='23514'; end if;
  select * into stored from public.record_checkout_session(a.order_id,a.buyer_id,a.provider,p_session_id,p_url,a.amount,p_expires_at);
  update public.checkout_session_attempts set status='READY',session_id=stored.session_id,checkout_url=stored.checkout_url,expires_at=stored.expires_at,updated_at=now() where id=a.id returning * into a;
  return jsonb_build_object('attempt',to_jsonb(a));
end $$;
revoke all on function public.complete_checkout_session_attempt(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.complete_checkout_session_attempt(uuid,uuid,text,text,timestamptz) to service_role;
