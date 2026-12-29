-- Local proposal only. Review and test before applying to TEST.
-- Reconciliation: before using affected events, inspect their confirmed
-- attendance decisions and structured attendance with the owner. For each
-- conflict the owner must explicitly choose the current value and use the
-- decision transition to retire each other entry. The transition preserves
-- the old JSON in history. Do not delete or rewrite legacy records in bulk.
-- Until reconciled, legacy conflicting entries remain visible and must not be
-- treated as a reliable current plan. Ambiguous text also needs owner review.
begin;
create table if not exists public.planning_decision_history (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.planning_events(id) on delete cascade,
  decision jsonb not null,
  disposition text not null check (disposition in ('superseded', 'withdrawn')),
  replacement_id text,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(decision) = 'object'),
  check ((disposition = 'superseded') = (replacement_id is not null))
);
alter table public.planning_decision_history enable row level security;
revoke all on public.planning_decision_history from public, anon, authenticated;
grant select on public.planning_decision_history to authenticated;
drop policy if exists planning_decision_history_select_owner on public.planning_decision_history;
create policy planning_decision_history_select_owner on public.planning_decision_history
  for select to authenticated using (public.is_approved() and exists (
    select 1 from public.planning_events e where e.id = event_id and e.owner_id = auth.uid()
  ));

