create function public.expire_holds()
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
    where status = 'ACTIVE' and expires_at <= now()
    order by expires_at for update skip locked
  loop
    update public.vehicle_holds set status='EXPIRED', released_at=now() where id=h.id;
    update public.individual_vehicles set status='AVAILABLE' where id=h.vehicle_id and status='RESERVED';
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function public.hold_vehicle(p_vehicle_id uuid, p_holder_id uuid, p_duration interval default null, p_reason text default null)
returns public.vehicle_holds
language plpgsql
security definer
set search_path = ''
as $$
declare v public.individual_vehicles; h public.vehicle_holds; duration interval;
begin
  if p_duration is null then
    select make_interval(hours=>coalesce((value::text::integer),48)) into duration from public.system_configs where key='seller_hold_hours';
    duration := coalesce(duration, interval '48 hours');
  else duration := p_duration; end if;
  if duration <= interval '0' then raise exception 'hold duration must be positive' using errcode='22023'; end if;
  perform public.expire_holds();
  select * into v from public.individual_vehicles where id=p_vehicle_id and deleted_at is null for update;
  if not found then raise exception 'vehicle not found' using errcode='P0002'; end if;
  if v.status <> 'AVAILABLE' then raise exception 'vehicle is not available' using errcode='P0001'; end if;
  insert into public.vehicle_holds(vehicle_id,holder_id,reason,expires_at)
    values (p_vehicle_id,p_holder_id,p_reason,now()+duration) returning * into h;
  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='RESERVED' where id=p_vehicle_id;
  return h;
end;
$$;

create function public.release_hold(p_hold_id uuid)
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
  update public.vehicle_holds set status='RELEASED', released_at=now() where id=h.id returning * into h;
  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='AVAILABLE' where id=h.vehicle_id and status='RESERVED';
  return h;
end;
$$;

