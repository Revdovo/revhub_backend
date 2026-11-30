create table public.checkout_payment_sessions (
  order_id uuid primary key references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.user_profiles(id) on delete restrict,
  provider text not null check (provider in ('stripe','local')),
  session_id text not null unique,
  checkout_url text,
  amount numeric(14,0) not null check (amount > 0),
  currency text not null default 'vnd' check (currency='vnd'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table public.payment_event_ledger (
  event_id text primary key,
  order_id uuid not null references public.orders(id) on delete restrict,
  outcome text not null check (outcome in ('DEPOSIT','CANCEL','BALANCE')),
  created_at timestamptz not null default now()
);
create table public.order_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  payment_kind text not null check (payment_kind in ('DEPOSIT','BALANCE')),
  amount numeric(14,0) not null check (amount > 0),
  provider text not null check (provider in ('stripe','local','dealer')),
  provider_ref text unique,
  idempotency_key text not null unique,
  is_demo boolean not null default false,
  created_by uuid references public.user_profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index order_payments_order_idx on public.order_payments(order_id, created_at);
create unique index appointments_one_scheduled_per_order_idx on public.appointments(order_id) where order_id is not null and status='SCHEDULED';
alter table public.checkout_payment_sessions enable row level security;
alter table public.payment_event_ledger enable row level security;
alter table public.order_payments enable row level security;
revoke all on public.checkout_payment_sessions, public.payment_event_ledger, public.order_payments from anon, authenticated;
grant all on public.checkout_payment_sessions, public.payment_event_ledger, public.order_payments to service_role;

create or replace function public.record_checkout_session(p_order_id uuid,p_buyer_id uuid,p_provider text,p_session_id text,p_url text,p_amount numeric,p_expires_at timestamptz)
returns public.checkout_payment_sessions language plpgsql security definer set search_path='' as $$
declare o public.orders; result public.checkout_payment_sessions; item public.order_items; active_hold public.vehicle_holds;
begin
 select * into o from public.orders where id=p_order_id and buyer_id=p_buyer_id for update;
 if not found or o.status <> 'PENDING' or p_amount <> o.deposit_amount or p_expires_at <= now() then raise exception 'invalid pending checkout' using errcode='23514'; end if;
 insert into public.checkout_payment_sessions(order_id,buyer_id,provider,session_id,checkout_url,amount,expires_at,currency)
 values(p_order_id,p_buyer_id,p_provider,p_session_id,p_url,p_amount,p_expires_at,'vnd')
 on conflict(order_id) do update set provider=excluded.provider,session_id=excluded.session_id,checkout_url=excluded.checkout_url,amount=excluded.amount,expires_at=excluded.expires_at
 returning * into result;
 select * into item from public.order_items where order_id=o.id and vehicle_id is not null limit 1;
 select * into active_hold from public.vehicle_holds where vehicle_id=item.vehicle_id and holder_id=p_buyer_id and status='ACTIVE' and expires_at>now() for update;
 if not found then raise exception 'temporary vehicle hold expired' using errcode='23514'; end if;
 update public.vehicle_holds set expires_at=greatest(expires_at,p_expires_at) where id=active_hold.id;
 return result;
end $$;

create or replace function public.settle_checkout_deposit(p_event_id text,p_order_id uuid,p_session_id text,p_amount numeric,p_currency text,p_demo boolean default false)
returns public.orders language plpgsql security definer set search_path='' as $$
declare o public.orders; s public.checkout_payment_sessions; item public.order_items; h public.vehicle_holds;
begin
 select * into o from public.orders where id=p_order_id for update;
 if not found then raise exception 'order not found' using errcode='P0002'; end if;
 select * into s from public.checkout_payment_sessions where order_id=o.id and session_id=p_session_id for update;
 if not found or s.buyer_id<>o.buyer_id or s.amount<>p_amount or s.currency<>lower(p_currency) or (p_demo and s.provider<>'local') or (not p_demo and s.provider<>'stripe') then raise exception 'payment session mismatch' using errcode='23514'; end if;
 insert into public.payment_event_ledger(event_id,order_id,outcome) values(p_event_id,o.id,'DEPOSIT') on conflict(event_id) do nothing;
 if not found then return o; end if;
 if o.status <> 'PENDING' then raise exception 'order is not awaiting payment' using errcode='23514'; end if;
 select * into item from public.order_items where order_id=o.id and vehicle_id is not null limit 1 for update;
 select * into h from public.vehicle_holds where vehicle_id=item.vehicle_id and holder_id=o.buyer_id and status='ACTIVE' and expires_at>now() for update;
 if not found then raise exception 'vehicle hold expired' using errcode='23514'; end if;
 insert into public.order_payments(order_id,payment_kind,amount,provider,provider_ref,idempotency_key,is_demo)
 values(o.id,'DEPOSIT',p_amount,s.provider,p_session_id,'deposit:'||o.id::text,p_demo);
 update public.orders set status='DEPOSITED' where id=o.id returning * into o;
 update public.vehicle_holds set expires_at=now()+interval '48 hours' where id=h.id;
 insert into public.order_status_history(order_id,old_status,new_status,actor_id,reason) values(o.id,'PENDING','DEPOSITED',o.buyer_id,'Deposit confirmed');
 return o;
end $$;

create or replace function public.cancel_pending_checkout(p_order_id uuid,p_buyer_id uuid,p_event_id text default null)
returns public.orders language plpgsql security definer set search_path='' as $$
declare o public.orders; item public.order_items;
begin
 select * into o from public.orders where id=p_order_id and buyer_id=p_buyer_id for update;
 if not found then raise exception 'order not found' using errcode='P0002'; end if;
 if o.status='CANCELLED' then return o; end if;
 if o.status<>'PENDING' then return o; end if;
 if p_event_id is not null then insert into public.payment_event_ledger(event_id,order_id,outcome) values(p_event_id,o.id,'CANCEL') on conflict(event_id) do nothing; if not found then return o; end if; end if;
 update public.orders set status='CANCELLED' where id=o.id returning * into o;
 select * into item from public.order_items where order_id=o.id and vehicle_id is not null limit 1;
 update public.vehicle_holds set status='RELEASED',released_at=now() where vehicle_id=item.vehicle_id and holder_id=p_buyer_id and status='ACTIVE';
 perform set_config('revhub.allow_vehicle_status','on',true);
 update public.individual_vehicles set status='AVAILABLE' where id=item.vehicle_id and status='RESERVED';
 insert into public.order_status_history(order_id,old_status,new_status,actor_id,reason) values(o.id,'PENDING','CANCELLED',p_buyer_id,'Payment failed or cancelled');
 return o;
end $$;

create or replace function public.schedule_order_appointment(p_order_id uuid,p_buyer_id uuid,p_starts_at timestamptz)
returns public.appointments language plpgsql security definer set search_path='' as $$
declare o public.orders; item public.order_items; appointment public.appointments; hold_expiry timestamptz;
begin
 select * into o from public.orders where id=p_order_id and buyer_id=p_buyer_id for update;
 if not found or o.status<>'DEPOSITED' then raise exception 'order is not ready for appointment' using errcode='23514'; end if;
 select * into item from public.order_items where order_id=o.id and vehicle_id is not null limit 1;
 select expires_at into hold_expiry from public.vehicle_holds where vehicle_id=item.vehicle_id and status='ACTIVE' and expires_at>now() for update;
 if hold_expiry is null or p_starts_at<=now() or p_starts_at>hold_expiry then raise exception 'appointment is outside the active hold' using errcode='23514'; end if;
 insert into public.appointments(order_id,customer_id,appointment_type,starts_at) values(o.id,p_buyer_id,'HANDOVER',p_starts_at)
 on conflict do nothing returning * into appointment;
 if appointment.id is null then select * into appointment from public.appointments where order_id=o.id and status='SCHEDULED' order by created_at desc limit 1; end if;
 return appointment;
end $$;

create or replace function public.record_dealer_balance(p_order_id uuid,p_actor_id uuid,p_idempotency_key text)
returns public.orders language plpgsql security definer set search_path='' as $$
declare o public.orders; amount_due numeric(14,0);
begin
 select * into o from public.orders where id=p_order_id for update;
 if not found then raise exception 'order not found' using errcode='P0002'; end if;
 select coalesce(o.total_amount-o.deposit_amount,0) into amount_due;
 if amount_due<=0 then raise exception 'no remaining balance' using errcode='23514'; end if;
 insert into public.order_payments(order_id,payment_kind,amount,provider,idempotency_key,created_by)
 values(o.id,'BALANCE',amount_due,'dealer',p_idempotency_key,p_actor_id) on conflict(idempotency_key) do nothing;
 if o.status='DOCS_PROCESSING' then return o; end if;
 if o.status<>'DEPOSITED' then raise exception 'order is not ready for balance payment' using errcode='23514'; end if;
 update public.orders set status='DOCS_PROCESSING' where id=o.id returning * into o;
 insert into public.order_status_history(order_id,old_status,new_status,actor_id,reason) values(o.id,'DEPOSITED','DOCS_PROCESSING',p_actor_id,'Dealer balance recorded');
 return o;
end $$;

revoke all on function public.record_checkout_session(uuid,uuid,text,text,text,numeric,timestamptz) from public,anon,authenticated;
revoke all on function public.settle_checkout_deposit(text,uuid,text,numeric,text,boolean) from public,anon,authenticated;
revoke all on function public.cancel_pending_checkout(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.schedule_order_appointment(uuid,uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.record_dealer_balance(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_checkout_session(uuid,uuid,text,text,text,numeric,timestamptz) to service_role;
grant execute on function public.settle_checkout_deposit(text,uuid,text,numeric,text,boolean) to service_role;
grant execute on function public.cancel_pending_checkout(uuid,uuid,text) to service_role;
grant execute on function public.schedule_order_appointment(uuid,uuid,timestamptz) to service_role;
grant execute on function public.record_dealer_balance(uuid,uuid,text) to service_role;
