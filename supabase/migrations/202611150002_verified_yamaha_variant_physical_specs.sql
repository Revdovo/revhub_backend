with facts(name, model_year, patch) as (values
('Yamaha LEXi 155',2026,'{"wetWeightOptionsKg":[116,117,118],"lengthMm":1970,"widthMm":720,"heightMm":1135,"wheelbaseMm":1350,"seatHeightMm":770,"groundClearanceMm":135,"fuelTankL":4.2,"frontTire":"90/90-14M/C 46P","rearTire":"100/90-14M/C 57P","physicalSpecsSourceUrl":"https://www.yamaha-motor.co.id/web_new/product/pdf/Brosur%20-%20LEXi%20LX%20155.pdf","physicalSpecsSourceName":"Yamaha Motor Indonesia"}'::jsonb),
('Yamaha YZF-R15',2026,'{"wetWeightOptionsKg":[137,140],"lengthMm":1990,"widthMm":725,"heightMm":1135,"wheelbaseMm":1325,"seatHeightMm":815,"groundClearanceMm":170,"fuelTankL":11,"frontTire":"100/80-17M/C 52P","rearTire":"140/70-17M/C 66S","physicalSpecsSourceUrl":"https://www.yamaha-motor.co.id/product/all-new-R15-connected//","physicalSpecsSourceName":"Yamaha Motor Indonesia"}'::jsonb),
('Yamaha YZF-R15M',2026,'{"wetWeightOptionsKg":[137,140],"lengthMm":1990,"widthMm":725,"heightMm":1135,"wheelbaseMm":1325,"seatHeightMm":815,"groundClearanceMm":170,"fuelTankL":11,"frontTire":"100/80-17M/C 52P","rearTire":"140/70-17M/C 66S","physicalSpecsSourceUrl":"https://www.yamaha-motor.co.id/product/all-new-R15-connected//","physicalSpecsSourceName":"Yamaha Motor Indonesia"}'::jsonb)
)
update public.product_models pm
set specs=pm.specs || facts.patch,updated_at=now()
from facts
where pm.brand='Yamaha' and pm.name=facts.name and pm.model_year=facts.model_year and pm.is_active=true and pm.deleted_at is null;
