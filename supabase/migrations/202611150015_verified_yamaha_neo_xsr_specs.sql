-- Current official Yamaha technical data for NEO's and XSR155 (catalog label XS155R).
update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 1875,
  'widthMm', 695,
  'heightMm', 1120,
  'wheelbaseMm', 1305,
  'seatHeightMm', 795,
  'groundClearanceMm', 135,
  'curbWeightKg', 98,
  'curbWeightOptionsKg', jsonb_build_array(98, 106),
  'frontTire', '110/70-13M/C 48P',
  'rearTire', '130/70-13M/C 63P',
  'physicalSpecsSourceUrl', 'https://www.yamaha-motor.eu/content/dam/yme/language-masters/en/eicma-2025/digital-brochures/2026_EICMA_SC_BROCHURE_EN.pdf',
  'physicalSpecsSourceName', 'Yamaha Motor Europe'
)
where brand = 'Yamaha' and name = 'Yamaha NEOs' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 2007,
  'widthMm', 804,
  'heightMm', 1080,
  'wheelbaseMm', 1330,
  'seatHeightMm', 810,
  'groundClearanceMm', 170,
  'wetWeightKg', 134,
  'fuelTankL', 10.4,
  'frontTire', '110/70-17M/C (54S)',
  'rearTire', '140/70-17M/C (66S)',
  'physicalSpecsSourceUrl', 'https://www.yamaha-motor.co.id/product/xsr-155/',
  'physicalSpecsSourceName', 'Yamaha Motor Indonesia'
)
where brand = 'Yamaha' and name = 'Yamaha XS155R' and model_year = 2025;
