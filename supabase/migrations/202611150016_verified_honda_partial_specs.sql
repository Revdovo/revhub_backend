-- Honda Vietnam 2026 leaflets and Honda official ADV350 owner's manual.
update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 110,
  'curbWeightOptionsKg', jsonb_build_array(110, 111),
  'widthMm', 687,
  'widthOptionsMm', jsonb_build_array(686, 687),
  'physicalSpecsSourceUrl', 'https://cdn.honda.com.vn/motorbikes-version-new/November2025/PG8OfohuPvK0pDnZ2aZl.pdf',
  'physicalSpecsSourceName', 'Honda Việt Nam'
)
where brand = 'Honda' and name = 'Honda Air Blade 125' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 113,
  'curbWeightOptionsKg', jsonb_build_array(113, 114),
  'widthMm', 698,
  'widthOptionsMm', jsonb_build_array(698, 714),
  'physicalSpecsSourceUrl', 'https://cdn.honda.com.vn/motorbikes-version-new/November2025/f6n5GoOaDrVYOyLldMM8.pdf',
  'physicalSpecsSourceName', 'Honda Việt Nam'
)
where brand = 'Honda' and name = 'Honda LEAD ABS 125 2026' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'heightMm', 1295,
  'heightOptionsMm', jsonb_build_array(1295, 1430),
  'physicalSpecsSourceUrl', 'https://2rom-prd-data.hondamotopub.com/om/HMEE/ADV350A/2025/ADV350A_32K2LA10_eng_WEB.pdf',
  'physicalSpecsSourceName', 'Honda Motor Europe'
)
where brand = 'Honda' and name = 'Honda ADV350' and model_year = 2026;
