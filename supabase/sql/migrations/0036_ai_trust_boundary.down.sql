-- 0036_ai_trust_boundary.down.sql — restores the 0035 AI-turn RPCs exactly
-- (client-callable again) and removes the policy table and server RPCs.
-- Keep Gemini disabled if you roll this back.
begin;
drop function if exists public.planning_server_claim_ai_turn(uuid, uuid, uuid, text);
drop function if exists public.planning_server_finish_ai_turn(uuid, uuid, text, uuid, text, boolean, text);
drop function if exists public.planning_server_apply_ai_update(uuid, uuid, integer, jsonb, jsonb);
drop function if exists public._planning_owned_event_for(uuid, uuid);
drop function if exists public._planning_user_approved(uuid);
drop index if exists public.planning_ai_turns_created_idx;
drop table if exists public.planning_ai_policy;

create or replace function public.planning_claim_ai_turn(
  p_event_id    uuid,
  p_client_id   uuid,
  p_content     text,
  p_per_minute  integer default 6,
  p_per_day     integer default 100
)
returns table (status text, turn_id uuid, user_message_id uuid, assistant_content text, memory_saved boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me          uuid := (select auth.uid());
  msg_id      uuid;
  last_turn   public.planning_ai_turns;
  new_turn    uuid;
  n_minute    integer;
  n_day       integer;
  lim_minute  integer := least(greatest(coalesce(p_per_minute, 6), 1), 20);
  lim_day     integer := least(greatest(coalesce(p_per_day, 100), 1), 500);
  reply       text;
begin
  -- Quota is per user, so claims on two different events must also serialize.
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 35001));
  if (public._planning_owned_event(p_event_id)).status = 'archived' then
    return query select 'archived'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;
  if p_client_id is null then
    raise exception 'client id required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.planning_user_settings s
                 where s.user_id = me and s.ai_consent_at is not null) then
    return query select 'consent_required'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;

  select m.id into msg_id from public.planning_messages m
   where m.event_id = p_event_id and m.client_id = p_client_id and m.role = 'user';

  if msg_id is not null then
    select * into last_turn from public.planning_ai_turns t
     where t.user_message_id = msg_id
     order by t.created_at desc limit 1;
    if found and last_turn.status = 'completed' then
      select m.content into reply from public.planning_messages m where m.id = last_turn.assistant_message_id;
      return query select 'duplicate'::text, last_turn.id, msg_id, reply, last_turn.applied_at is not null;
      return;
    end if;
  end if;

  -- One in-flight reply per event; a pending turn older than 3 minutes is
  -- treated as abandoned (the serverless function that owned it is gone).
  update public.planning_ai_turns t
     set status = 'failed', error_code = 'abandoned', finished_at = now()
   where t.event_id = p_event_id and t.status = 'pending' and t.created_at < now() - interval '3 minutes';
  if exists (select 1 from public.planning_ai_turns t
             where t.event_id = p_event_id and t.status = 'pending') then
    return query select 'busy'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;

  select count(*) filter (where t.created_at > now() - interval '1 minute'),
         count(*)
    into n_minute, n_day
    from public.planning_ai_turns t
   where t.user_id = me and t.created_at > now() - interval '1 day';
  if n_minute >= lim_minute then
    return query select 'rate_limited_minute'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;
  if n_day >= lim_day then
    return query select 'rate_limited_day'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;

  if msg_id is null then
    if nullif(btrim(coalesce(p_content, '')), '') is null then
      raise exception 'message required' using errcode = '22023';
    end if;
    insert into public.planning_messages (event_id, client_id, role, content)
    values (p_event_id, p_client_id, 'user', left(btrim(p_content), 2000))
    returning id into msg_id;
  end if;

  insert into public.planning_ai_turns (user_id, event_id, user_message_id)
  values (me, p_event_id, msg_id)
  returning id into new_turn;

  update public.planning_events e
     set last_activity_at = now(),
         status = case when e.status = 'draft' then 'planning' else e.status end
   where e.id = p_event_id;

  -- Retain linked turns for duplicate detection and interrupted-reply retries.
  -- Once their event is gone they are needed only for quota accounting.
  delete from public.planning_ai_turns t
   where t.user_id = me and t.event_id is null and t.created_at < now() - interval '3 days';

  return query select 'ok'::text, new_turn, msg_id, null::text, false;
end;
$$;

