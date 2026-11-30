create extension if not exists pgcrypto with schema extensions;

create type public.user_role as enum ('CUSTOMER', 'SELLER', 'ADMIN');
create type public.vehicle_status as enum ('AVAILABLE', 'RESERVED', 'SOLD');
create type public.hold_status as enum ('ACTIVE', 'RELEASED', 'EXPIRED', 'CONVERTED');
create type public.order_status as enum ('PENDING', 'DEPOSITED', 'DOCS_PROCESSING', 'READY_FOR_HANDOVER', 'COMPLETED', 'CANCELLED');
create type public.transaction_type as enum ('DEPOSIT', 'REFUND');

create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;

create table public.user_profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  role public.user_role not null,
  full_name text not null,
  phone text not null,
  department text,
  profile_data jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.user_profiles(id) on delete restrict,
  label text,
  recipient_name text not null,
  phone text not null,
  province text not null,
  address_line text not null,
  is_default boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index addresses_user_id_idx on public.addresses(user_id);
create unique index addresses_one_default_per_user_idx on public.addresses(user_id) where is_default and deleted_at is null;

create table public.product_models (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  name_en text,
  brand text not null check (brand in ('Honda','Yamaha','Suzuki','Vespa','VinFast')),
  category text not null check (category in ('SCOOTER','UNDERBONE','MANUAL','ELECTRIC')),
  category_en text,
  base_price numeric(14,0) not null check (base_price >= 0),
  specs jsonb not null default '{}'::jsonb,
  description text not null default '',
  description_en text,
  highlight_reason text,
  highlight_reason_en text,
  model_year integer not null,
  is_active boolean not null default true,
  is_new_arrival boolean not null default false,
  is_best_seller boolean not null default false,
  rating numeric(3,2) not null default 0 check (rating between 0 and 5),
  reviews_count integer not null default 0 check (reviews_count >= 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index product_models_status_idx on public.product_models(is_active) where deleted_at is null;
create index product_models_brand_category_idx on public.product_models(brand, category);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_model_id uuid not null references public.product_models(id) on delete restrict,
  sku text unique,
  color text not null,
  variant_data jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(product_model_id, color)
);
create index product_variants_model_id_idx on public.product_variants(product_model_id);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_model_id uuid not null references public.product_models(id) on delete restrict,
  variant_id uuid references public.product_variants(id) on delete restrict,
  storage_path text,
  source_url text,
  alt_text text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((storage_path is not null) <> (source_url is not null))
);
create index product_images_model_sort_idx on public.product_images(product_model_id, sort_order);
create index product_images_variant_idx on public.product_images(variant_id) where variant_id is not null;

