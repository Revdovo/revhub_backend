-- Synthetic catalog cleanup for the pre-release inventory dataset.
-- Preserve valid VIN-shaped values and repair only malformed examples.
update public.individual_vehicles
set vin = 'RVH' || upper(substr(md5(id::text), 1, 14))
where vin !~ '^[A-HJ-NPR-Z0-9]{17}$';

-- Assign deterministic, displayable colors to synthetic variants with blank/unknown color.
with palette(color, ordinal) as (
  values ('Đen', 1), ('Trắng', 2), ('Đỏ', 3), ('Xanh', 4), ('Bạc', 5), ('Xám', 6)
), ranked as (
  select pv.id,
    row_number() over (partition by pv.product_model_id order by pv.created_at, pv.id) as n
  from public.product_variants pv
  cross join lateral (select count(*) from public.individual_vehicles iv where iv.variant_id=pv.id and iv.deleted_at is null and iv.status='AVAILABLE') stock
  where pv.deleted_at is null and stock.count > 0
    and (pv.color is null or btrim(pv.color) = '' or lower(btrim(pv.color)) in ('unknown','n/a','none','màu khác','không rõ'))
), chosen as (
  select ranked.id, palette.color from ranked join palette on palette.ordinal=((ranked.n-1) % 6)+1
)
update public.product_variants pv set color=chosen.color
from chosen where chosen.id=pv.id;

alter table public.individual_vehicles
  add constraint individual_vehicles_vin_format_check
  check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$') not valid;
alter table public.individual_vehicles validate constraint individual_vehicles_vin_format_check;

update public.system_configs set value='30'::jsonb, description='Checkout hold duration; matches Stripe Checkout minimum session lifetime'
where key='checkout_hold_minutes';
