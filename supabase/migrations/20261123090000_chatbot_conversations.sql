create table if not exists public.chatbot_conversations (
  id uuid primary key default gen_random_uuid(),
  access_token_hash text not null,
  client_ip_hash text not null,
  status text not null default 'AI_ACTIVE'
    check (status in ('AI_ACTIVE', 'WAITING_FOR_SELLER', 'HUMAN_ACTIVE', 'CLOSED')),
  advisor_state text not null default 'GREETING',
  advisor_slots jsonb not null default '{}'::jsonb,
  ai_turn_token uuid,
  ai_turn_started_at timestamptz,
  assigned_seller_id uuid references public.user_profiles(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '90 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chatbot_conversations_inbox_idx
  on public.chatbot_conversations(status, updated_at desc)
  where status in ('WAITING_FOR_SELLER', 'HUMAN_ACTIVE');
create index if not exists chatbot_conversations_expiry_idx
  on public.chatbot_conversations(expires_at);

create table if not exists public.chatbot_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chatbot_conversations(id) on delete cascade,
  sender text not null check (sender in ('CUSTOMER', 'AI', 'SELLER', 'SYSTEM')),
  message text not null default '',
  card jsonb,
  created_at timestamptz not null default now(),
  constraint chatbot_messages_content_check check (length(message) <= 4000),
  constraint chatbot_messages_card_check check (card is null or sender in ('AI', 'SELLER'))
);

create index if not exists chatbot_messages_conversation_cursor_idx
  on public.chatbot_messages(conversation_id, created_at, id);

alter table public.chatbot_conversations enable row level security;
alter table public.chatbot_messages enable row level security;
revoke all on public.chatbot_conversations, public.chatbot_messages from public, anon, authenticated;
grant select, insert, update, delete on public.chatbot_conversations, public.chatbot_messages to service_role;

create or replace function public.claim_chatbot_conversation(p_conversation_id uuid, p_seller_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed boolean;
begin
  update public.chatbot_conversations
  set status = 'HUMAN_ACTIVE', assigned_seller_id = p_seller_id, updated_at = now()
  where id = p_conversation_id and status = 'WAITING_FOR_SELLER' and expires_at > now();
  claimed := found;
  return claimed;
end;
$$;
revoke all on function public.claim_chatbot_conversation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_chatbot_conversation(uuid, uuid) to service_role;

create or replace function public.delete_expired_chatbot_conversations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare deleted_count integer;
begin
  delete from public.chatbot_conversations where expires_at <= now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
revoke all on function public.delete_expired_chatbot_conversations() from public, anon, authenticated;
grant execute on function public.delete_expired_chatbot_conversations() to service_role;

create or replace function public.begin_chatbot_ai_turn(p_conversation_id uuid, p_turn_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.chatbot_conversations
  set ai_turn_token = p_turn_token, ai_turn_started_at = now()
  where id = p_conversation_id and status = 'AI_ACTIVE'
    and (ai_turn_token is null or ai_turn_started_at < now() - interval '5 minutes')
    and expires_at > now();
  return found;
end;
$$;
revoke all on function public.begin_chatbot_ai_turn(uuid, uuid) from public, anon, authenticated;
grant execute on function public.begin_chatbot_ai_turn(uuid, uuid) to service_role;

create or replace function public.release_chatbot_ai_turn(p_conversation_id uuid, p_turn_token uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.chatbot_conversations
  set ai_turn_token = null, ai_turn_started_at = null
  where id = p_conversation_id and ai_turn_token = p_turn_token and status = 'AI_ACTIVE';
$$;
revoke all on function public.release_chatbot_ai_turn(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_chatbot_ai_turn(uuid, uuid) to service_role;

create or replace function public.finish_chatbot_ai_turn(
  p_conversation_id uuid,
  p_turn_token uuid,
  p_messages jsonb,
  p_waiting_for_seller boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  item jsonb;
  inserted_id uuid;
  inserted_at timestamptz;
  stored_messages jsonb := '[]'::jsonb;
begin
  select status into current_status
  from public.chatbot_conversations
  where id = p_conversation_id and ai_turn_token = p_turn_token and expires_at > now()
  for update;
  if not found or current_status <> 'AI_ACTIVE' then return null; end if;

  for item in select value from jsonb_array_elements(coalesce(p_messages, '[]'::jsonb)) loop
    insert into public.chatbot_messages(conversation_id, sender, message, card)
    values (p_conversation_id, 'AI', coalesce(item->>'message', ''), item->'card')
    returning id, created_at into inserted_id, inserted_at;
    stored_messages := stored_messages || jsonb_build_array(jsonb_build_object(
      'id', inserted_id, 'conversation_id', p_conversation_id, 'sender', 'AI',
      'message', coalesce(item->>'message', ''), 'card', item->'card', 'created_at', inserted_at
    ));
  end loop;

  update public.chatbot_conversations
  set status = case when p_waiting_for_seller then 'WAITING_FOR_SELLER' else 'AI_ACTIVE' end,
      ai_turn_token = null, ai_turn_started_at = null, updated_at = now()
  where id = p_conversation_id and ai_turn_token = p_turn_token;
  return stored_messages;
end;
$$;
revoke all on function public.finish_chatbot_ai_turn(uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.finish_chatbot_ai_turn(uuid, uuid, jsonb, boolean) to service_role;

create or replace function public.append_chatbot_live_message(
  p_conversation_id uuid,
  p_sender text,
  p_message text,
  p_card jsonb,
  p_actor_id uuid,
  p_is_admin boolean,
  p_turn_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  current_seller_id uuid;
  current_turn_token uuid;
  inserted_row public.chatbot_messages%rowtype;
begin
  select status, assigned_seller_id, ai_turn_token
  into current_status, current_seller_id, current_turn_token
  from public.chatbot_conversations
  where id = p_conversation_id and expires_at > now()
  for update;
  if not found then return null; end if;

  if p_sender = 'CUSTOMER' then
    if p_turn_token is not null then
      if current_status <> 'AI_ACTIVE' or current_turn_token <> p_turn_token then return null; end if;
    elsif current_status not in ('WAITING_FOR_SELLER', 'HUMAN_ACTIVE') then
      return null;
    end if;
  elsif p_sender = 'SELLER' then
    if current_status <> 'HUMAN_ACTIVE' or (not p_is_admin and current_seller_id is distinct from p_actor_id) then return null; end if;
  else
    return null;
  end if;

  insert into public.chatbot_messages(conversation_id, sender, message, card)
  values (p_conversation_id, p_sender, left(coalesce(p_message, ''), 4000), p_card)
  returning * into inserted_row;
  update public.chatbot_conversations set updated_at = inserted_row.created_at where id = p_conversation_id;
  return jsonb_build_object(
    'id', inserted_row.id, 'conversation_id', inserted_row.conversation_id, 'sender', inserted_row.sender,
    'message', inserted_row.message, 'card', inserted_row.card, 'created_at', inserted_row.created_at,
    'status', current_status
  );
end;
$$;
revoke all on function public.append_chatbot_live_message(uuid, text, text, jsonb, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.append_chatbot_live_message(uuid, text, text, jsonb, uuid, boolean, uuid) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('revhub-expired-chat-cleanup', '0 * * * *', 'select public.delete_expired_chatbot_conversations()');
