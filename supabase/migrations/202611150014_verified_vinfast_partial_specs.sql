-- Partial specifications are recorded only where VinFast publishes matching-model data.
update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 92,
  'curbWeightOptionsKg', jsonb_build_array(92, 110),
  'frontTire', '12 inch',
  'rearTire', '12 inch',
  'physicalSpecsSourceUrl', 'https://shop.vinfastauto.com/vn_vi/xe-may-dien-evo-grand.html',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Evo Grand' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 82,
  'curbWeightOptionsKg', jsonb_build_array(82, 100),
  'lengthMm', 1856,
  'widthMm', 683,
  'heightMm', 1133,
  'wheelbaseMm', 1295,
  'seatHeightMm', 770,
  'groundClearanceMm', 133,
  'frontTire', '12 inch',
  'rearTire', '12 inch',
  'physicalSpecsSourceUrl', 'https://shop.vinfastauto.com/on/demandware.static/-/Sites-app_vinfast_vn-Library/default/dw44c8ddc8/Document/Vinfast_EvoGrand_Brochure_FA_2025-07.pdf',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Evo Grand Lite' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 1920,
  'widthMm', 694,
  'heightMm', 1140,
  'seatHeightMm', 780,
  'groundClearanceMm', 141,
  'curbWeightKg', 102,
  'curbWeightOptionsKg', jsonb_build_array(102, 122),
  'physicalSpecsSourceUrl', 'https://vinfastauto.com/vn_vi/cau-hoi-thuong-gap/cau-hoi-xe-may-dien/san-pham/feliz-lite',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Feliz Lite' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 1715,
  'widthMm', 690,
  'heightMm', 1050,
  'seatHeightMm', 750,
  'groundClearanceMm', 123,
  'physicalSpecsSourceUrl', 'https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-amio-S2',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Amio S2' and model_year = 2026;
