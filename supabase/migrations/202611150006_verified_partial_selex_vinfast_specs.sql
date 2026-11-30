with facts(brand,name,model_year,patch) as (values
('Selex','Selex Camel',2026,'{"curbWeightKg":105,"curbWeightOptionsKg":[84,105],"curbWeightNote":"84 kg without battery; 105 kg with 3 batteries","physicalSpecsSourceUrl":"https://selex.vn/selex-camel/"}'::jsonb),
('Selex','Selex Camel 2',2026,'{"curbWeightKg":113.4,"curbWeightOptionsKg":[90,113.4],"curbWeightNote":"90 kg without battery; 113.4 kg with 3 batteries","physicalSpecsSourceUrl":"https://selex.vn/selex-camel-2-en/"}'::jsonb),
('VinFast','VinFast Amio S',2026,'{"lengthMm":1715,"widthMm":690,"heightMm":1050,"wheelbaseMm":1230,"groundClearanceMm":123,"frontTire":"10 x 3.0","rearTire":"10 x 3.0","physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-amio-s"}'::jsonb),
('VinFast','VinFast Feliz II',2026,'{"lengthMm":1920,"widthMm":694,"heightMm":1140,"wheelbaseMm":1320,"groundClearanceMm":134,"frontTire":"90/90-14","rearTire":"110/80-14","physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-feliz-II"}'::jsonb),
('VinFast','VinFast Feliz 2025',2025,'{"lengthMm":1920,"widthMm":694,"heightMm":1140,"wheelbaseMm":1320,"seatHeightMm":780,"groundClearanceMm":141,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/cau-hoi-xe-may-dien?page=5"}'::jsonb)
)
update public.product_models pm set specs=pm.specs || facts.patch, updated_at=now()
from facts where pm.brand=facts.brand and pm.name=facts.name and pm.model_year=facts.model_year and pm.is_active=true and pm.deleted_at is null;
