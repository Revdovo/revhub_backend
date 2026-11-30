alter table public.chatbot_conversations
  add column if not exists customer_id uuid references public.user_profiles(id) on delete cascade;

alter table public.chatbot_conversations alter column expires_at drop not null;
alter table public.chatbot_conversations replica identity full;
create index if not exists chatbot_conversations_customer_history_idx
  on public.chatbot_conversations(customer_id, updated_at desc)
  where customer_id is not null;

-- Persistent account conversations have no expiry, so replace the original
-- anonymous-session RPC predicates with null-safe expiry checks.
create or replace function public.claim_chatbot_conversation(p_conversation_id uuid, p_seller_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.chatbot_conversations
  set status='HUMAN_ACTIVE', assigned_seller_id=p_seller_id, updated_at=now()
  where id=p_conversation_id and status='WAITING_FOR_SELLER'
    and (expires_at is null or expires_at > now());
  return found;
end $$;
revoke all on function public.claim_chatbot_conversation(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_chatbot_conversation(uuid,uuid) to service_role;

create or replace function public.begin_chatbot_ai_turn(p_conversation_id uuid, p_turn_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.chatbot_conversations
  set ai_turn_token=p_turn_token, ai_turn_started_at=now()
  where id=p_conversation_id and status='AI_ACTIVE'
    and (ai_turn_token is null or ai_turn_started_at < now() - interval '5 minutes')
    and (expires_at is null or expires_at > now());
  return found;
end $$;
revoke all on function public.begin_chatbot_ai_turn(uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_chatbot_ai_turn(uuid,uuid) to service_role;

create or replace function public.finish_chatbot_ai_turn(
  p_conversation_id uuid, p_turn_token uuid, p_messages jsonb, p_waiting_for_seller boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_status text; item jsonb; inserted_id uuid; inserted_at timestamptz;
  stored_messages jsonb := '[]'::jsonb;
begin
  select status into current_status from public.chatbot_conversations
  where id=p_conversation_id and ai_turn_token=p_turn_token
    and (expires_at is null or expires_at > now()) for update;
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
  set status=case when p_waiting_for_seller then 'WAITING_FOR_SELLER' else 'AI_ACTIVE' end,
      ai_turn_token=null, ai_turn_started_at=null, updated_at=now()
  where id=p_conversation_id and ai_turn_token=p_turn_token;
  return stored_messages;
end $$;
revoke all on function public.finish_chatbot_ai_turn(uuid,uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.finish_chatbot_ai_turn(uuid,uuid,jsonb,boolean) to service_role;

create or replace function public.append_chatbot_live_message(
  p_conversation_id uuid, p_sender text, p_message text, p_card jsonb,
  p_actor_id uuid, p_is_admin boolean, p_turn_token uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_status text; current_seller_id uuid; current_turn_token uuid; inserted_row public.chatbot_messages%rowtype;
begin
  select status, assigned_seller_id, ai_turn_token
  into current_status, current_seller_id, current_turn_token
  from public.chatbot_conversations where id=p_conversation_id
    and (expires_at is null or expires_at > now()) for update;
  if not found then return null; end if;
  if p_sender='CUSTOMER' then
    if p_turn_token is not null then
      if current_status <> 'AI_ACTIVE' or current_turn_token <> p_turn_token then return null; end if;
    elsif current_status not in ('WAITING_FOR_SELLER','HUMAN_ACTIVE') then return null;
    end if;
  elsif p_sender='SELLER' then
    if current_status <> 'HUMAN_ACTIVE' or (not p_is_admin and current_seller_id is distinct from p_actor_id) then return null; end if;
  else return null;
  end if;
  insert into public.chatbot_messages(conversation_id,sender,message,card)
  values(p_conversation_id,p_sender,left(coalesce(p_message,''),4000),p_card)
  returning * into inserted_row;
  update public.chatbot_conversations set updated_at=inserted_row.created_at where id=p_conversation_id;
  return jsonb_build_object('id',inserted_row.id,'conversation_id',inserted_row.conversation_id,
    'sender',inserted_row.sender,'message',inserted_row.message,'card',inserted_row.card,
    'created_at',inserted_row.created_at,'status',current_status);
end $$;
revoke all on function public.append_chatbot_live_message(uuid,text,text,jsonb,uuid,boolean,uuid) from public, anon, authenticated;
grant execute on function public.append_chatbot_live_message(uuid,text,text,jsonb,uuid,boolean,uuid) to service_role;

create or replace function public.bind_legacy_chatbot_conversation(
  p_conversation_id uuid,
  p_access_token_hash text,
  p_customer_id uuid
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.chatbot_conversations
  set customer_id = p_customer_id, expires_at = null, updated_at = now()
  where id = p_conversation_id and customer_id is null
    and access_token_hash = p_access_token_hash and expires_at > now();
  return found;
end $$;
revoke all on function public.bind_legacy_chatbot_conversation(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.bind_legacy_chatbot_conversation(uuid,text,uuid) to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chatbot_conversations') then
      alter publication supabase_realtime add table public.chatbot_conversations;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chatbot_messages') then
      alter publication supabase_realtime add table public.chatbot_messages;
    end if;
  end if;
end $$;
