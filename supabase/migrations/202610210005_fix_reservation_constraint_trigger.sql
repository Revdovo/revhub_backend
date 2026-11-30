-- The trigger is attached to two tables whose status columns use different enums.
-- Branch before referencing NEW.status so PostgreSQL never casts hold states as vehicle states.
create or replace function public.assert_vehicle_reservation_consistency()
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
