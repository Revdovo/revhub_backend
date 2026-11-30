update public.product_models
set specs=specs || '{"wetWeightKg":100,"lengthMm":1820,"widthMm":684,"heightMm":1155,"groundClearanceMm":127,"fuelTankL":4,"frontTire":"110/70-12 47L","rearTire":"110/70-12 47L","physicalSpecsSourceUrl":"https://yamaha-motor.com.vn/xe/grande-phien-ban-tieu-chuan-mau-moi-nhat-2025-bjjd/","physicalSpecsSourceName":"Yamaha Motor Việt Nam"}'::jsonb,updated_at=now()
where brand='Yamaha' and name='Yamaha Grande' and model_year=2026 and is_active=true and deleted_at is null;
