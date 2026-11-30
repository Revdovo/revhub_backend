-- Official Yamaha Europe MT-10 technical factsheets.
update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 2100,
  'widthMm', 800,
  'heightMm', 1165,
  'wheelbaseMm', 1405,
  'seatHeightMm', 835,
  'groundClearanceMm', 135,
  'curbWeightKg', 212,
  'fuelTankL', 17,
  'frontTire', '120/70 ZR17M/C (58W)',
  'rearTire', '190/55 ZR17M/C (75W)',
  'physicalSpecsSourceUrl', 'https://cdn2.yamaha-motor.eu/prod/product-assets/2023/MT10/Factsheets/2023-MT10_en-GB.pdf',
  'physicalSpecsSourceName', 'Yamaha Motor Europe'
)
where brand = 'Yamaha' and name = 'Yamaha MT-10' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 2100,
  'widthMm', 800,
  'heightMm', 1165,
  'wheelbaseMm', 1405,
  'seatHeightMm', 835,
  'groundClearanceMm', 135,
  'curbWeightKg', 214,
  'fuelTankL', 17,
  'frontTire', '120/70 ZR17M/C (58W)',
  'rearTire', '190/55 ZR17M/C (75W)',
  'physicalSpecsSourceUrl', 'https://cdn2.yamaha-motor.eu/prod/product-assets/2023/MT10DX/Factsheets/2023-MT10DX-_en-GB.pdf',
  'physicalSpecsSourceName', 'Yamaha Motor Europe'
)
where brand = 'Yamaha' and name = 'Yamaha MT-10 SP' and model_year = 2026;
