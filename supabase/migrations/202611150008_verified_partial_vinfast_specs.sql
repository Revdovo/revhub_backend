with facts(name,model_year,patch) as (values
('VinFast Kyo',2026,'{"lengthMm":1999,"widthMm":694,"heightMm":1130,"seatHeightMm":785,"groundClearanceMm":160,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-kyo","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast Viper',2026,'{"lengthMm":1907,"widthMm":692,"heightMm":1135,"wheelbaseMm":1320,"seatHeightMm":780,"groundClearanceMm":138,"frontTire":"90/90-14","rearTire":"110/80-14","physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-viper","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast Evo',2026,'{"curbWeightKg":86,"lengthMm":1856,"widthMm":683,"heightMm":1133,"seatHeightMm":770,"groundClearanceMm":125,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-evo","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast Evo Lite',2026,'{"curbWeightKg":88.5,"lengthMm":1850,"widthMm":675,"heightMm":1130,"wheelbaseMm":1295,"seatHeightMm":770,"groundClearanceMm":125,"frontTire":"90/90-12 (54J K412F or 44J V411)","rearTire":"90/90-12 (54J K412F or 44J V411)","physicalSpecsSourceUrl":"https://static-cms-prod.vinfastauto.com/statics/owner-manual/e-scooter/ESPCNE9BOL003-02-VINFAST_EVO_LITE_VN_ESPC_BOL_OWNER_MANUAL_VIE.pdf","physicalSpecsSourceName":"VinFast"}'::jsonb),
('VinFast Flazz Max',2026,'{"lengthMm":1568,"widthMm":662,"heightMm":1007,"seatHeightMm":750,"groundClearanceMm":130,"physicalSpecsSourceUrl":"https://vinfastauto.com/vn_vi/xe-may-dien-vinfast-flazz-max","physicalSpecsSourceName":"VinFast"}'::jsonb)
)
update public.product_models pm set specs=pm.specs || facts.patch,updated_at=now()
from facts where pm.brand='VinFast' and pm.name=facts.name and pm.model_year=facts.model_year and pm.is_active=true and pm.deleted_at is null;
