begin;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'revhub_chatbot_reader') then
    create role revhub_chatbot_reader nologin noinherit;
  elsif exists (
    select 1 from pg_roles
    where rolname = 'revhub_chatbot_reader'
      and (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls or rolcanlogin)
  ) then
    raise exception 'revhub_chatbot_reader exists with unsafe role attributes; review and remove it before applying this migration';
  end if;
end $$;
do $$ declare m record; begin
  for m in
    select granted.rolname as granted_role, member.rolname as member_role
    from pg_auth_members am
    join pg_roles granted on granted.oid = am.roleid
    join pg_roles member on member.oid = am.member
    where am.roleid = (select oid from pg_roles where rolname = 'revhub_chatbot_reader')
       or am.member = (select oid from pg_roles where rolname = 'revhub_chatbot_reader')
  loop
    if m.granted_role = 'revhub_chatbot_reader' then
      execute format('revoke %I from %I', m.granted_role, m.member_role);
    else
      execute format('revoke %I from revhub_chatbot_reader', m.granted_role);
    end if;
  end loop;
end $$;
revoke all on schema public from revhub_chatbot_reader;
revoke all privileges on all tables in schema public from revhub_chatbot_reader;
revoke all privileges on all sequences in schema public from revhub_chatbot_reader;
revoke all privileges on all functions in schema public from revhub_chatbot_reader;
grant revhub_chatbot_reader to authenticator;
grant usage on schema public to revhub_chatbot_reader;

create table if not exists public.chatbot_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  provider text not null default 'mock' check (provider in ('google','openrouter','mock')),
  model_id text not null default 'mock' check (length(model_id) between 1 and 180),
  temperature numeric(3,2) not null default 0.30 check (temperature between 0 and 2),
  max_output_tokens integer not null default 300 check (max_output_tokens between 32 and 2048),
  fallback_provider text check (fallback_provider in ('google','openrouter','mock')),
  fallback_model_id text check (fallback_model_id is null or length(fallback_model_id) between 1 and 180),
  updated_by uuid references public.user_profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  check ((fallback_provider is null) = (fallback_model_id is null))
);

alter table public.chatbot_settings enable row level security;
revoke all on public.chatbot_settings from public, anon, authenticated, service_role, revhub_chatbot_reader;
grant select on public.chatbot_settings to service_role;
drop trigger if exists set_updated_at on public.chatbot_settings;
create trigger set_updated_at before update on public.chatbot_settings for each row execute function public.set_updated_at();
insert into public.chatbot_settings(singleton, enabled, provider, model_id)
values (true, false, 'mock', 'mock') on conflict (singleton) do nothing;

create or replace function public.chatbot_runtime_settings()
returns table(enabled boolean, provider text, model_id text, temperature numeric, max_output_tokens integer, fallback_provider text, fallback_model_id text, version integer)
language sql stable security definer set search_path = '' as $$
  select s.enabled, s.provider, s.model_id, s.temperature, s.max_output_tokens,
         s.fallback_provider, s.fallback_model_id, s.version
  from public.chatbot_settings s where s.singleton = true
$$;
revoke all on function public.chatbot_runtime_settings() from public, anon, authenticated, service_role, revhub_chatbot_reader;
grant execute on function public.chatbot_runtime_settings() to revhub_chatbot_reader;

create or replace function public.admin_update_chatbot_settings(
  p_actor uuid, p_version integer, p_enabled boolean, p_provider text, p_model_id text,
  p_temperature numeric, p_max_output_tokens integer, p_fallback_provider text, p_fallback_model_id text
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
  update public.chatbot_settings set enabled = p_enabled, provider = p_provider, model_id = p_model_id,
    temperature = p_temperature, max_output_tokens = p_max_output_tokens,
    fallback_provider = p_fallback_provider, fallback_model_id = p_fallback_model_id,
    updated_by = p_actor, version = p_version + 1
  where singleton = true returning to_jsonb(chatbot_settings) into after_row;
  insert into public.audit_logs(actor_id, action, entity, before_data, after_data)
  values (p_actor, 'CHATBOT_SETTINGS_UPDATED', 'CHATBOT_SETTINGS', before_row, after_row);
  return after_row;
end $$;
revoke all on function public.admin_update_chatbot_settings(uuid, integer, boolean, text, text, numeric, integer, text, text) from public, anon, authenticated, service_role, revhub_chatbot_reader;
grant execute on function public.admin_update_chatbot_settings(uuid, integer, boolean, text, text, numeric, integer, text, text) to service_role;

comment on table public.chatbot_settings is 'Backend-only chatbot generation settings. Never stores provider credentials, URLs, or prompts.';

-- Rollback, in order: revoke revhub_chatbot_reader from authenticator; drop both functions; drop table public.chatbot_settings; revoke usage on schema public from revhub_chatbot_reader; drop role revhub_chatbot_reader.
commit;