create function public.create_order(
  p_buyer_id uuid,
  p_variant_id uuid,
  p_idempotency_key text,
  p_fees_snapshot jsonb default '{}'::jsonb,
  p_checkout_snapshot jsonb default '{}'::jsonb,
  p_deposit_amount numeric default 0
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_order public.orders;
  m public.product_models;
  v public.individual_vehicles;
  o public.orders;
  fees numeric(14,0);
  total numeric(14,0);
  hold_minutes integer;
begin
  if nullif(trim(p_idempotency_key),'') is null then raise exception 'idempotency key required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_buyer_id::text || ':' || p_idempotency_key, 0));
  select * into existing_order from public.orders where buyer_id=p_buyer_id and idempotency_key=p_idempotency_key;
  if found then return existing_order; end if;
  perform public.expire_holds();
  select pm.* into m from public.product_variants pv join public.product_models pm on pm.id=pv.product_model_id
    where pv.id=p_variant_id and pv.deleted_at is null and pm.is_active and pm.deleted_at is null for share of pm;
  if not found then raise exception 'product variant not available' using errcode='P0002'; end if;
  select coalesce(sum(value::text::numeric),0)::numeric(14,0) into fees
    from jsonb_each(coalesce(p_fees_snapshot,'{}'::jsonb));
  total := m.base_price + fees;
  select * into v from public.individual_vehicles
    where variant_id=p_variant_id and status='AVAILABLE' and deleted_at is null
    order by created_at, id for update skip locked limit 1;
  if not found then raise exception 'no available vehicle for variant' using errcode='P0001'; end if;
  select (value #>> '{}')::integer into hold_minutes from public.system_configs where key='checkout_hold_minutes';
  hold_minutes := coalesce(hold_minutes,15);
  insert into public.orders(order_code,buyer_id,idempotency_key,status,total_amount,deposit_amount,checkout_snapshot)
    values ('REV-'||to_char(now(),'YYYY')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
      p_buyer_id,p_idempotency_key,'PENDING',total,p_deposit_amount,coalesce(p_checkout_snapshot,'{}'::jsonb)) returning * into o;
  insert into public.order_items(order_id,vehicle_id,product_name_snapshot,variant_snapshot,base_price,tax_amount,fees_snapshot,total_amount)
    values (o.id,v.id,m.name,jsonb_build_object('variant_id',p_variant_id,'color', (select color from public.product_variants where id=p_variant_id)),m.base_price,
      coalesce((p_fees_snapshot->>'tax')::numeric,0),p_fees_snapshot,total);
  insert into public.order_status_history(order_id,old_status,new_status,actor_id) values(o.id,null,'PENDING',p_buyer_id);
  insert into public.vehicle_holds(vehicle_id,holder_id,reason,expires_at)
    values(v.id,p_buyer_id,'CHECKOUT',now()+make_interval(mins=>hold_minutes));
  perform set_config('revhub.allow_vehicle_status', 'on', true);
  update public.individual_vehicles set status='RESERVED' where id=v.id;
  return o;
exception when unique_violation then
  select * into existing_order from public.orders where buyer_id=p_buyer_id and idempotency_key=p_idempotency_key;
  if found then return existing_order; end if;
  raise;
end;
$$;

create function public.transition_order(p_order_id uuid, p_new_status public.order_status, p_actor_id uuid, p_reason text default null)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare o public.orders; item public.order_items; allowed boolean := false; previous_status public.order_status;
begin
  select * into o from public.orders where id=p_order_id for update;
  if not found then raise exception 'order not found' using errcode='P0002'; end if;
  previous_status := o.status;
  allowed := case o.status
    when 'PENDING' then p_new_status in ('DEPOSITED','CANCELLED')
    when 'DEPOSITED' then p_new_status in ('DOCS_PROCESSING','CANCELLED')
    when 'DOCS_PROCESSING' then p_new_status in ('READY_FOR_HANDOVER','CANCELLED')
    when 'READY_FOR_HANDOVER' then p_new_status in ('COMPLETED','CANCELLED')
    else false end;
  if not allowed then raise exception 'invalid order status transition' using errcode='P0001'; end if;
  if p_new_status='CANCELLED' and nullif(trim(p_reason),'') is null then raise exception 'cancellation reason required' using errcode='22023'; end if;
  select * into item from public.order_items where order_id=o.id and vehicle_id is not null limit 1 for update;
  if p_new_status='COMPLETED' and item.vehicle_id is not null and not exists (
    select 1 from public.vehicle_holds where vehicle_id=item.vehicle_id and status='ACTIVE' and expires_at>now()
  ) then raise exception 'active vehicle hold is required to complete order' using errcode='P0001'; end if;
  update public.orders set status=p_new_status where id=o.id returning * into o;
  insert into public.order_status_history(order_id,old_status,new_status,actor_id,reason)
    values(o.id,previous_status,p_new_status,p_actor_id,p_reason);
  if item.vehicle_id is not null and p_new_status in ('COMPLETED','CANCELLED') then
    update public.vehicle_holds set status=case when p_new_status='COMPLETED' then 'CONVERTED'::public.hold_status else 'RELEASED'::public.hold_status end,
      released_at=now() where vehicle_id=item.vehicle_id and status='ACTIVE';
    perform set_config('revhub.allow_vehicle_status', 'on', true);
    update public.individual_vehicles set status=case when p_new_status='COMPLETED' then 'SOLD'::public.vehicle_status else 'AVAILABLE'::public.vehicle_status end
      where id=item.vehicle_id and status='RESERVED';
  end if;
  return o;
end;
$$;

create function public.guard_individual_vehicle_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='INSERT' then
    if new.status <> 'AVAILABLE' and current_setting('revhub.allow_vehicle_status',true) is distinct from 'on' then
      raise exception 'vehicles must be created as AVAILABLE' using errcode='42501';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status and current_setting('revhub.allow_vehicle_status',true) is distinct from 'on' then
    raise exception 'individual_vehicles.status must be changed through business functions' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger guard_vehicle_status before insert or update of status on public.individual_vehicles
for each row execute function public.guard_individual_vehicle_status();

create function public.assert_vehicle_reservation_consistency()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name='individual_vehicles' then
    if new.status='RESERVED' and exists (
      select 1 from public.individual_vehicles where id=new.id and status='RESERVED'
    ) and not exists (
      select 1 from public.vehicle_holds where vehicle_id=new.id and status='ACTIVE' and expires_at>now()
    ) then
      raise exception 'RESERVED vehicle must have an unexpired ACTIVE hold' using errcode='23514';
    end if;
  elsif tg_table_name='vehicle_holds' then
    if new.status='ACTIVE' and exists (
      select 1 from public.vehicle_holds where id=new.id and status='ACTIVE'
    ) and (
      new.expires_at <= now() or not exists (
        select 1 from public.individual_vehicles where id=new.vehicle_id and status='RESERVED'
      )
    ) then
      raise exception 'ACTIVE hold requires an unexpired hold and RESERVED vehicle' using errcode='23514';
    end if;
  end if;
  return null;
end;
$$;
create constraint trigger vehicle_reserved_requires_active_hold
  after insert or update of status on public.individual_vehicles deferrable initially deferred
  for each row execute function public.assert_vehicle_reservation_consistency();
create constraint trigger active_hold_requires_reserved_vehicle
  after insert or update of status on public.vehicle_holds deferrable initially deferred
  for each row execute function public.assert_vehicle_reservation_consistency();

revoke all on function public.expire_holds() from public, anon, authenticated;
revoke all on function public.hold_vehicle(uuid,uuid,interval,text) from public, anon, authenticated;
revoke all on function public.release_hold(uuid) from public, anon, authenticated;
revoke all on function public.create_order(uuid,uuid,text,jsonb,jsonb,numeric) from public, anon, authenticated;
revoke all on function public.transition_order(uuid,public.order_status,uuid,text) from public, anon, authenticated;
grant execute on function public.expire_holds() to service_role;
grant execute on function public.hold_vehicle(uuid,uuid,interval,text) to service_role;
grant execute on function public.release_hold(uuid) to service_role;
grant execute on function public.create_order(uuid,uuid,text,jsonb,jsonb,numeric) to service_role;
grant execute on function public.transition_order(uuid,public.order_status,uuid,text) to service_role;
