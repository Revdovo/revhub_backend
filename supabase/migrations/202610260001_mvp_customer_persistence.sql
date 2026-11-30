create table public.customer_favorites (
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  product_model_id uuid not null references public.product_models(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (user_id, product_model_id)
);

create table public.customer_cart_items (
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  product_model_id uuid not null references public.product_models(id) on delete restrict,
  variant_id uuid not null references public.product_variants(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (user_id, product_model_id),
  unique (user_id, variant_id)
);

alter table public.customer_favorites enable row level security;
alter table public.customer_cart_items enable row level security;

create function public.provision_customer_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles(id, role, full_name, phone)
  values (
    new.id,
    'CUSTOMER',
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created_revhub_profile
  after insert on auth.users
  for each row execute function public.provision_customer_profile();

revoke all on function public.provision_customer_profile() from public, anon, authenticated;
