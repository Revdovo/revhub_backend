-- SYM Vietnam product pages distinguish dry and wet weight; keep dry weight separate.
update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1939,'widthMm',695,'heightMm',1088,'wheelbaseMm',1240,
  'groundClearanceMm',125,'dryWeightKg',103,'seatHeightMm',734,'fuelTankL',3.4,
  'weightType','dry','physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/angel-110-38.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM ANGEL 110' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1920,'widthMm',680,'heightMm',1070,'wheelbaseMm',1230,
  'groundClearanceMm',125,'dryWeightKg',95,'fuelTankL',3.4,
  'frontTire','70/80-17','rearTire','80/80-17','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/angela-50-14.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM Angela 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1880,'widthMm',680,'heightMm',1120,'wheelbaseMm',1294,
  'groundClearanceMm',100,'dryWeightKg',107,'fuelTankL',6.2,
  'frontTire','110/70-12','rearTire','120/70-12','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/attila-50-5.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM Attila 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1920,'widthMm',680,'heightMm',1060,'wheelbaseMm',1225,
  'dryWeightKg',95,'fuelTankL',4,
  'frontTire','70/80-17','rearTire','80/80-17','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/elegant-50-13.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM Elegant 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1940,'widthMm',695,'heightMm',1095,'wheelbaseMm',1240,
  'groundClearanceMm',125,'dryWeightKg',99,'seatHeightMm',745,'fuelTankL',3.4,
  'frontTire','70/80-17','rearTire','80/80-17','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/galaxy-50-banh-mam--29.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM Galaxy 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1780,'widthMm',630,'heightMm',1060,'wheelbaseMm',1250,
  'groundClearanceMm',99,'dryWeightKg',99,'seatHeightMm',725,'fuelTankL',6.5,
  'frontTire','90/90-10','rearTire','100/80-10','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/priti-125-39.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM PRITI 125' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1780,'widthMm',630,'heightMm',1060,'wheelbaseMm',1250,
  'groundClearanceMm',99,'curbWeightKg',93,'seatHeightMm',725,'fuelTankL',6.5,
  'frontTire','90/90-10','rearTire','90/90-10',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/priti-50-35.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM PRITI 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1931,'widthMm',665,'heightMm',1096,'wheelbaseMm',1335,
  'groundClearanceMm',100,'dryWeightKg',100,'fuelTankL',5,
  'frontTire','70/90-14','rearTire','80/90-14','weightType','dry',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/shark-50-32.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM Shark 50' and model_year=2026;

update public.product_models set specs=specs||jsonb_build_object(
  'lengthMm',1855,'widthMm',715,'heightMm',1130,'wheelbaseMm',1305,
  'wetWeightKg',123,'seatHeightMm',780,'fuelTankL',5.7,
  'frontTire','110/70 R12','rearTire','120/70 R12',
  'physicalSpecsSourceUrl','https://www.sym.com.vn/san-pham/tuscany-150-34.html','physicalSpecsSourceName','SYM Vietnam'
) where brand='SYM' and name='SYM TUSCANY 150' and model_year=2026;
