-- 0049_darb_plan_consistency.up.sql
-- Darb final review, 29 December 2026 (F1, F3, F8, F11).
-- PROPOSAL. Apply to TEST only, by hand, after the owner's approval, together
-- with 0047 in one sitting (docs/darb/0049-TEST-APPLICATION-GUIDE.md).
-- REQUIRES 0035, 0036, 0046, 0047 and 0048. 0045 is not used and stays off.
--
-- WHY. 0047 keeps decision history for attendance only, and enforces it by
-- refusing any write that would change a confirmed decision. That makes an
-- ordinary edit of the attendance field fail once an attendance decision
-- exists, and leaves budget, date, time and venue decisions uncovered.
--
-- WHAT CHANGES.
--   1. The decision guard RECORDS instead of refusing. Whenever a confirmed
--      decision is replaced or removed, by any write path and on any subject,
--      the old one is kept in planning_decision_history. A replacement names
--      its predecessor in "replaces". Attendance decisions follow the saved
--      attendance, so the two cannot disagree.
--   2. planning_apply_review: one owner-only, version-checked transaction for
--      everything ticked in "Review plan update": details, plan sections,
--      decisions, tasks and the drafts they came from. All of it or none.
--   3. A stored draft may hold every plan section, up to 4,000 characters each
--      (0046 allowed four sections of 1,600).
--   4. planning_reply_extras keeps the choices and Program Library matches
--      that came with a reply, so a refresh does not lose them.
-- No existing row is changed. Rollback: 0049_darb_plan_consistency.down.sql.

begin;

do $$
begin
  if to_regclass('public.planning_decision_history') is null
     or to_regprocedure('public.planning_guard_retired_decisions()') is null
     or to_regprocedure('public.planning_attendance_decision_value(text)') is null then
    raise exception '0049 needs 0047 applied first';
  end if;
  if to_regprocedure('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)') is null then
    raise exception '0049 needs 0046 applied first';
  end if;
  if to_regclass('public.planning_accepted_resources') is null then
    raise exception '0049 needs 0048 applied first';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Decision history on every subject and every write path
