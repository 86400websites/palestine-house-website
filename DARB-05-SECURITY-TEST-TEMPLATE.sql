-- DARB-05 — 0035 security test, SINGLE-RESULT version (based on
-- supabase/sql/verification/0035_verify_TEST_db_only.sql). TEST ONLY.
-- Original header follows.
-- 0035_verify_TEST_db_only.sql
-- EP1 event-planning security proof — NON-PRODUCTION (TEST) database ONLY,
-- AFTER applying ../migrations/0035_event_planning.up.sql.
--
-- This is a TEST HELPER, not a migration. It role-simulates anon, a pending
-- partner, two approved partners and a revoked partner against every planning
-- table and RPC, prints one row per check (scenario · expected · observed ·
-- pass), then DELETES everything it created (the Supabase SQL Editor does not
-- reliably honour a hand-written begin…rollback, so cleanup is by explicit
-- delete — the S3/0008 lesson). Re-runnable and self-cleaning. Every row must
-- read pass = true.
--
-- PREREQUISITE — three real TEST users (two approved, one pending):
--   select p.id, p.is_approved, (select email from auth.users u where u.id = p.id)
--   from public.profiles p order by p.is_approved desc;
-- Replace APPROVED_A_UUID, APPROVED_B_UUID, PENDING_UUID below (keep the quotes).
-- Section 5 temporarily sets APPROVED_A's is_approved to false and restores it
-- to true before the function returns.

create or replace function pg_temp.ep_as(p_user text)
returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  if p_user is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('role', 'anon', true);
  else
    perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
    perform set_config('request.jwt.claim.sub', p_user, true);
    perform set_config('role', 'authenticated', true);
  end if;
end;
$$;

create or replace function pg_temp.ep_reset()
returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

create or replace function pg_temp.ep_matrix()
returns table(scenario text, expected text, observed text, pass boolean)
language plpgsql as $fn$
declare
  a     constant text := 'APPROVED_A_UUID';
  b     constant text := 'APPROVED_B_UUID';
  pend  constant text := 'PENDING_UUID';
  t0    timestamptz := now();
  ev_a  uuid; ev_a2 uuid; ev_p uuid; task_a uuid; turn1 uuid; turn2 uuid;
  c1    uuid := gen_random_uuid();
  c2    uuid := gen_random_uuid();
  m1    uuid := gen_random_uuid();
  m2    uuid := gen_random_uuid();
  m3    uuid := gen_random_uuid();
  n int; v int; obs text; ok boolean; st text; r record; fn text;
