-- Verified physical specifications from official manufacturer sources.
update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 102,
  'curbWeightOptionsKg', jsonb_build_array(102, 122),
  'frontTire', '90/90-14',
  'rearTire', '120/70-14',
  'physicalSpecsSourceUrl', 'https://shop.vinfastauto.com/vn_vi/xe-may-dien-feliz.html',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Feliz 2025' and model_year = 2025;

update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 105,
  'lengthMm', 1806,
  'widthMm', 678,
  'heightMm', 1132,
  'physicalSpecsSourceUrl', 'https://vinfastauto.com/vn_vi/xe-may-dien-evo-lite-neo',
  'physicalSpecsSourceName', 'VinFast'
)
where brand = 'VinFast' and name = 'VinFast Evo Lite Neo' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 167,
  'lengthMm', 2090,
  'widthMm', 745,
  'heightMm', 1070,
  'wheelbaseMm', 1380,
  'seatHeightMm', 780,
  'groundClearanceMm', 160,
  'fuelTankL', 14,
  'frontTire', '110/70R17M/C (54H)',
  'rearTire', '140/70R17M/C (66H)',
  'physicalSpecsSourceUrl', 'https://cdn2.yamaha-motor.eu/prod/product-assets/2025/MT320/Factsheets/2025-MT320_en-GB.pdf',
  'physicalSpecsSourceName', 'Yamaha Motor Europe'
)
where brand = 'Yamaha' and name = 'Yamaha MT-03' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 189,
  'lengthMm', 2070,
  'widthMm', 725,
  'heightMm', 1160,
  'wheelbaseMm', 1395,
  'seatHeightMm', 830,
  'groundClearanceMm', 135,
  'fuelTankL', 14,
  'frontTire', '120/70ZR17M/C (58W)',
  'rearTire', '180/55ZR17M/C (73W)',
  'physicalSpecsSourceUrl', 'https://cdn2.yamaha-motor.eu/prod/product-assets/2026/YZF700R7/Factsheets/2026-YZF700R7_en.pdf',
  'physicalSpecsSourceName', 'Yamaha Motor Europe'
)
where brand = 'Yamaha' and name = 'Yamaha YZF-R7' and model_year = 2026;
