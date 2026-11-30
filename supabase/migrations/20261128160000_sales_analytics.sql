create index if not exists order_payments_created_kind_idx on public.order_payments(created_at,order_id,payment_kind);
create index if not exists order_status_history_completion_idx on public.order_status_history(created_at,order_id) where new_status='COMPLETED';
create index if not exists lead_orders_created_idx on public.lead_orders(created_at,order_id,lead_id);
create index if not exists follow_up_tasks_updated_status_idx on public.follow_up_tasks(updated_at,owner_seller_id) where status='COMPLETED';

create or replace function public.sales_analytics(p_actor_id uuid,p_window_days integer,p_seller_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_role public.user_role; scope_seller uuid; since_at timestamptz; lifecycle jsonb; result jsonb;
begin
  if p_window_days not in (7,30,90) then raise exception 'window must be 7, 30 or 90 days' using errcode='22023'; end if;
  select role into actor_role from public.user_profiles where id=p_actor_id and deleted_at is null;
  if actor_role is null then raise exception 'active user required' using errcode='42501'; end if;
  if actor_role='SELLER' then
    if p_seller_id is not null and p_seller_id<>p_actor_id then raise exception 'seller can only view own metrics' using errcode='42501'; end if;
    scope_seller:=p_actor_id;
  elsif actor_role='ADMIN' then
    scope_seller:=p_seller_id;
    if scope_seller is not null and not exists(select 1 from public.user_profiles where id=scope_seller and role='SELLER' and deleted_at is null) then raise exception 'seller not found' using errcode='P0002'; end if;
  else raise exception 'staff role required' using errcode='42501'; end if;
  since_at:=now()-make_interval(days=>p_window_days);
  select coalesce(jsonb_object_agg(status::text,count), '{}'::jsonb) into lifecycle from (
    select o.status,count(*) as count from public.orders o where o.deleted_at is null and o.created_at>=since_at and (scope_seller is null or o.assigned_seller_id=scope_seller) group by o.status
  ) s;
  select jsonb_build_object(
    'windowDays',p_window_days,'from',since_at,'to',now(),'attribution','current_assignee',
    'ordersCreated',(select count(*) from public.orders o where o.created_at>=since_at and o.deleted_at is null and (scope_seller is null or o.assigned_seller_id=scope_seller)),
    'orderLifecycle',lifecycle,
    'depositAmount',(select coalesce(sum(p.amount),0) from public.order_payments p join public.orders o on o.id=p.order_id where p.payment_kind='DEPOSIT' and p.created_at>=since_at and o.deleted_at is null and (scope_seller is null or o.assigned_seller_id=scope_seller)),
    'dealerBalanceAmount',(select coalesce(sum(p.amount),0) from public.order_payments p join public.orders o on o.id=p.order_id where p.payment_kind='BALANCE' and p.created_at>=since_at and o.deleted_at is null and (scope_seller is null or o.assigned_seller_id=scope_seller)),
    'completedHandovers',(select count(*) from public.order_status_history h join public.orders o on o.id=h.order_id where h.new_status='COMPLETED' and h.created_at>=since_at and o.deleted_at is null and (scope_seller is null or o.assigned_seller_id=scope_seller)),
    'linkedLeadOrders',(select count(distinct lo.order_id) from public.lead_orders lo join public.leads l on l.id=lo.lead_id join public.orders o on o.id=lo.order_id where lo.created_at>=since_at and o.deleted_at is null and (scope_seller is null or l.owner_seller_id=scope_seller)),
    'tasksCompleted',(select count(*) from public.follow_up_tasks t where t.status='COMPLETED' and t.updated_at>=since_at and (scope_seller is null or t.owner_seller_id=scope_seller)),
    'tasksDue',(select count(*) from public.follow_up_tasks t where t.status='PENDING' and t.due_at>=since_at and t.due_at<=now() and (scope_seller is null or t.owner_seller_id=scope_seller)),
    'tasksOverdue',(select count(*) from public.follow_up_tasks t where t.status='PENDING' and t.due_at<now() and (scope_seller is null or t.owner_seller_id=scope_seller))
  ) into result;
  return result;
end $$;
revoke all on function public.sales_analytics(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.sales_analytics(uuid,integer,uuid) to service_role;