create or replace function public.planning_finish_ai_turn(
  p_turn_id              uuid,
  p_status               text,
  p_assistant_client_id  uuid,
  p_assistant_content    text,
  p_interrupted          boolean,
  p_error_code           text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me    uuid := (select auth.uid());
  turn  public.planning_ai_turns;
  a_id  uuid;
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid status' using errcode = '22023';
  end if;

  select * into turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me;
  if not found or turn.event_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform public._planning_owned_event(turn.event_id);
  select * into strict turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me for update;
  if turn.status <> 'pending' then
    return turn.assistant_message_id;
  end if;

  if nullif(btrim(coalesce(p_assistant_content, '')), '') is not null then
    if p_assistant_client_id is null then
      raise exception 'client id required' using errcode = '22023';
    end if;
    insert into public.planning_messages (event_id, client_id, role, content, status)
    values (turn.event_id, p_assistant_client_id, 'assistant', left(p_assistant_content, 12000),
            case when coalesce(p_interrupted, false) then 'interrupted' else 'complete' end)
    -- A retry reuses the assistant client id, so a regenerated reply replaces
    -- the interrupted attempt instead of leaving both in the history. Only an
    -- assistant row can be replaced this way.
    on conflict (event_id, client_id) do update
      set content = excluded.content, status = excluded.status, created_at = now()
      where public.planning_messages.role = 'assistant'
        and public.planning_messages.status = 'interrupted'
        and exists (
          select 1 from public.planning_ai_turns previous
          where previous.assistant_message_id = public.planning_messages.id
            and previous.user_message_id = turn.user_message_id
        )
    returning id into a_id;
    if a_id is null then
      update public.planning_ai_turns set status = 'failed', error_code = 'reply_id_conflict', finished_at = now()
      where id = p_turn_id;
      return null;
    end if;
  end if;

  update public.planning_ai_turns t set
    status               = p_status,
    error_code           = case when p_status = 'completed' then null
                                else left(lower(regexp_replace(coalesce(p_error_code, 'unknown'), '[^a-z_]', '', 'g')), 40) end,
    assistant_message_id = a_id,
    finished_at          = now()
  where t.id = p_turn_id;

  update public.planning_events e set last_activity_at = now() where e.id = turn.event_id;
  return a_id;
end;
$$;

create or replace function public.planning_apply_ai_update(
  p_turn_id          uuid,
  p_expected_version integer,
  p_patch            jsonb,
  p_tasks            jsonb default '[]'::jsonb
)
returns table (version integer, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me       uuid := (select auth.uid());
  turn     public.planning_ai_turns;
  ev       public.planning_events;
  patch    jsonb := coalesce(p_patch, '{}'::jsonb);
  k        text;
  task     jsonb;
  n_tasks  integer;
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  select * into turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me;
  if not found or turn.event_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  ev := public._planning_owned_event(turn.event_id);
  select * into strict turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me for update;
  if turn.status <> 'completed' or turn.applied_at is not null
     or turn.finished_at < now() - interval '10 minutes' then
    raise exception 'turn not applicable' using errcode = '22023';
  end if;

  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;

  -- Never overwrite a manual fact.
  for k in select key from jsonb_each_text(ev.field_sources) where value = 'manual' loop
    patch := patch - k;
  end loop;
  -- The assistant names a provisional title only.
  if not ev.title_is_provisional then
    patch := patch - 'title';
  end if;

  -- Confirmed decisions must all survive unchanged.
  if patch ? 'decisions' then
    if exists (
      select 1 from jsonb_array_elements(ev.decisions) d
      where d ->> 'status' = 'confirmed'
        and not exists (
          select 1 from jsonb_array_elements(patch -> 'decisions') n
          where n ->> 'id' = d ->> 'id'
            and n ->> 'text' = d ->> 'text'
            and n ->> 'status' = 'confirmed'
        )
    ) then
      raise exception 'confirmed decisions cannot be removed' using errcode = '22023';
    end if;
  end if;

  ev := public._planning_apply_patch(turn.event_id, patch, 'conversation');

  if p_tasks is not null and jsonb_typeof(p_tasks) = 'array' then
    select count(*) into n_tasks from public.planning_tasks where event_id = turn.event_id;
    for task in select * from jsonb_array_elements(p_tasks) limit 5 loop
      exit when n_tasks >= 200;
      if jsonb_typeof(task -> 'title') = 'string'
         and char_length(btrim(task ->> 'title')) between 1 and 300
         and public._planning_is_stage(task ->> 'stage')
         and not exists (select 1 from public.planning_tasks t
                         where t.event_id = turn.event_id
                           and lower(btrim(t.title)) = lower(btrim(task ->> 'title'))) then
        insert into public.planning_tasks (event_id, title, stage, status, source, position)
        values (turn.event_id, btrim(task ->> 'title'), task ->> 'stage', 'suggested', 'assistant', n_tasks);
        n_tasks := n_tasks + 1;
      end if;
    end loop;
  end if;

  update public.planning_ai_turns t set applied_at = now() where t.id = p_turn_id;
  return query select ev.version, ev.updated_at;
end;
$$;

create or replace function public.planning_set_ai_consent(
  p_version text,
  p_granted boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_granted and nullif(btrim(coalesce(p_version, '')), '') is null then
    raise exception 'version required' using errcode = '22023';
  end if;

  insert into public.planning_user_settings (user_id, ai_consent_version, ai_consent_at, updated_at)
  values (me,
          case when p_granted then btrim(p_version) end,
          case when p_granted then now() end,
          now())
  on conflict (user_id) do update set
    ai_consent_version = excluded.ai_consent_version,
    ai_consent_at      = excluded.ai_consent_at,
    updated_at         = now();
  return coalesce(p_granted, false);
end;
$$;

revoke execute on function public.planning_claim_ai_turn(uuid, uuid, text, integer, integer)            from public, anon;
revoke execute on function public.planning_finish_ai_turn(uuid, text, uuid, text, boolean, text)        from public, anon;
revoke execute on function public.planning_apply_ai_update(uuid, integer, jsonb, jsonb)                 from public, anon;
grant execute on function public.planning_claim_ai_turn(uuid, uuid, text, integer, integer)            to authenticated;
grant execute on function public.planning_finish_ai_turn(uuid, text, uuid, text, boolean, text)        to authenticated;
grant execute on function public.planning_apply_ai_update(uuid, integer, jsonb, jsonb)                 to authenticated;

commit;
