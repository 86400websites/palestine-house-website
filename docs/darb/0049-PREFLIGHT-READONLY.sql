-- Read-only check BEFORE applying 0047, 0049, 0050 and 0051 to TEST.
-- Run as one script. It cannot change anything: the transaction is read only
-- and ends in a rollback. No event text, names or contact details are shown.
-- Go ahead only when every row with a "wanted" value says ok = true.
begin transaction read only;
with checks(n, item, wanted, found) as (
  values
  (1, 'planning_events exists', 'true', (to_regclass('public.planning_events') is not null)::text),
  (2, '0036 AI turns exist', 'true', (to_regclass('public.planning_ai_turns') is not null)::text),
  (3, '0037-0039 Program Library exists', 'true', (to_regprocedure('public.get_program_library_entries()') is not null and to_regprocedure('public._program_library_user_is_approved(uuid)') is not null)::text),
  (4, '0046 pending drafts applied', 'true', (to_regprocedure('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)') is not null)::text),
  (5, '0048 accepted resources applied', 'true', (to_regclass('public.planning_accepted_resources') is not null)::text),
  (6, '0045 is NOT applied (experimental)', 'false', exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'planning_server_save_explicit_attendance')::text),
  (7, '0047 not applied yet (history table absent)', 'false', (to_regclass('public.planning_decision_history') is not null)::text),
  (8, '0047 not applied yet (guard absent)', 'false', exists (select 1 from pg_trigger where tgname = 'planning_guard_retired_decisions' and not tgisinternal)::text),
  (9, '0049 not applied yet', 'false', (to_regprocedure('public.planning_apply_review(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[])') is not null)::text),
  (10, '0050 not applied yet', 'false', (to_regprocedure('public.program_library_contacts_for_user(uuid)') is not null)::text),
  (11, 'row security is on for every planning table', 'true', (select bool_and(c.relrowsecurity) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'planning\_%')::text),
  (12, 'signed-out visitors can run no planning function', '0', (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'planning\_%' and has_function_privilege('anon', p.oid, 'execute'))::text),
  -- Information, to compare afterwards. Pause Beta use while applying.
  (20, 'events', null, (select count(*) from public.planning_events)::text),
  (21, 'messages', null, (select count(*) from public.planning_messages)::text),
  (22, 'tasks', null, (select count(*) from public.planning_tasks)::text),
  (23, 'fingerprint of all event rows', null, (select coalesce(md5(string_agg(e.id::text || e.version || md5(e.decisions::text || e.plan::text || coalesce(e.expected_attendance::text, '')), ',' order by e.id)), 'none') from public.planning_events e)),
  (24, 'functions that hang on a version conflict (0051 fixes)', null, (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'planning\_%' and p.prosrc like '%40001%')::text)
)
select n, item, wanted, found, case when wanted is null then null else wanted = found end as ok from checks order by n;
rollback;