create table public.individual_vehicles (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.product_variants(id) on delete restrict,
  vin text not null unique,
  status public.vehicle_status not null default 'AVAILABLE',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index individual_vehicles_status_idx on public.individual_vehicles(status) where deleted_at is null;
create index individual_vehicles_variant_idx on public.individual_vehicles(variant_id);

create table public.vehicle_holds (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.individual_vehicles(id) on delete restrict,
  holder_id uuid not null references public.user_profiles(id) on delete restrict,
  reason text,
  expires_at timestamptz not null,
  status public.hold_status not null default 'ACTIVE',
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index vehicle_holds_one_active_idx on public.vehicle_holds(vehicle_id) where status = 'ACTIVE';
create index vehicle_holds_vehicle_history_idx on public.vehicle_holds(vehicle_id, created_at desc);
create index vehicle_holds_expiry_idx on public.vehicle_holds(expires_at) where status = 'ACTIVE';
create index vehicle_holds_holder_idx on public.vehicle_holds(holder_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null unique,
  buyer_id uuid not null references public.user_profiles(id) on delete restrict,
  assigned_seller_id uuid references public.user_profiles(id) on delete restrict,
  status public.order_status not null default 'PENDING',
  idempotency_key text not null,
  total_amount numeric(14,0) not null check (total_amount >= 0),
  deposit_amount numeric(14,0) not null default 0 check (deposit_amount >= 0),
  checkout_snapshot jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(buyer_id, idempotency_key)
);
create index orders_buyer_created_idx on public.orders(buyer_id, created_at desc);
create index orders_status_created_idx on public.orders(status, created_at desc);
create index orders_seller_idx on public.orders(assigned_seller_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  vehicle_id uuid references public.individual_vehicles(id) on delete restrict,
  product_id uuid references public.product_models(id) on delete restrict,
  product_name_snapshot text not null,
  variant_snapshot jsonb not null default '{}'::jsonb,
  quantity integer not null default 1 check (quantity > 0),
  base_price numeric(14,0) not null check (base_price >= 0),
  tax_amount numeric(14,0) not null default 0 check (tax_amount >= 0),
  fees_snapshot jsonb not null default '{}'::jsonb,
  total_amount numeric(14,0) not null check (total_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((vehicle_id is not null) <> (product_id is not null))
);
create index order_items_order_idx on public.order_items(order_id);
create index order_items_vehicle_idx on public.order_items(vehicle_id) where vehicle_id is not null;
create index order_items_product_idx on public.order_items(product_id) where product_id is not null;

create table public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  old_status public.order_status,
  new_status public.order_status not null,
  actor_id uuid references public.user_profiles(id) on delete restrict,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index order_status_history_order_idx on public.order_status_history(order_id, created_at);
create index order_status_history_actor_idx on public.order_status_history(actor_id, created_at desc) where actor_id is not null;

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  transaction_type public.transaction_type not null,
  amount numeric(14,0) not null check (amount > 0),
  provider text,
  provider_ref text unique,
  idempotency_key text not null unique,
  is_demo boolean not null default true,
  transaction_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index transactions_order_idx on public.transactions(order_id);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete restrict,
  customer_id uuid not null references public.user_profiles(id) on delete restrict,
  staff_id uuid references public.user_profiles(id) on delete restrict,
  appointment_type text not null check (appointment_type in ('TEST_RIDE','HANDOVER')),
  status text not null default 'SCHEDULED' check (status in ('SCHEDULED','COMPLETED','CANCELLED')),
  starts_at timestamptz not null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index appointments_order_idx on public.appointments(order_id);
create index appointments_staff_start_idx on public.appointments(staff_id, starts_at);
create index appointments_customer_start_idx on public.appointments(customer_id, starts_at desc);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_model_id uuid not null references public.product_models(id) on delete restrict,
  user_id uuid not null references public.user_profiles(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  rating_fuel numeric(2,1) not null check (rating_fuel between 0 and 5),
  rating_comfort numeric(2,1) not null check (rating_comfort between 0 and 5),
  comment text not null default '',
  language text check (language in ('vi','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reviews_model_created_idx on public.reviews(product_model_id, created_at desc);
create index reviews_user_created_idx on public.reviews(user_id, created_at desc);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.user_profiles(id) on delete restrict,
  owner_seller_id uuid references public.user_profiles(id) on delete restrict,
  name text not null,
  phone text not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','INVALID_PHONE','LOST_CUSTOMER')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_owner_status_idx on public.leads(owner_seller_id, status);
create index leads_phone_idx on public.leads(phone);
create index leads_customer_id_idx on public.leads(customer_id) where customer_id is not null;

create table public.lead_orders (
  lead_id uuid not null references public.leads(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(lead_id, order_id)
);

create table public.follow_up_tasks (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete restrict,
  owner_seller_id uuid not null references public.user_profiles(id) on delete restrict,
  description text not null,
  due_at timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING','COMPLETED')),
  attempts integer not null default 0 check (attempts >= 0),
  last_outcome text check (last_outcome in ('CONTACTED','CALL_BACK','NO_ANSWER','INVALID_PHONE','LOST_CUSTOMER')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index follow_up_tasks_owner_due_idx on public.follow_up_tasks(owner_seller_id, due_at) where status = 'PENDING';
create index follow_up_tasks_lead_idx on public.follow_up_tasks(lead_id);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.user_profiles(id) on delete restrict,
  decided_by uuid references public.user_profiles(id) on delete restrict,
  lead_id uuid references public.leads(id) on delete restrict,
  vehicle_id uuid references public.individual_vehicles(id) on delete restrict,
  approval_type text not null check (approval_type in ('DISCOUNT','HOLD_EXTENSION')),
  requested_value numeric(14,0) not null check (requested_value >= 0),
  reason text not null,
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED','EXPIRED','CANCELLED')),
  expires_at timestamptz not null,
  decision_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index approvals_seller_status_idx on public.approvals(seller_id, status);
create index approvals_expiry_idx on public.approvals(expires_at) where status = 'PENDING';
create index approvals_decider_idx on public.approvals(decided_by) where decided_by is not null;

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.user_profiles(id) on delete restrict,
  action text not null,
  entity text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs(entity, entity_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs(actor_id, created_at desc);

create table public.system_configs (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid references public.user_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index system_configs_updated_by_idx on public.system_configs(updated_by) where updated_by is not null;

do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname='public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t.tablename);
  end loop;
end $$;

insert into public.system_configs(key,value,description) values
  ('checkout_hold_minutes','15'::jsonb,'Default checkout hold duration'),
  ('seller_hold_hours','48'::jsonb,'Default seller hold duration'),
  ('min_deposit_amount','2000000'::jsonb,'Demo deposit amount in VND'),
  ('avg_gas_price_per_liter','23500'::jsonb,'Prototype estimate in VND')
on conflict (key) do nothing;
