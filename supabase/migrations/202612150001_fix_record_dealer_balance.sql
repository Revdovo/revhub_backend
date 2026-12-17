-- Fix record_dealer_balance so walk-in orders converted from holds (status = 'CONVERTED')
-- and orders without a pre-scheduled appointment at counter can settle remaining balance.
-- Also fix PL/pgSQL variable shadowing between vehicle_id and vehicle_holds.vehicle_id.
create or replace function public.record_dealer_balance(
  p_order_id uuid,
  p_actor_id uuid,
  p_idempotency_key text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  amount_due numeric(14,0);
  v_vehicle_id uuid;
  v_is_walkin boolean;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if o.status = 'DOCS_PROCESSING' then
    return o;
  end if;

  if o.status <> 'DEPOSITED' then
    raise exception 'order is not ready for balance payment' using errcode = '23514';
  end if;

  select oi.vehicle_id
    into v_vehicle_id
    from public.order_items oi
   where oi.order_id = o.id
     and oi.vehicle_id is not null
   limit 1;

  if v_vehicle_id is null then
    raise exception 'order vehicle not found' using errcode = '23514';
  end if;

  v_is_walkin := coalesce(o.checkout_snapshot ? 'sourceHoldId', false);

  if not v_is_walkin and not exists (
    select 1
      from public.appointments a
     where a.order_id = o.id
       and a.status = 'SCHEDULED'
  ) then
    raise exception 'appointment must be scheduled before dealership payment' using errcode = '23514';
  end if;

  if not exists (
    select 1
      from public.individual_vehicles v
     where v.id = v_vehicle_id
       and v.status = 'RESERVED'
  ) then
    raise exception 'vehicle is no longer reserved for this order' using errcode = '23514';
  end if;

  amount_due := o.total_amount - o.deposit_amount;
  if amount_due <= 0 then
    raise exception 'no remaining balance' using errcode = '23514';
  end if;

  insert into public.order_payments(order_id, payment_kind, amount, provider, idempotency_key, created_by)
  values (o.id, 'BALANCE', amount_due, 'dealer', p_idempotency_key, p_actor_id)
  on conflict (idempotency_key) do nothing;

  update public.orders
     set status = 'DOCS_PROCESSING'
   where id = o.id
  returning * into o;

  insert into public.order_status_history(order_id, old_status, new_status, actor_id, reason)
  values (o.id, 'DEPOSITED', 'DOCS_PROCESSING', p_actor_id, 'Dealer balance recorded');

  return o;
end;
$$;

revoke all on function public.record_dealer_balance(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.record_dealer_balance(uuid, uuid, text) to service_role;
