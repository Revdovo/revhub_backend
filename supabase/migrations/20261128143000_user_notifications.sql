create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.user_profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  entity_type text,
  entity_id uuid,
  event_key text not null unique,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists user_notifications_recipient_created_idx on public.user_notifications(recipient_id, created_at desc);
alter table public.user_notifications enable row level security;
drop policy if exists user_notifications_select_own on public.user_notifications;
create policy user_notifications_select_own on public.user_notifications for select to authenticated using (recipient_id = auth.uid());
drop policy if exists user_notifications_update_own on public.user_notifications;
create policy user_notifications_update_own on public.user_notifications for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
revoke all on public.user_notifications from anon, authenticated;
grant select on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;
grant all on public.user_notifications to service_role;

create or replace function public.notify_order_lifecycle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare seller_id uuid;
begin
  if tg_op = 'INSERT' then
    select assigned_seller_id into seller_id from public.orders where id = new.id;
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
    values (new.buyer_id,'ORDER_CREATED','Đơn hàng đã được tạo','Đơn hàng của bạn đã được ghi nhận.','ORDER',new.id,'order:'||new.id||':created') on conflict(event_key) do nothing;
    if seller_id is not null then
      insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
      values (seller_id,'ORDER_ASSIGNED','Đơn hàng mới','Bạn được phân công xử lý đơn hàng.','ORDER',new.id,'order:'||new.id||':assigned:'||seller_id) on conflict(event_key) do nothing;
    end if;
  elsif new.status is distinct from old.status then
    select assigned_seller_id into seller_id from public.orders where id = new.id;
    insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
    values (new.buyer_id,'ORDER_STATUS','Trạng thái đơn hàng đã thay đổi',new.status::text,'ORDER',new.id,'order:'||new.id||':status:'||new.status::text) on conflict(event_key) do nothing;
    if seller_id is not null then
      insert into public.user_notifications(recipient_id,type,title,body,entity_type,entity_id,event_key)
      values (seller_id,'ORDER_STATUS','Trạng thái đơn hàng đã thay đổi',new.status::text,'ORDER',new.id,'order:'||new.id||':status:'||new.status::text||':seller:'||seller_id) on conflict(event_key) do nothing;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.notify_order_lifecycle() from public,anon,authenticated;
drop trigger if exists orders_notify_lifecycle on public.orders;
create trigger orders_notify_lifecycle after insert or update of status on public.orders for each row execute function public.notify_order_lifecycle();
