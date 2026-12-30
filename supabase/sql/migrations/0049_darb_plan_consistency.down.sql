-- Rollback of 0049. Restores the exact 0046 and 0047 function bodies.
-- KEEPS planning_reply_extras and planning_decision_history with their data
-- and owner-only RLS: dropping them would destroy the organisers' history.
-- Roll back the application first; it works without 0049, with fewer features.
begin;
drop function if exists public.planning_dismiss_reply_extras(uuid, text);
drop function if exists public.planning_server_store_reply_extras(uuid, uuid, jsonb, jsonb, text);
drop function if exists public.planning_apply_review(uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]);

create or replace function public.planning_server_store_draft(p_user_id uuid, p_turn_id uuid, p_draft jsonb, p_base_plan jsonb, p_base_version integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.planning_ai_turns; e public.planning_events; result uuid; k text;
begin
  if p_user_id is null or not public._planning_user_approved(p_user_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into t from public.planning_ai_turns where id = p_turn_id and user_id = p_user_id;
  if not found or t.event_id is null then raise exception 'not permitted' using errcode = '42501'; end if;
  e := public._planning_owned_event_for(p_user_id, t.event_id);
  select * into strict t from public.planning_ai_turns where id = p_turn_id and user_id = p_user_id for update;
  if t.status <> 'completed' or t.assistant_message_id is null or e.status = 'archived' then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_base_version is null or p_base_version < 1 or p_base_plan is null or not public._planning_items_ok(p_base_plan, 'plan') or
     p_draft is null or jsonb_typeof(p_draft) <> 'object' or not public._planning_items_ok(p_draft, 'plan')
     or (select count(*) from jsonb_object_keys(p_draft)) not between 1 and 4 then
    raise exception 'invalid draft' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_draft) loop
    if jsonb_typeof(p_draft -> k) <> 'string' or char_length(btrim(p_draft ->> k)) not between 1 and 1600 then
      raise exception 'invalid draft' using errcode = '22023';
    end if;
  end loop;
  insert into public.planning_pending_drafts(event_id, turn_id, draft, base_plan, base_version)
    values (e.id, t.id, p_draft, p_base_plan, p_base_version)
    on conflict (turn_id) do nothing returning id into result;
  if result is null then select id into result from public.planning_pending_drafts where turn_id = t.id; end if;
  return result;
end;
$$;

create or replace function public.planning_update_event(p_event_id uuid, p_expected_version integer, p_patch jsonb)
returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  if p_patch ? 'decisions' then
    if not public._planning_items_ok(p_patch -> 'decisions', 'decisions') then
      raise exception 'invalid decisions' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(ev.decisions) d
      where d ->> 'status' = 'confirmed' and not exists (
        select 1 from jsonb_array_elements(p_patch -> 'decisions') n
        where n ->> 'id' = d ->> 'id' and n ->> 'text' = d ->> 'text' and n ->> 'status' = 'confirmed'
          and n -> 'subject' is not distinct from d -> 'subject' and n -> 'value' is not distinct from d -> 'value'
      )) then raise exception 'use the decision history action' using errcode = '22023'; end if;
  end if;
  ev := public._planning_apply_patch(p_event_id, p_patch, 'manual');
  return query select ev.version, ev.updated_at;
end;
$$;

