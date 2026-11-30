insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set name = excluded.name,
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create function public.revhub_admin_update_product(
  p_actor uuid,
  p_product_id uuid,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role public.user_role;
  before_row jsonb;
  after_row jsonb;
begin
  if p_data is null or (p_data ? 'specs' and jsonb_typeof(p_data->'specs') <> 'object') then
    raise exception 'product specs must be a JSON object' using errcode = '22023';
  end if;

  select role into actor_role
  from public.user_profiles
  where id = p_actor and deleted_at is null;

  if actor_role is distinct from 'ADMIN'::public.user_role then
    raise exception 'active admin required' using errcode = '42501';
  end if;

  select to_jsonb(pm) into before_row
  from public.product_models pm
  where id = p_product_id and deleted_at is null
  for update;

  if before_row is null then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  update public.product_models set
    name = coalesce(p_data->>'name', name),
    name_en = coalesce(p_data->>'nameEn', name_en),
    base_price = coalesce((p_data->>'basePrice')::numeric, base_price),
    description = coalesce(p_data->>'description', description),
    description_en = coalesce(p_data->>'descriptionEn', description_en),
    highlight_reason = coalesce(p_data->>'highlightReason', highlight_reason),
    highlight_reason_en = coalesce(p_data->>'highlightReasonEn', highlight_reason_en),
    specs = case when p_data ? 'specs' then p_data->'specs' else specs end,
    is_active = coalesce((p_data->>'isActive')::boolean, is_active),
    is_new_arrival = coalesce((p_data->>'isNewArrival')::boolean, is_new_arrival),
    is_best_seller = coalesce((p_data->>'isBestSeller')::boolean, is_best_seller),
    updated_at = now()
  where id = p_product_id
  returning to_jsonb(product_models) into after_row;

  insert into public.audit_logs(actor_id, action, entity, entity_id, before_data, after_data)
  values (p_actor, 'PRODUCT_UPDATED', 'PRODUCT', p_product_id, before_row, after_row);

  return after_row;
end;
$$;

revoke all on function public.revhub_admin_update_product(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.revhub_admin_update_product(uuid, uuid, jsonb) to service_role;