update public.product_models
set specs=specs || '{"curbWeightKg":130,"wetWeightOptionsKg":[130,132],"lengthMm":1935,"widthMm":740,"heightMm":1160,"wheelbaseMm":1340,"seatHeightMm":765,"groundClearanceMm":124,"fuelTankL":7.1,"frontTire":"110/70-13 M/C 48P","rearTire":"130/70-13 M/C 63P","physicalSpecsSourceUrl":"https://www.yamaha-motor.co.id/product/all-new-nmax155-connected/","physicalSpecsSourceName":"Yamaha Motor Indonesia"}'::jsonb,updated_at=now()
where brand='Yamaha' and name='Yamaha NMAX' and model_year=2026 and is_active=true and deleted_at is null;