create or replace function public.planning_guard_retired_decisions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare active_count integer; previous_count integer; active_attendance integer; old_attendance jsonb; new_attendance jsonb;
begin
  if new.decisions is not distinct from old.decisions and new.expected_attendance is not distinct from old.expected_attendance then return new; end if;
  if exists (select 1 from jsonb_array_elements(new.decisions) d where d->>'subject' = 'attendance' and (
    jsonb_typeof(d->'value') is distinct from 'number'
    or case when coalesce(d->>'value','') ~ '^[0-9]{1,6}$' then (d->>'value')::numeric not between 1 and 100000 else true end
    or d->>'text' is distinct from 'Expected attendance: ' || (d->>'value') || ' guests')
    and not exists (select 1 from jsonb_array_elements(old.decisions) prior where prior = d)) then
    raise exception 'invalid structured decision' using errcode = '22023';
  end if;
  select count(*), min(case when d->>'subject' = 'attendance' and coalesce(d->>'value','') ~ '^[0-9]{1,6}$' then (d->>'value')::integer when not (d ? 'subject') then public.planning_attendance_decision_value(d ->> 'text') end), coalesce(jsonb_agg(d order by d->>'id'), '[]'::jsonb)
    into active_count, active_attendance, new_attendance from jsonb_array_elements(new.decisions) d
    where d ->> 'status' = 'confirmed' and (d->>'subject' = 'attendance' or (not (d ? 'subject') and public.planning_attendance_decision_value(d ->> 'text') is not null));
  select count(*), coalesce(jsonb_agg(d order by d->>'id'), '[]'::jsonb) into previous_count, old_attendance from jsonb_array_elements(old.decisions) d
    where d ->> 'status' = 'confirmed' and (d->>'subject' = 'attendance' or (not (d ? 'subject') and public.planning_attendance_decision_value(d ->> 'text') is not null));
  if new_attendance is distinct from old_attendance or new.expected_attendance is distinct from old.expected_attendance then
    if active_count > 1 and active_count >= previous_count then raise exception 'conflicting attendance decisions require organiser reconciliation' using errcode = '22023'; end if;
    if active_count = 1 and active_attendance is not null and new.expected_attendance is distinct from active_attendance and not (previous_count > 1 and active_count < previous_count) then
      raise exception 'attendance must match the confirmed decision' using errcode = '22023';
    end if;
  end if;
  -- Covers every write path, including the older guided-answer RPC. A
  -- confirmed entry may disappear only after the transition RPC records it.
  if exists (select 1 from jsonb_array_elements(old.decisions) d
    where d ->> 'status' = 'confirmed'
      and not exists (select 1 from jsonb_array_elements(new.decisions) n
        where n ->> 'id' = d ->> 'id' and n ->> 'text' = d ->> 'text' and n ->> 'status' = 'confirmed'
          and n -> 'subject' is not distinct from d -> 'subject' and n -> 'value' is not distinct from d -> 'value')
      and not exists (select 1 from public.planning_decision_history h
        where h.event_id = old.id and h.decision = d)) then
    raise exception 'confirmed decision requires history' using errcode = '22023';
  end if;
  if exists (select 1 from (select d->>'id' as key,count(*) as n from jsonb_array_elements(new.decisions) d group by d->>'id') nn
      left join (select d->>'id' as key,count(*) as n from jsonb_array_elements(old.decisions) d group by d->>'id') oo on oo.key is not distinct from nn.key
      where nn.n > 1 and nn.n > coalesce(oo.n,0))
     or exists (select 1 from (select lower(btrim(d->>'text')) as key,count(*) as n from jsonb_array_elements(new.decisions) d group by lower(btrim(d->>'text'))) nn
      left join (select lower(btrim(d->>'text')) as key,count(*) as n from jsonb_array_elements(old.decisions) d group by lower(btrim(d->>'text'))) oo on oo.key is not distinct from nn.key
      where nn.n > 1 and nn.n > coalesce(oo.n,0)) then
    raise exception 'duplicate decision' using errcode = '22023';
  end if;
  if exists (select 1 from public.planning_decision_history h
    cross join lateral jsonb_array_elements(new.decisions) d
    where h.event_id = new.id and not exists (select 1 from jsonb_array_elements(old.decisions) existing where existing = d) and (
      d ->> 'id' = h.decision ->> 'id' or
      (lower(btrim(d ->> 'text')) = lower(btrim(h.decision ->> 'text')) and coalesce(d ->> 'subject', '') <> 'attendance')
    )) then raise exception 'retired decision cannot be restored implicitly' using errcode = '22023'; end if;
  return new;
end;
$$;
commit;
