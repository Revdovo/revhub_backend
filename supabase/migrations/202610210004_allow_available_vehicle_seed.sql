-- Permit catalog fixtures to create inventory in the only safe initial state.
-- RESERVED and SOLD still require the business lifecycle functions.
create or replace function public.guard_individual_vehicle_status()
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
