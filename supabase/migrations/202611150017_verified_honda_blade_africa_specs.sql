-- Matching Honda Vietnam model-year technical pages.
update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 98,
  'curbWeightOptionsKg', jsonb_build_array(98, 99),
  'physicalSpecsSourceUrl', 'https://www.honda.com.vn/xe-may/san-pham/blade?version=25',
  'physicalSpecsSourceName', 'Honda Việt Nam'
)
where brand = 'Honda' and name = 'Honda Blade' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'seatHeightMm', 850,
  'seatHeightOptionsMm', jsonb_build_array(850, 870),
  'physicalSpecsSourceUrl', 'https://www.honda.com.vn/xe-may/san-pham/africa-twin-2026-ban-tieu-chuan',
  'physicalSpecsSourceName', 'Honda Việt Nam'
)
where brand = 'Honda' and name = 'Honda Africa Twin 2026' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'seatHeightMm', 835,
  'seatHeightOptionsMm', jsonb_build_array(835, 855),
  'physicalSpecsSourceUrl', 'https://www.honda.com.vn/xe-may/san-pham/africa-twin-2026-ban-adventure-sports',
  'physicalSpecsSourceName', 'Honda Việt Nam'
)
where brand = 'Honda' and name = 'Honda Africa Twin Adventure Sports 2026' and model_year = 2026;
