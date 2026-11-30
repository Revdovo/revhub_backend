-- Official CFMOTO model specifications. 450SR (standard, not SR-S) and 800MT Touring.
update public.product_models
set specs = specs || jsonb_build_object(
  'curbWeightKg', 170,
  'lengthMm', 1990,
  'widthMm', 715,
  'heightMm', 1165,
  'wheelbaseMm', 1365,
  'seatHeightMm', 795,
  'fuelTankL', 14,
  'frontTire', '110/70 R17',
  'rearTire', '150/60 R17',
  'physicalSpecsSourceUrl', 'https://cn.cfmoto.com/motorcycles/450SR',
  'physicalSpecsSourceName', 'CFMOTO'
)
where brand = 'CFMoto' and name = 'CFMOTO 450SR' and model_year = 2026;

update public.product_models
set specs = specs || jsonb_build_object(
  'lengthMm', 2234,
  'widthMm', 853,
  'heightMm', 1277,
  'wheelbaseMm', 1531,
  'seatHeightMm', 825,
  'groundClearanceMm', 190,
  'fuelTankL', 19,
  'curbWeightKg', 231,
  'frontTire', '110/80 R19',
  'rearTire', '150/70 R17',
  'physicalSpecsSourceUrl', 'https://www.cfmoto.com/content/dam/cfmoto/site/global/product/motorcycle/mt----mult-touring/800mt-touring/documentation/2021_800MT%20brochure_International.pdf',
  'physicalSpecsSourceName', 'CFMOTO'
)
where brand = 'CFMoto' and name = 'CFMOTO 800MT Touring' and model_year = 2026;
