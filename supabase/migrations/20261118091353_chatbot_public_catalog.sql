begin;

-- Chatbot uses the anon key to read only public product recommendation fields.
-- RLS keeps inactive and soft-deleted catalog entries invisible.
grant usage on schema public to anon;
grant select (id, slug, name, name_en, brand, category, base_price, specs, highlight_reason)
  on public.product_models to anon;

drop policy if exists chatbot_read_active_product_models on public.product_models;
create policy chatbot_read_active_product_models
  on public.product_models
  for select
  to anon
  using (is_active = true and deleted_at is null);

commit;
