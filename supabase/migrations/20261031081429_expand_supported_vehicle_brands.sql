alter table public.product_models
  drop constraint if exists product_models_brand_check;

alter table public.product_models
  add constraint product_models_brand_check
  check (brand = any (array[
    'Honda', 'Yamaha', 'Suzuki', 'Vespa', 'VinFast', 'SYM', 'Piaggio',
    'Kawasaki', 'BMW Motorrad', 'Triumph', 'Royal Enfield', 'Ducati',
    'Harley-Davidson', 'CFMoto', 'YADEA', 'Dat Bike', 'Selex'
  ]::text[]));
