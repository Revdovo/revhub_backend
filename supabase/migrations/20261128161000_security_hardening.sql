revoke all on function public.notify_order_lifecycle() from public,anon,authenticated;
revoke all on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.create_test_ride_request(text,text,uuid,text,text,boolean,uuid) to service_role;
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
