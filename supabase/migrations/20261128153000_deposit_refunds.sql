create table public.deposit_refund_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.user_profiles(id) on delete restrict,
  amount numeric(14,0) not null check (amount > 0),
  reason text not null check (char_length(reason) between 8 and 1000),
  status text not null default 'PENDING' check (status in ('PENDING','PROCESSING','REFUNDED','REJECTED','FAILED')),
  attempt_no smallint not null default 0 check (attempt_no between 0 and 10),
  idempotency_key text,
  provider_refund_id text unique,
  provider_status text,
  failure_reason text,
  reviewed_by uuid references public.user_profiles(id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index deposit_refund_one_active_per_order_idx on public.deposit_refund_requests(order_id) where status in ('PENDING','PROCESSING');
create index deposit_refund_requests_created_idx on public.deposit_refund_requests(status,created_at desc);
create table public.deposit_refund_event_ledger (
  event_id text primary key,
  request_id uuid not null references public.deposit_refund_requests(id) on delete restrict,
  provider_refund_id text,
  outcome text not null,
  created_at timestamptz not null default now()
);
alter table public.deposit_refund_requests enable row level security;
alter table public.deposit_refund_event_ledger enable row level security;
revoke all on public.deposit_refund_requests,public.deposit_refund_event_ledger from public,anon,authenticated;
grant all on public.deposit_refund_requests,public.deposit_refund_event_ledger to service_role;

create or replace function public.request_deposit_refund(p_buyer_id uuid,p_order_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; payment_row public.order_payments; prior public.deposit_refund_requests;
begin
  if char_length(trim(p_reason)) not between 8 and 1000 then raise exception 'refund reason must be 8 to 1000 characters' using errcode='22023'; end if;
  select * into o from public.orders where id=p_order_id and buyer_id=p_buyer_id and deleted_at is null for update;
  if not found then raise exception 'order not found' using errcode='P0002'; end if;
  if o.status <> 'DEPOSITED' then raise exception 'only deposited orders can request a deposit refund' using errcode='23514'; end if;
  select * into payment_row from public.order_payments where order_id=o.id and payment_kind='DEPOSIT' order by created_at desc limit 1;
  if not found or payment_row.provider <> 'stripe' or payment_row.is_demo then raise exception 'verified Stripe deposit is required for refund' using errcode='23514'; end if;
  select * into prior from public.deposit_refund_requests where order_id=o.id and status in ('PENDING','PROCESSING') for update;
  if found then return to_jsonb(prior); end if;
  insert into public.deposit_refund_requests(order_id,buyer_id,amount,reason)
    values(o.id,o.buyer_id,payment_row.amount,trim(p_reason)) returning * into prior;
  insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
    select id,'REFUND_REQUEST','Yêu cầu hoàn cọc mới','Có yêu cầu hoàn cọc cần xử lý.','REFUND',prior.id,'refund:'||prior.id||':requested:admin:'||id
    from public.user_profiles where role='ADMIN' and deleted_at is null;
  return to_jsonb(prior);
end $$;
revoke all on function public.request_deposit_refund(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.request_deposit_refund(uuid,uuid,text) to service_role;

create or replace function public.decide_deposit_refund(p_actor_id uuid,p_request_id uuid,p_decision text,p_reason text default null)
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
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(r.buyer_id,'REFUND_DECISION','Yêu cầu hoàn cọc bị từ chối',trim(p_reason),'ORDER',o.id,'refund:'||r.id||':rejected');
    if o.assigned_seller_id is not null then insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(o.assigned_seller_id,'REFUND_DECISION','Yêu cầu hoàn cọc bị từ chối',trim(p_reason),'ORDER',o.id,'refund:'||r.id||':rejected:seller'); end if;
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
  insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(r.buyer_id,'REFUND_DECISION','Yêu cầu hoàn cọc đang được xử lý','Quản trị viên đã duyệt yêu cầu.','ORDER',o.id,'refund:'||r.id||':processing');
  if o.assigned_seller_id is not null then insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(o.assigned_seller_id,'REFUND_DECISION','Yêu cầu hoàn cọc đang được xử lý','Quản trị viên đã duyệt yêu cầu.','ORDER',o.id,'refund:'||r.id||':processing:seller'); end if;
  return jsonb_build_object('request',to_jsonb(r),'providerSessionId',s.session_id);
end $$;
revoke all on function public.decide_deposit_refund(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.decide_deposit_refund(uuid,uuid,text,text) to service_role;

create or replace function public.record_deposit_refund_result(p_request_id uuid,p_state text,p_provider_refund_id text,p_provider_status text,p_failure_reason text,p_event_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.deposit_refund_requests; o public.orders;
begin
  if p_state not in ('succeeded','pending','failed','canceled') then raise exception 'invalid provider refund state' using errcode='22023'; end if;
  select * into r from public.deposit_refund_requests where id=p_request_id for update;
  if not found then raise exception 'refund request not found' using errcode='P0002'; end if;
  insert into public.deposit_refund_event_ledger(event_id,request_id,provider_refund_id,outcome) values(p_event_id,r.id,p_provider_refund_id,p_state) on conflict(event_id) do nothing;
  if not found then return to_jsonb(r); end if;
  if r.status='REFUNDED' then return to_jsonb(r); end if;
  update public.deposit_refund_requests set provider_refund_id=coalesce(p_provider_refund_id,provider_refund_id),provider_status=p_provider_status,
    status=case p_state when 'succeeded' then 'REFUNDED' when 'pending' then 'PROCESSING' else 'FAILED' end,
    failure_reason=case when p_state in ('failed','canceled') then coalesce(nullif(p_failure_reason,''),p_provider_status) when p_state='pending' then nullif(p_failure_reason,'') else null end,updated_at=now()
    where id=r.id returning * into r;
  if p_state='succeeded' then
    select * into o from public.orders where id=r.order_id for update;
    if o.status='DEPOSITED' then perform public.transition_order(o.id,'CANCELLED'::public.order_status,coalesce(r.reviewed_by,o.buyer_id),'Stripe deposit refund '||coalesce(p_provider_refund_id,'')); end if;
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(r.buyer_id,'REFUND_COMPLETE','Tiền cọc đã được hoàn','Stripe xác nhận hoàn tiền cọc.','ORDER',r.order_id,'refund:'||r.id||':succeeded:customer') on conflict(event_key) do nothing;
    if o.assigned_seller_id is not null then insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key) values(o.assigned_seller_id,'REFUND_COMPLETE','Đã hoàn tiền cọc','Đơn hàng đã được hủy sau khi Stripe xác nhận hoàn tiền.','ORDER',r.order_id,'refund:'||r.id||':succeeded:seller') on conflict(event_key) do nothing; end if;
  end if;
  return to_jsonb(r);
end $$;
revoke all on function public.record_deposit_refund_result(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_deposit_refund_result(uuid,text,text,text,text,text) to service_role;
