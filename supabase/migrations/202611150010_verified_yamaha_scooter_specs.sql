with facts(name,model_year,patch) as (values
('Yamaha XMAX',2026,'{"curbWeightKg":183,"wetWeightOptionsKg":[183,187],"lengthMm":2180,"widthMm":795,"heightMm":1425,"heightOptionsMm":[1425,1475],"wheelbaseMm":1540,"seatHeightMm":795,"groundClearanceMm":135,"fuelTankL":13,"frontTire":"120/70-15","rearTire":"140/70-14","physicalSpecsSourceUrl":"https://cdn2.yamaha-motor.eu/prod/product-assets/2026/XMAX300A/Factsheets/2026-XMAX300A_en.pdf","physicalSpecsSourceName":"Yamaha Motor Europe"}'::jsonb),
('Yamaha TMAX',2026,'{"curbWeightKg":221,"lengthMm":2195,"widthMm":780,"heightMm":1415,"heightOptionsMm":[1415,1525],"wheelbaseMm":1575,"seatHeightMm":800,"groundClearanceMm":135,"fuelTankL":15,"frontTire":"120/70R15M/C","rearTire":"160/60R15M/C","physicalSpecsSourceUrl":"https://www.yamaha-motor.co.id/product/tmax-tech-max/","physicalSpecsSourceName":"Yamaha Motor Indonesia"}'::jsonb)
)
update public.product_models pm set specs=pm.specs || facts.patch,updated_at=now()
from facts where pm.brand='Yamaha' and pm.name=facts.name and pm.model_year=facts.model_year and pm.is_active=true and pm.deleted_at is null;
