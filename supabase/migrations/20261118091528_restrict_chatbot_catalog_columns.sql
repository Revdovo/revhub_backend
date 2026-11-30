begin;

-- The project has pre-existing table-wide grants for anon. Remove those effective
-- grants while retaining the explicit column grants created by the catalog policy migration.
revoke all privileges on table public.product_models from public, anon;

grant select (id, slug, name, name_en, brand, category, base_price, specs, highlight_reason)
  on public.product_models to anon;

commit;