-- ---------------------------------------------------------------------------
create or replace function public.planning_guard_retired_decisions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare synced jsonb;
begin
  if new.decisions is not distinct from old.decisions and new.expected_attendance is not distinct from old.expected_attendance then
    return new;
  end if;

  -- A structured attendance decision must be well formed (as 0047).
  if exists (select 1 from jsonb_array_elements(new.decisions) d where d->>'subject' = 'attendance' and (
      jsonb_typeof(d->'value') is distinct from 'number'
      or case when coalesce(d->>'value','') ~ '^[0-9]{1,6}$' then (d->>'value')::numeric not between 1 and 100000 else true end
      or d->>'text' is distinct from 'Expected attendance: ' || (d->>'value') || ' guests')
      and not exists (select 1 from jsonb_array_elements(old.decisions) prior where prior = d)) then
    raise exception 'invalid structured decision' using errcode = '22023';
  end if;

  -- The saved attendance is the single source of truth: a confirmed decision
  -- that states only an attendance is replaced when that figure changes.
  if new.expected_attendance is distinct from old.expected_attendance and new.expected_attendance is not null then
    select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into synced from (
      select ord, item, row_number() over (partition by lower(btrim(item ->> 'text')) order by ord) as copy from (
        select ord, case
          when d ->> 'status' = 'confirmed' and (
              (d ->> 'subject' = 'attendance' and d ->> 'value' is distinct from new.expected_attendance::text)
              or (not (d ? 'subject') and public.planning_attendance_decision_value(d ->> 'text') is distinct from new.expected_attendance
                  and public.planning_attendance_decision_value(d ->> 'text') is not null))
            then jsonb_build_object('id', gen_random_uuid()::text, 'text', 'Expected attendance: ' || new.expected_attendance || ' guests',
              'stage', d ->> 'stage', 'status', 'confirmed', 'subject', 'attendance', 'value', new.expected_attendance, 'replaces', d ->> 'id')
          else d end as item
        from jsonb_array_elements(new.decisions) with ordinality a(d, ord)
      ) mapped
    ) ranked
    -- Only the replacements made here may collapse; anything else that
    -- repeats is caught below.
    where copy = 1 or not (item ? 'replaces');
    new.decisions := synced;
  elsif new.expected_attendance is not null and exists (
    -- With the figure unchanged, a newly confirmed decision may not
    -- contradict it.
    select 1 from jsonb_array_elements(new.decisions) d
    where d ->> 'status' = 'confirmed'
      and coalesce(case when d ->> 'subject' = 'attendance' then (d ->> 'value')::integer end,
                   case when not (d ? 'subject') then public.planning_attendance_decision_value(d ->> 'text') end) <> new.expected_attendance
      and not exists (select 1 from jsonb_array_elements(old.decisions) prior
        where prior ->> 'id' = d ->> 'id' and prior ->> 'text' = d ->> 'text' and prior ->> 'status' = 'confirmed')
  ) then
    raise exception 'attendance must match the saved attendance' using errcode = '22023';
  end if;

  -- No new duplicates, by id or by text (as 0047).
  if exists (select 1 from (select d->>'id' as key,count(*) as n from jsonb_array_elements(new.decisions) d group by d->>'id') nn
      left join (select d->>'id' as key,count(*) as n from jsonb_array_elements(old.decisions) d group by d->>'id') oo on oo.key is not distinct from nn.key
      where nn.n > 1 and nn.n > coalesce(oo.n,0))
     or exists (select 1 from (select lower(btrim(d->>'text')) as key,count(*) as n from jsonb_array_elements(new.decisions) d group by lower(btrim(d->>'text'))) nn
      left join (select lower(btrim(d->>'text')) as key,count(*) as n from jsonb_array_elements(old.decisions) d group by lower(btrim(d->>'text'))) oo on oo.key is not distinct from nn.key
      where nn.n > 1 and nn.n > coalesce(oo.n,0)) then
    raise exception 'duplicate decision' using errcode = '22023';
  end if;

  -- Keep every confirmed decision that is no longer current. The explicit
  -- transition RPC of 0047 has already written its own row.
  insert into public.planning_decision_history(event_id, decision, disposition, replacement_id)
  select old.id, gone.d, case when gone.next_id is null then 'withdrawn' else 'superseded' end, gone.next_id
  from (
    select d, (select n ->> 'id' from jsonb_array_elements(new.decisions) n
               where n ->> 'replaces' = d ->> 'id' or (n ->> 'id' = d ->> 'id' and n ->> 'text' <> d ->> 'text') limit 1) as next_id
    from jsonb_array_elements(old.decisions) d
    where d ->> 'status' = 'confirmed'
      and not exists (select 1 from jsonb_array_elements(new.decisions) n
        where n ->> 'id' = d ->> 'id' and n ->> 'text' = d ->> 'text' and n ->> 'status' = 'confirmed')
  ) gone
  where not exists (select 1 from public.planning_decision_history h where h.event_id = old.id and h.decision = gone.d);
  return new;
end;
$$;
revoke all on function public.planning_guard_retired_decisions() from public, anon, authenticated;

-- With the trigger keeping history, an owner's own edit no longer needs a
-- special route. Version checking and ownership are unchanged.
create or replace function public.planning_update_event(p_event_id uuid, p_expected_version integer, p_patch jsonb)
returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  ev := public._planning_apply_patch(p_event_id, p_patch, 'manual');
  return query select ev.version, ev.updated_at;