-- Recognise only numeric attendance statements; do not guess the subject of
-- other free-text decisions. Ambiguous statements remain for human review.
create function public.planning_attendance_decision_value(p_text text) returns integer
language plpgsql immutable set search_path = '' as $$
declare matched text[]; value numeric; normalized text;
begin
  if p_text is null then return null; end if;
  normalized := lower(btrim(translate(p_text, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')));
  matched := regexp_match(normalized, '^(?:(?:expected|estimated)[[:space:]]+)?attendance[[:space:]]*(?::|=|is|of)?[[:space:]]*([0-9]{1,6})(?:[[:space:]]+(?:guests?|attendees?|people|participants?))?(?:[[:space:]]+at[[:space:]]+[^0-9£$€]{1,120})?[[:space:]]*[.!]?$');
  if matched is null then matched := regexp_match(normalized, '^(?:we[[:space:]]+expect|expecting)[[:space:]]+([0-9]{1,6})[[:space:]]+(?:guests?|attendees?|people|participants?)[[:space:]]*[.!]?$'); end if;
  if matched is null then matched := regexp_match(normalized, '^([0-9]{1,6})[[:space:]]+(?:guests?|attendees?|people|participants?)(?:[[:space:]]+(?:expected|attending))?[[:space:]]*[.!]?$'); end if;
  if matched is null then matched := regexp_match(normalized, '^(?:الحضور(?:[[:space:]]+المتوقع)?|عدد[[:space:]]+(?:الحضور|الضيوف))[[:space:]]*(?::|=)?[[:space:]]*([0-9]{1,6})(?:[[:space:]]+(?:ضيفاً|ضيف|ضيوف|شخصاً|شخص))?(?:[[:space:]]+في[[:space:]]+[^0-9£$€]{1,120})?[[:space:]]*[.!؟]?$'); end if;
  if matched is null then return null; end if;
  value := matched[1]::numeric;
  if value not between 1 and 100000 then return null; end if;
  return value::integer;
end;
$$;
revoke all on function public.planning_attendance_decision_value(text) from public, anon, authenticated;

-- Normal event edits cannot remove or rewrite an active confirmed decision.
-- Explicit transitions below use the same locked event and retain history.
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

-- Block a later AI update or generic patch from restoring retired decisions.
create function public.planning_guard_retired_decisions() returns trigger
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
revoke all on function public.planning_guard_retired_decisions() from public, anon, authenticated;
create trigger planning_guard_retired_decisions before update of decisions, expected_attendance on public.planning_events
  for each row execute function public.planning_guard_retired_decisions();

create function public.planning_transition_decision(p_event_id uuid, p_expected_version integer, p_decision_id text, p_replacement text, p_attendance integer default null)
returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events; old_decision jsonb; next_decisions jsonb; replacement_id text; replacement_text text;
begin
  ev := public._planning_owned_event(p_event_id);
  if ev.status = 'archived' then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_expected_version is null or ev.version <> p_expected_version then raise exception 'version conflict' using errcode = '40001'; end if;
  if (select count(*) from jsonb_array_elements(ev.decisions) d where d ->> 'id' = p_decision_id) <> 1 then
    raise exception 'ambiguous decision' using errcode = '22023';
  end if;
  select d into old_decision from jsonb_array_elements(ev.decisions) d
    where d ->> 'id' = p_decision_id and d ->> 'status' = 'confirmed';
  if old_decision is null then raise exception 'invalid decision' using errcode = '22023'; end if;
  replacement_text := nullif(btrim(p_replacement), '');
  if p_attendance is not null and (p_attendance not between 1 and 100000 or replacement_text is null) then
    raise exception 'invalid attendance' using errcode = '22023';
  end if;
  if p_attendance is not null and replacement_text is distinct from 'Expected attendance: ' || p_attendance || ' guests' then
    raise exception 'attendance replacement must use canonical text' using errcode = '22023';
  end if;
  if p_attendance is not null and (
    ((old_decision ->> 'subject' = 'attendance' and old_decision ->> 'value' = ev.expected_attendance::text)
      or (not (old_decision ? 'subject') and public.planning_attendance_decision_value(old_decision ->> 'text') = ev.expected_attendance)
      or (not (old_decision ? 'subject') and public.planning_attendance_decision_value(old_decision ->> 'text') is not null
        and p_attendance = ev.expected_attendance and exists (select 1 from jsonb_array_elements(ev.decisions) d
          where d->>'id' <> p_decision_id and d->>'status' = 'confirmed' and lower(btrim(d->>'text')) = lower(replacement_text)))) is not true or
    not (replacement_text ~ ('(^|[^0-9])' || p_attendance::text || '([^0-9]|$)'))
  ) then raise exception 'attendance must match the selected decisions' using errcode = '22023'; end if;
  if p_replacement is not null and (replacement_text is null or char_length(replacement_text) > 500) then
    raise exception 'invalid replacement' using errcode = '22023';
  end if;
  if replacement_text is not null then
    if lower(replacement_text) = lower(btrim(old_decision ->> 'text')) and (p_attendance is null or p_attendance is not distinct from ev.expected_attendance) then
      return query select ev.version, ev.updated_at;
      return;
    end if;
    select d ->> 'id' into replacement_id from jsonb_array_elements(ev.decisions) d
      where d ->> 'id' <> p_decision_id and lower(btrim(d ->> 'text')) = lower(replacement_text) limit 1;
    if replacement_id is null then replacement_id := gen_random_uuid()::text; end if;
  end if;
  insert into public.planning_decision_history(event_id, decision, disposition, replacement_id)
    values (ev.id, old_decision, case when replacement_text is null then 'withdrawn' else 'superseded' end, replacement_id);
  select coalesce(jsonb_agg(case when d ->> 'id' = replacement_id and d ->> 'status' <> 'confirmed' then jsonb_set(d, '{status}', '"confirmed"'::jsonb) || case when p_attendance is null then '{}'::jsonb else jsonb_build_object('subject', 'attendance', 'value', p_attendance) end else d end order by ord), '[]'::jsonb) into next_decisions
    from jsonb_array_elements(ev.decisions) with ordinality a(d, ord) where d ->> 'id' <> p_decision_id;
  if replacement_text is not null and not exists (select 1 from jsonb_array_elements(next_decisions) d where d ->> 'id' = replacement_id) then
    next_decisions := next_decisions || jsonb_build_array(jsonb_build_object('id', replacement_id, 'text', replacement_text, 'stage', old_decision ->> 'stage', 'status', 'confirmed') ||
      case when p_attendance is null then '{}'::jsonb else jsonb_build_object('subject', 'attendance', 'value', p_attendance) end);
  end if;
  ev := public._planning_apply_patch(ev.id, jsonb_build_object('decisions', next_decisions) ||
    case when p_attendance is null then '{}'::jsonb else jsonb_build_object('expected_attendance', p_attendance) end, 'manual');
  return query select ev.version, ev.updated_at;
end;
$$;
revoke all on function public.planning_transition_decision(uuid, integer, text, text, integer) from public, anon;
grant execute on function public.planning_transition_decision(uuid, integer, text, text, integer) to authenticated;

-- Explicitly approve one pending attendance proposal together with a durable
-- plan draft. All operations share the caller transaction and event row lock.
create function public.planning_resolve_draft_attendance(p_draft_id uuid, p_edited jsonb, p_proposal_id text, p_decision_id text, p_reviewed_attendance integer)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.planning_pending_drafts; ev public.planning_events; proposal jsonb; previous jsonb; proposed integer; remaining jsonb;
begin
  if auth.uid() is null or not public.is_approved() then raise exception 'not permitted' using errcode = '42501'; end if;
  select * into d from public.planning_pending_drafts where id = p_draft_id;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;
  ev := public._planning_owned_event(d.event_id);
  select * into strict d from public.planning_pending_drafts where id = p_draft_id for update;
  if d.state <> 'pending' or ev.status = 'archived' then raise exception 'invalid draft' using errcode = '22023'; end if;
  if ev.version <> d.base_version or ev.expected_attendance is distinct from p_reviewed_attendance then raise exception 'version conflict' using errcode = '40001'; end if;
  if (select count(*) from jsonb_array_elements(ev.proposals) p where p->>'id' = p_proposal_id and p->>'field' = 'expected_attendance') <> 1 then raise exception 'invalid proposal' using errcode = '22023'; end if;
  select p into proposal from jsonb_array_elements(ev.proposals) p where p->>'id' = p_proposal_id and p->>'field' = 'expected_attendance';
  if proposal->>'value' !~ '^[0-9]{1,6}$' then raise exception 'invalid attendance' using errcode = '22023'; end if;
  proposed := (proposal->>'value')::integer;
  if proposed not between 1 and 100000 or proposed = ev.expected_attendance then raise exception 'invalid attendance' using errcode = '22023'; end if;
  if (select count(*) from jsonb_array_elements(ev.decisions) x where x->>'id'=p_decision_id and x->>'status'='confirmed') <> 1 then raise exception 'invalid decision' using errcode = '22023'; end if;
  select x into previous from jsonb_array_elements(ev.decisions) x where x->>'id'=p_decision_id and x->>'status'='confirmed';
  -- Older records have no identity. Permit only an organiser-selected,
  -- unambiguous legacy value that also equals the saved structured fact.
  if ((previous->>'subject' = 'attendance' and previous->>'value' = ev.expected_attendance::text)
    or (not (previous ? 'subject') and public.planning_attendance_decision_value(previous->>'text') = ev.expected_attendance)) is not true then
    raise exception 'attendance decision needs reconciliation' using errcode = '22023';
  end if;
  perform public.planning_resolve_draft(p_draft_id, true, p_edited);
  select pe.* into ev from public.planning_events pe where pe.id = ev.id;
  perform public.planning_transition_decision(ev.id, ev.version, p_decision_id, 'Expected attendance: ' || proposed || ' guests', proposed);
  select coalesce(jsonb_agg(p order by ord), '[]'::jsonb) into remaining from jsonb_array_elements(ev.proposals) with ordinality q(p,ord) where p->>'id' <> p_proposal_id;
  perform public._planning_apply_patch(ev.id, jsonb_build_object('proposals', remaining), 'manual');
end;
$$;
revoke all on function public.planning_resolve_draft_attendance(uuid, jsonb, text, text, integer) from public, anon;
grant execute on function public.planning_resolve_draft_attendance(uuid, jsonb, text, text, integer) to authenticated;
commit;
