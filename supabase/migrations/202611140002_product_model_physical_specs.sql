-- Expose the vehicle facts used on product pages as typed, queryable columns.
-- The existing JSONB specs object remains the single source of truth so catalog
-- imports and staff edits do not have to maintain duplicate values.
alter table public.product_models
  add column if not exists curb_weight_kg numeric generated always as (
    case
      when coalesce(specs->>'curbWeightKg', specs->>'wetWeightKg') ~ '^[0-9]+([.][0-9]+)?$'
        then coalesce(specs->>'curbWeightKg', specs->>'wetWeightKg')::numeric
      else null
    end
  ) stored,
  add column if not exists length_mm numeric generated always as (
    case when specs->>'lengthMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'lengthMm')::numeric else null end
  ) stored,
  add column if not exists width_mm numeric generated always as (
    case when specs->>'widthMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'widthMm')::numeric else null end
  ) stored,
  add column if not exists height_mm numeric generated always as (
    case when specs->>'heightMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'heightMm')::numeric else null end
  ) stored,
  add column if not exists wheelbase_mm numeric generated always as (
    case when specs->>'wheelbaseMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'wheelbaseMm')::numeric else null end
  ) stored,
  add column if not exists seat_height_mm numeric generated always as (
    case when specs->>'seatHeightMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'seatHeightMm')::numeric else null end
  ) stored,
  add column if not exists ground_clearance_mm numeric generated always as (
    case when specs->>'groundClearanceMm' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'groundClearanceMm')::numeric else null end
  ) stored,
  add column if not exists fuel_tank_l numeric generated always as (
    case when specs->>'fuelTankL' ~ '^[0-9]+([.][0-9]+)?$' then (specs->>'fuelTankL')::numeric else null end
  ) stored,
  add column if not exists front_tire text generated always as (nullif(specs->>'frontTire', '')) stored,
  add column if not exists rear_tire text generated always as (nullif(specs->>'rearTire', '')) stored;