end;
$$;
revoke all on function public.planning_update_event(uuid, integer, jsonb) from public, anon;
grant execute on function public.planning_update_event(uuid, integer, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. One transaction for one review
-- ---------------------------------------------------------------------------
create or replace function public.planning_apply_review(
  p_event_id uuid,
  p_expected_version integer,
  p_patch jsonb,
  p_accept_drafts uuid[] default '{}',
  p_dismiss_drafts uuid[] default '{}',
  p_accept_tasks uuid[] default '{}',
  p_dismiss_tasks uuid[] default '{}'
)
returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events; drafts uuid[]; reviewed uuid[]; n integer;
begin
  ev := public._planning_owned_event(p_event_id);
  if ev.status = 'archived' then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_expected_version is null or ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid request' using errcode = '22023'; end if;
  drafts := coalesce(p_accept_drafts, '{}') || coalesce(p_dismiss_drafts, '{}');
  reviewed := coalesce(p_accept_tasks, '{}') || coalesce(p_dismiss_tasks, '{}');
  if cardinality(drafts) > 50 or cardinality(reviewed) > 100
     or (select count(distinct x) from unnest(drafts) x) <> cardinality(drafts)
     or (select count(distinct x) from unnest(reviewed) x) <> cardinality(reviewed) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if p_patch = '{}'::jsonb and cardinality(drafts) = 0 and cardinality(reviewed) = 0 then
    raise exception 'nothing to save' using errcode = '22023';
  end if;

  -- Each item must belong to this event and still be waiting. Anything else
  -- means the review on screen is out of date.
  perform 1 from public.planning_pending_drafts d where d.id = any(drafts) and d.event_id = ev.id and d.state = 'pending' for update;
  get diagnostics n = row_count;
  if n <> cardinality(drafts) then raise exception 'review changed' using errcode = '40001'; end if;
  -- The server stored the generation version (including a verified same-turn
  -- memory write). Never substitute the caller's current review version.
  if cardinality(coalesce(p_accept_drafts, '{}')) > 0 and exists (
    select 1 from public.planning_pending_drafts d
    where d.id = any(p_accept_drafts)
      and (d.base_version is distinct from ev.version or jsonb_typeof(d.base_plan) is distinct from 'object'
           or not public._planning_items_ok(d.base_plan, 'plan'))
  ) then raise exception 'draft baseline invalid' using errcode = '40001'; end if;
  if jsonb_typeof(p_patch -> 'plan') = 'object' and exists (
    select 1 from jsonb_object_keys(p_patch -> 'plan') section(key)
    cross join lateral (
      select d.base_plan from public.planning_pending_drafts d
      where d.id = any(coalesce(p_accept_drafts, '{}')) and d.draft ? section.key
      order by d.created_at desc, d.id desc limit 1
    ) source
    where (ev.plan -> section.key) is distinct from (source.base_plan -> section.key)
      and (ev.plan -> section.key) is distinct from (p_patch -> 'plan' -> section.key)
  ) then raise exception 'draft plan changed; review again' using errcode = '40001'; end if;
  perform 1 from public.planning_tasks t where t.id = any(reviewed) and t.event_id = ev.id and t.status = 'suggested' for update;
  get diagnostics n = row_count;
  if n <> cardinality(reviewed) then raise exception 'review changed' using errcode = '40001'; end if;

  ev := public._planning_apply_patch(ev.id, p_patch, 'manual');
  update public.planning_pending_drafts d
     set state = case when d.id = any(coalesce(p_accept_drafts, '{}')) then 'accepted' else 'dismissed' end
   where d.id = any(drafts);
  update public.planning_tasks t set status = 'todo', updated_at = now() where t.id = any(coalesce(p_accept_tasks, '{}'));
  delete from public.planning_tasks t where t.id = any(coalesce(p_dismiss_tasks, '{}'));
  return query select ev.version, ev.updated_at;
end;
$$;
revoke all on function public.planning_apply_review(uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]) from public, anon;
grant execute on function public.planning_apply_review(uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. A draft can carry a whole plan
-- ---------------------------------------------------------------------------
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
     or (select count(*) from jsonb_object_keys(p_draft)) not between 1 and 8 then
    raise exception 'invalid draft' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_draft) loop
    if jsonb_typeof(p_draft -> k) <> 'string' or char_length(btrim(p_draft ->> k)) not between 1 and 4000 then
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
revoke all on function public.planning_server_store_draft(uuid, uuid, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.planning_server_store_draft(uuid, uuid, jsonb, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. What came with a reply
-- ---------------------------------------------------------------------------
create table if not exists public.planning_reply_extras (
  message_id    uuid primary key references public.planning_messages(id) on delete cascade,
  event_id      uuid not null references public.planning_events(id) on delete cascade,
  choices       jsonb not null default '[]'::jsonb,
  matches       jsonb not null default '[]'::jsonb,
  update_status text not null default 'none',
  created_at    timestamptz not null default now(),
  constraint planning_reply_extras_choices check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) <= 4),
  constraint planning_reply_extras_matches check (jsonb_typeof(matches) = 'array' and jsonb_array_length(matches) <= 6),
  constraint planning_reply_extras_status  check (update_status in ('none', 'ok', 'partial', 'unreadable'))
);
create index if not exists planning_reply_extras_event_idx on public.planning_reply_extras (event_id, created_at desc);
alter table public.planning_reply_extras enable row level security;
revoke all on public.planning_reply_extras from public, anon, authenticated;
grant select on public.planning_reply_extras to authenticated;
drop policy if exists planning_reply_extras_select_owner on public.planning_reply_extras;
create policy planning_reply_extras_select_owner on public.planning_reply_extras
  for select to authenticated using (public.is_approved() and exists (
    select 1 from public.planning_events e where e.id = event_id and e.owner_id = auth.uid()
  ));

