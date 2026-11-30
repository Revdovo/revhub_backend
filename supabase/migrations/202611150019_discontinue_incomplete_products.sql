-- Hide active product models from sales when more than two required physical specifications are missing.
-- Electric models do not require a fuel tank capacity.
update public.product_models pm
set is_active = false,
    updated_at = now()
where pm.is_active = true
  and pm.deleted_at is null
  and (
    (case when coalesce(nullif(btrim(pm.specs->>'curbWeightKg'), ''), nullif(btrim(pm.specs->>'wetWeightKg'), '')) is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'lengthMm'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'widthMm'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'heightMm'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'wheelbaseMm'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'seatHeightMm'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'groundClearanceMm'), '') is null then 1 else 0 end)
    + (case when pm.category = 'ELECTRIC' then 0 when nullif(btrim(pm.specs->>'fuelTankL'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'frontTire'), '') is null then 1 else 0 end)
    + (case when nullif(btrim(pm.specs->>'rearTire'), '') is null then 1 else 0 end)
  ) > 2;
