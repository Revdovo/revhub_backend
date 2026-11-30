with facts(brand,name,model_year,patch) as (values
('Selex','Selex Camel',2026,'{"lengthMm":2030,"widthMm":770,"heightMm":1080,"wheelbaseMm":1450,"seatHeightMm":750,"groundClearanceMm":130,"frontTire":"90/90-12","rearTire":"120/70-12","bodyWeightWithoutBatteryKg":84,"bodyWeightWithThreeBatteriesKg":105,"physicalSpecsSourceUrl":"https://selex.vn/selex-camel/","physicalSpecsSourceName":"Selex Motors"}'::jsonb),
('Selex','Selex Camel 2',2026,'{"lengthMm":1930,"widthMm":770,"heightMm":1260,"wheelbaseMm":1370,"seatHeightMm":770,"groundClearanceMm":150,"frontTire":"90/90-12 54J","rearTire":"120/70-12 55P","bodyWeightWithoutBatteryKg":90,"bodyWeightWithThreeBatteriesKg":113.4,"physicalSpecsSourceUrl":"https://selex.vn/selex-camel-2-en/","physicalSpecsSourceName":"Selex Motors"}'::jsonb),
('VinFast','VinFast Evo Grand',2026,'{"lengthMm":1856,"widthMm":683,"heightMm":1133,"wheelbaseMm":1295,"seatHeightMm":770,"groundClearanceMm":133,"bodyWeightWithOneBatteryKg":92,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/vinfast-ra-mat-xe-may-dien-evo-grand-voi-2-pin-co-the-thao-roi-di-duoc-toi-262-kmlan-sac","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast','VinFast Evo Grand Lite',2026,'{"lengthMm":1856,"widthMm":683,"heightMm":1133,"wheelbaseMm":1295,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/vinfast-ra-mat-xe-may-dien-evo-grand-voi-2-pin-co-the-thao-roi-di-duoc-toi-262-kmlan-sac","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast','VinFast Feliz II',2026,'{"lengthMm":1920,"widthMm":694,"heightMm":1140,"wheelbaseMm":1320,"groundClearanceMm":134,"frontTire":"90/90-14","rearTire":"110/80-14","physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-feliz-II","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast','VinFast Feliz 2025',2025,'{"wheelbaseMm":1320,"lengthMm":1920,"widthMm":694,"heightMm":1140,"seatHeightMm":780,"groundClearanceMm":141,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/cau-hoi-xe-may-dien?page=5","physicalSpecsSourceName":"VinFast"}'::jsonb)
)
update public.product_models pm
set specs=pm.specs || facts.patch, updated_at=now()
from facts
where pm.brand=facts.brand and pm.name=facts.name and pm.model_year=facts.model_year and pm.is_active=true and pm.deleted_at is null;