begin
  -- Seed (as the table owner): an event owned by the PENDING user, standing in
  -- for data left behind by a partner whose approval was later revoked.
  insert into public.planning_events (owner_id, title) values (pend::uuid, '__ep_seed__ pending')
  returning id into ev_p;

  -- -----------------------------------------------------------------------
  -- 1. anon: no table access, no RPC access
  -- -----------------------------------------------------------------------
  foreach fn in array array['planning_events', 'planning_messages', 'planning_tasks',
                            'planning_user_settings', 'planning_ai_turns'] loop
    perform pg_temp.ep_as(null);
    begin execute format('select count(*) from public.%I', fn) into n; obs := 'rows=' || n; ok := false;
    exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
              when others then obs := sqlstate; ok := false; end;
    perform pg_temp.ep_reset();
    scenario := 'anon'; expected := 'DENIED 42501'; observed := fn || ' -> ' || obs; pass := ok; return next;
  end loop;

  perform pg_temp.ep_as(null);
  begin perform public.planning_create_event(gen_random_uuid(), '__ep_seed__ anon'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'anon'; expected := 'DENIED 42501'; observed := 'planning_create_event -> ' || obs; pass := ok; return next;

  perform pg_temp.ep_as(null);
  begin perform * from public.planning_claim_ai_turn(ev_p, gen_random_uuid(), 'hi'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'anon'; expected := 'DENIED 42501'; observed := 'planning_claim_ai_turn -> ' || obs; pass := ok; return next;

  -- -----------------------------------------------------------------------
  -- 2. pending partner: sees nothing, can write nothing — even its own row
  -- -----------------------------------------------------------------------
  perform pg_temp.ep_as(pend);
  select count(*) into n from public.planning_events;
  perform pg_temp.ep_reset();
  scenario := 'pending'; expected := '0 events visible (own row exists)'; observed := 'rows=' || n; pass := (n = 0); return next;

  perform pg_temp.ep_as(pend);
  begin perform public.planning_create_event(gen_random_uuid(), '__ep_seed__ pending create'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'pending'; expected := 'DENIED 42501'; observed := 'planning_create_event -> ' || obs; pass := ok; return next;

  perform pg_temp.ep_as(pend);
  begin perform * from public.planning_update_event(ev_p, null, '{"title":"x"}'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'pending'; expected := 'DENIED 42501'; observed := 'planning_update_event(own) -> ' || obs; pass := ok; return next;

  perform pg_temp.ep_as(pend);
  begin perform public.planning_set_ai_consent('v1', true); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'pending'; expected := 'DENIED 42501'; observed := 'planning_set_ai_consent -> ' || obs; pass := ok; return next;

  -- -----------------------------------------------------------------------
  -- 3. approved A: the full happy path
  -- -----------------------------------------------------------------------
  perform pg_temp.ep_as(a);
  ev_a := public.planning_create_event(c1, '__ep_seed__ Cultural evening', 'Cultural evening',
                                       'A Palestinian cultural evening for families');
  ev_a2 := public.planning_create_event(c1, '__ep_seed__ duplicate submit');
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'create is idempotent on client id'; observed := (ev_a = ev_a2)::text;
  pass := (ev_a is not null and ev_a = ev_a2); return next;

  select count(*) into n from public.planning_messages where event_id = ev_a and role = 'user';
  scenario := 'approved A'; expected := 'first message stored once'; observed := 'messages=' || n; pass := (n = 1); return next;

  perform pg_temp.ep_as(a);
  select u.version into v from public.planning_update_event(ev_a, 1,
    '{"expected_attendance": 50, "budget_amount": 500, "currency": "gbp", "venue": "Community hall"}') u;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'manual update -> version 2'; observed := 'version=' || v; pass := (v = 2); return next;

  perform pg_temp.ep_as(a);
  begin perform * from public.planning_update_event(ev_a, 1, '{"venue":"Stale write"}'); obs := 'ACCEPTED'; ok := false;
  exception when serialization_failure then obs := '40001 conflict'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'stale version refused 40001'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  begin perform * from public.planning_update_event(ev_a, null, ('{"owner_id":"' || b || '"}')::jsonb); obs := 'ACCEPTED'; ok := false;
  exception when invalid_parameter_value then obs := '22023 unknown field'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'owner_id cannot be patched'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  begin insert into public.planning_events (owner_id, title) values (a::uuid, '__ep_seed__ direct'); obs := 'INSERTED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'direct table insert denied'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  select s.status into st from public.planning_claim_ai_turn(ev_a, m1, 'Hello') s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'consent_required before consent'; observed := st; pass := (st = 'consent_required'); return next;

  perform pg_temp.ep_as(a);
  perform public.planning_set_ai_consent('2026-12', true);
  select s.status, s.turn_id into st, turn1 from public.planning_claim_ai_turn(ev_a, m1, 'Hello', 2, 100) s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'claim ok after consent'; observed := st; pass := (st = 'ok' and turn1 is not null); return next;

  perform pg_temp.ep_as(a);
  select s.status into st from public.planning_claim_ai_turn(ev_a, m2, 'Second, too soon') s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'busy while a turn is in flight'; observed := st; pass := (st = 'busy'); return next;

  perform pg_temp.ep_as(a);
  perform public.planning_finish_ai_turn(turn1, 'completed', gen_random_uuid(), 'What would you like guests to feel?', false, null);
  select s.status into st from public.planning_claim_ai_turn(ev_a, m1, 'Hello') s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'resend of answered message = duplicate'; observed := st; pass := (st = 'duplicate'); return next;

  select count(*) into n from public.planning_messages where event_id = ev_a and client_id = m1;
  scenario := 'approved A'; expected := 'user message stored exactly once'; observed := 'rows=' || n; pass := (n = 1); return next;

  -- AI update: tries to overwrite a manual fact, fills an empty one, keeps
  -- confirmed decisions.
  perform pg_temp.ep_as(a);
  select e.version into v from public.planning_events e where e.id = ev_a;
  perform * from public.planning_apply_ai_update(turn1, v,
    '{"venue":"AI venue","audience":"Families and first-time visitors","summary":"Evening for 50",
      "decisions":[{"id":"d1","text":"Food, music and storytelling","stage":"idea","status":"confirmed"}]}',
    '[{"title":"Shortlist two venues","stage":"logistics"}]');
  select e.venue, e.audience, e.field_sources ->> 'audience' as audience_source into r from public.planning_events e where e.id = ev_a;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'AI cannot overwrite manual venue';
  observed := 'venue=' || r.venue; pass := (r.venue = 'Community hall'); return next;
  scenario := 'approved A'; expected := 'AI fills empty audience (source conversation)';
  observed := coalesce(r.audience, 'null') || ' / ' || coalesce(r.audience_source, 'null');
  pass := (r.audience is not null and r.audience_source = 'conversation'); return next;

  select count(*) into n from public.planning_tasks where event_id = ev_a and status = 'suggested' and source = 'assistant';
  scenario := 'approved A'; expected := 'AI task added as suggested'; observed := 'rows=' || n; pass := (n = 1); return next;

  perform pg_temp.ep_as(a);
  begin perform * from public.planning_apply_ai_update(turn1, null, '{}'); obs := 'ACCEPTED'; ok := false;
  exception when invalid_parameter_value then obs := '22023 already applied'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'a turn applies once'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  select s.status, s.turn_id into st, turn2 from public.planning_claim_ai_turn(ev_a, m2, 'Can we drop the music?', 2, 100) s;
  perform public.planning_finish_ai_turn(turn2, 'completed', gen_random_uuid(), 'Of course.', false, null);
  begin
    perform * from public.planning_apply_ai_update(turn2, null, '{"decisions":[]}');
    obs := 'ACCEPTED'; ok := false;
  exception when invalid_parameter_value then obs := '22023 refused'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'AI cannot remove a confirmed decision'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  select s.status into st from public.planning_claim_ai_turn(ev_a, m3, 'Third in a minute', 2, 100) s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'rate_limited_minute at limit 2'; observed := st; pass := (st = 'rate_limited_minute'); return next;

  select count(*) into n from public.planning_messages where event_id = ev_a and client_id = m3;
  scenario := 'approved A'; expected := 'rate-limited message not stored'; observed := 'rows=' || n; pass := (n = 0); return next;

  perform pg_temp.ep_as(a);
  task_a := public.planning_upsert_task(ev_a, null, gen_random_uuid(), 'Book the hall', 'logistics', 'todo');
  perform public.planning_upsert_task(ev_a, task_a, null, 'Book the hall', 'logistics', 'done');
  select t.status into st from public.planning_tasks t where t.id = task_a;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'task create + complete'; observed := coalesce(st, 'null'); pass := (st = 'done'); return next;

  perform pg_temp.ep_as(a);
  select s.status into st from public.planning_set_status(ev_a, 'archived') s;
  select s.status into obs from public.planning_set_status(ev_a, 'restore') s;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'archive then restore to planning'; observed := st || ' -> ' || obs;
  pass := (st = 'archived' and obs = 'planning'); return next;

  -- -----------------------------------------------------------------------
  -- 4. approved B: cannot see or touch A's event, messages, tasks or turns
  -- -----------------------------------------------------------------------
  perform pg_temp.ep_as(b);
  select count(*) into n from public.planning_events where id = ev_a;
  perform pg_temp.ep_reset();
  scenario := 'approved B'; expected := '0 rows of A''s event'; observed := 'rows=' || n; pass := (n = 0); return next;

  perform pg_temp.ep_as(b);
  select count(*) into n from public.planning_messages where event_id = ev_a;
  perform pg_temp.ep_reset();
  scenario := 'approved B'; expected := '0 of A''s messages'; observed := 'rows=' || n; pass := (n = 0); return next;

  perform pg_temp.ep_as(b);
  select count(*) into n from public.planning_tasks where event_id = ev_a;
  perform pg_temp.ep_reset();
  scenario := 'approved B'; expected := '0 of A''s tasks'; observed := 'rows=' || n; pass := (n = 0); return next;

  foreach fn in array array['update', 'claim', 'delete', 'task', 'deltask', 'status', 'finish', 'apply'] loop
    perform pg_temp.ep_as(b);
    begin
      case fn
        when 'update'  then perform * from public.planning_update_event(ev_a, null, '{"title":"hijack"}');
        when 'claim'   then perform * from public.planning_claim_ai_turn(ev_a, gen_random_uuid(), 'hijack');
        when 'delete'  then perform public.planning_delete_event(ev_a, 'delete');
        when 'task'    then perform public.planning_upsert_task(ev_a, null, gen_random_uuid(), 'x', 'idea', 'todo');
        when 'deltask' then perform public.planning_delete_task(task_a);
        when 'status'  then perform * from public.planning_set_status(ev_a, 'completed');
        when 'finish'  then perform public.planning_finish_ai_turn(turn2, 'completed', gen_random_uuid(), 'x', false, null);
        when 'apply'   then perform * from public.planning_apply_ai_update(turn1, null, '{}');
      end case;
      obs := 'NOT-DENIED'; ok := false;
    exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
              when others then obs := sqlstate; ok := false; end;
    perform pg_temp.ep_reset();
    scenario := 'approved B'; expected := 'DENIED 42501'; observed := fn || ' on A''s event -> ' || obs; pass := ok; return next;
  end loop;

  perform pg_temp.ep_as(b);
  begin select count(*) into n from public.planning_ai_turns; obs := 'rows=' || n; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved B'; expected := 'planning_ai_turns not readable'; observed := obs; pass := ok; return next;

  select title into st from public.planning_events where id = ev_a;
  scenario := 'approved B'; expected := 'A''s title unchanged'; observed := st; pass := (st not like '%hijack%'); return next;

  -- -----------------------------------------------------------------------
  -- 5. revoked: A loses access on the very next request
  -- -----------------------------------------------------------------------
  update public.profiles set is_approved = false where id = a::uuid;
  perform pg_temp.ep_as(a);
  select count(*) into n from public.planning_events where id = ev_a;
  begin perform * from public.planning_update_event(ev_a, null, '{"title":"after revoke"}'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  update public.profiles set is_approved = true where id = a::uuid;
  scenario := 'revoked A'; expected := '0 rows and DENIED'; observed := 'rows=' || n || ', update ' || obs;
  pass := (n = 0 and ok); return next;

  -- -----------------------------------------------------------------------
  -- 6. delete: needs explicit confirmation, then cascades
  -- -----------------------------------------------------------------------
  perform pg_temp.ep_as(a);
  begin perform public.planning_delete_event(ev_a, 'yes'); obs := 'DELETED'; ok := false;
  exception when invalid_parameter_value then obs := '22023 confirmation required'; ok := true;
            when others then obs := sqlstate; ok := false; end;
  perform pg_temp.ep_reset();
  scenario := 'approved A'; expected := 'delete refused without confirmation'; observed := obs; pass := ok; return next;

  perform pg_temp.ep_as(a);
  perform public.planning_delete_event(ev_a, 'delete');
  perform pg_temp.ep_reset();
  select (select count(*) from public.planning_events where id = ev_a)
       + (select count(*) from public.planning_messages where event_id = ev_a)
       + (select count(*) from public.planning_tasks where event_id = ev_a) into n;
  scenario := 'approved A'; expected := 'event, messages and tasks gone'; observed := 'remaining=' || n; pass := (n = 0); return next;

  select count(*) into n from public.planning_ai_turns where id in (turn1, turn2) and event_id is null;
  scenario := 'approved A'; expected := 'turn rows kept content-free, event nulled'; observed := 'rows=' || n; pass := (n = 2); return next;

  -- -----------------------------------------------------------------------
  -- Cleanup (explicit, not rollback)
  -- -----------------------------------------------------------------------
  delete from public.planning_events where title like '\_\_ep\_seed\_\_%';
  delete from public.planning_ai_turns where user_id in (a::uuid, b::uuid, pend::uuid) and created_at >= t0;
  delete from public.planning_user_settings where user_id = a::uuid and ai_consent_version = '2026-12';

  -- Final rows (single-result version): cleanup and approval restored.
  select count(*) into n from public.planning_events where title like '\_\_ep\_seed\_\_%';
  scenario := 'cleanup'; expected := '0 leftover seed events'; observed := 'leftover=' || n; pass := (n = 0); return next;
  select count(*) into n from public.planning_ai_turns where user_id in (a::uuid, b::uuid, pend::uuid) and created_at >= t0;
  scenario := 'cleanup'; expected := '0 leftover test AI-turn rows'; observed := 'leftover=' || n; pass := (n = 0); return next;
  select count(*) into n from public.profiles where id = a::uuid and is_approved;
  scenario := 'cleanup'; expected := 'approved A is still approved'; observed := 'approved=' || (n = 1)::text; pass := (n = 1); return next;
  select count(*) into n from public.profiles where id = pend::uuid and not is_approved;
  scenario := 'cleanup'; expected := 'pending account is still pending'; observed := 'pending=' || (n = 1)::text; pass := (n = 1); return next;
end;
$fn$;

-- One result set: 48 security checks + 4 cleanup checks = 52 rows, all pass = true.
select row_number() over () as n, * from pg_temp.ep_matrix();