-- Server only, for a completed turn of the user the server has verified.
create or replace function public.planning_server_store_reply_extras(p_user_id uuid, p_turn_id uuid, p_choices jsonb, p_matches jsonb, p_update_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.planning_ai_turns; item jsonb;
begin
  if p_user_id is null or not public._planning_user_approved(p_user_id) then raise exception 'not permitted' using errcode = '42501'; end if;
  select * into t from public.planning_ai_turns where id = p_turn_id and user_id = p_user_id;
  if not found or t.event_id is null or t.status <> 'completed' or t.assistant_message_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform public._planning_owned_event_for(p_user_id, t.event_id);
  if jsonb_typeof(p_choices) is distinct from 'array' or jsonb_typeof(p_matches) is distinct from 'array' then
    raise exception 'invalid extras' using errcode = '22023';
  end if;
  for item in select * from jsonb_array_elements(p_choices) loop
    if jsonb_typeof(item) <> 'string' or char_length(item #>> '{}') not between 1 and 220 then raise exception 'invalid extras' using errcode = '22023'; end if;
  end loop;
  for item in select * from jsonb_array_elements(p_matches) loop
    if jsonb_typeof(item) <> 'object' or item ->> 'id' !~ '^[0-9a-f-]{36}$' or char_length(coalesce(item ->> 'title', '')) not between 1 and 120
       or char_length(item::text) > 1500 then raise exception 'invalid extras' using errcode = '22023'; end if;
  end loop;
  insert into public.planning_reply_extras(message_id, event_id, choices, matches, update_status)
    values (t.assistant_message_id, t.event_id, p_choices, p_matches, p_update_status)
    on conflict (message_id) do update set choices = excluded.choices, matches = excluded.matches, update_status = excluded.update_status;
end;
$$;
revoke all on function public.planning_server_store_reply_extras(uuid, uuid, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.planning_server_store_reply_extras(uuid, uuid, jsonb, jsonb, text) to service_role;

-- The organiser has dealt with the matches or the notice under one reply.
create or replace function public.planning_dismiss_reply_extras(p_message_id uuid, p_what text)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.planning_reply_extras;
begin
  select * into x from public.planning_reply_extras where message_id = p_message_id;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;
  perform public._planning_owned_event(x.event_id);
  if p_what = 'matches' then update public.planning_reply_extras set matches = '[]'::jsonb where message_id = p_message_id;
  elsif p_what = 'notice' then update public.planning_reply_extras set update_status = 'none' where message_id = p_message_id;
  else raise exception 'invalid request' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.planning_dismiss_reply_extras(uuid, text) from public, anon;
grant execute on function public.planning_dismiss_reply_extras(uuid, text) to authenticated;

commit;
