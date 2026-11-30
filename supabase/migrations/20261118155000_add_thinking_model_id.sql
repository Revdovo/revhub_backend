-- Migration: Support thinking_model_id in chatbot_settings, runtime function and admin update function
begin;

-- Add column thinking_model_id if not present
alter table public.chatbot_settings
  add column if not exists thinking_model_id text check (thinking_model_id is null or length(thinking_model_id) between 1 and 180);

-- Update runtime settings function to include thinking_model_id
create or replace function public.chatbot_runtime_settings()
returns table(
  enabled boolean,
  provider text,
  model_id text,
  temperature numeric,
  max_output_tokens integer,
  fallback_provider text,
  fallback_model_id text,
  version integer,
  thinking_model_id text
)
language sql stable security definer set search_path = '' as $$
  select s.enabled, s.provider, s.model_id, s.temperature, s.max_output_tokens,
         s.fallback_provider, s.fallback_model_id, s.version, s.thinking_model_id
  from public.chatbot_settings s where s.singleton = true
$$;

revoke all on function public.chatbot_runtime_settings() from public, anon, authenticated, service_role, revhub_chatbot_reader;
grant execute on function public.chatbot_runtime_settings() to revhub_chatbot_reader;

-- Update admin update function to support thinking_model_id
create or replace function public.admin_update_chatbot_settings(
  p_actor uuid,
  p_version integer,
  p_enabled boolean,
  p_provider text,
  p_model_id text,
  p_temperature numeric,
  p_max_output_tokens integer,
  p_fallback_provider text,
  p_fallback_model_id text,
  p_thinking_model_id text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_role public.user_role;
  before_row jsonb;
  after_row jsonb;
begin
  select role into actor_role from public.user_profiles where id = p_actor and deleted_at is null;
  if actor_role is distinct from 'ADMIN'::public.user_role then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select to_jsonb(s) into before_row from public.chatbot_settings s where s.singleton = true for update;
  if before_row is null or (before_row->>'version')::integer <> p_version then
    raise exception 'settings version conflict' using errcode = '40001';
  end if;
  update public.chatbot_settings set
    enabled = p_enabled,
    provider = p_provider,
    model_id = p_model_id,
    temperature = p_temperature,
    max_output_tokens = p_max_output_tokens,
    fallback_provider = p_fallback_provider,
    fallback_model_id = p_fallback_model_id,
    thinking_model_id = p_thinking_model_id,
    updated_by = p_actor,
    version = p_version + 1
  where singleton = true returning to_jsonb(chatbot_settings) into after_row;
  insert into public.audit_logs(actor_id, action, entity, before_data, after_data)
  values (p_actor, 'CHATBOT_SETTINGS_UPDATED', 'CHATBOT_SETTINGS', before_row, after_row);
  return after_row;
end $$;

revoke all on function public.admin_update_chatbot_settings(uuid, integer, boolean, text, text, numeric, integer, text, text, text) from public, anon, authenticated, service_role, revhub_chatbot_reader;
grant execute on function public.admin_update_chatbot_settings(uuid, integer, boolean, text, text, numeric, integer, text, text, text) to service_role;

commit;
