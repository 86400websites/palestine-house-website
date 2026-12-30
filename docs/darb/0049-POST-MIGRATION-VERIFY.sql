-- Read-only check AFTER applying 0047, 0049, 0050 and 0051 to TEST.
-- Run as one script. It cannot change anything.
-- Every row with a "wanted" value must say ok = true. Rows 21 to 24 must
-- equal rows 20 to 23 noted from the preflight.
begin transaction read only;
with fn(sig, anon, member, server) as (
  values
  ('public.planning_update_event(uuid,integer,jsonb)', false, true, null::boolean),
  ('public.planning_apply_review(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[])', false, true, null),
  ('public.planning_transition_decision(uuid,integer,text,text,integer)', false, true, null),
  ('public.planning_resolve_draft(uuid,boolean,jsonb)', false, true, null),
  ('public.planning_dismiss_reply_extras(uuid,text)', false, true, null),
  ('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)', false, false, true),
  ('public.planning_server_store_reply_extras(uuid,uuid,jsonb,jsonb,text)', false, false, true),
  ('public.planning_server_accept_resources(uuid,uuid,integer,uuid[],jsonb)', false, false, true),
  ('public.program_library_contacts_for_user(uuid)', false, false, true),
  ('public.get_program_library_entries()', false, true, null)
), checks(n, item, wanted, found) as (
  select 1, 'decision guard is in place', 'true', exists (select 1 from pg_trigger where tgname = 'planning_guard_retired_decisions' and tgrelid = 'public.planning_events'::regclass and tgenabled = 'O')::text
  union all select 2, 'row security is on for every planning table', 'true', (select bool_and(c.relrowsecurity) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'planning\_%')::text
  union all select 3, 'history and reply extras: one owner-only read policy each', '2', (select count(*) from pg_policies where schemaname = 'public' and tablename in ('planning_decision_history', 'planning_reply_extras') and cmd = 'SELECT' and roles = '{authenticated}' and qual like '%auth.uid()%')::text
  union all select 4, 'members cannot write history or extras directly', 'false', (select bool_or(has_table_privilege(r, t, p)) from unnest(array['anon', 'authenticated']) r, unnest(array['public.planning_decision_history', 'public.planning_reply_extras']) t, unnest(array['INSERT', 'UPDATE', 'DELETE']) p)::text
  union all select 5, 'visitors cannot read history or extras', 'false', (has_table_privilege('anon', 'public.planning_decision_history', 'SELECT') or has_table_privilege('anon', 'public.planning_reply_extras', 'SELECT'))::text
  union all select 6, 'no planning function still answers conflicts with 40001', '0', (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'planning\_%' and p.prosrc like '%40001%')::text
  union all select 7, 'the member listing no longer reads contact fields', 'false', (select p.prosrc ~ 'e\.(email|mobile)' from pg_proc p where p.oid = to_regprocedure('public.get_program_library_entries()'))::text
  union all select 8, 'signed-out visitors can run no planning function', '0', (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'planning\_%' and has_function_privilege('anon', p.oid, 'execute'))::text
  union all select 9, '0045 is still not applied', 'false', exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'planning_server_save_explicit_attendance')::text
  union all select 10 + row_number() over (order by sig)::int, 'access: ' || sig, 'as designed',
    case when to_regprocedure(sig) is null then 'missing'
         when has_function_privilege('anon', to_regprocedure(sig), 'execute') = anon
          and has_function_privilege('authenticated', to_regprocedure(sig), 'execute') = member
          and (server is null or has_function_privilege('service_role', to_regprocedure(sig), 'execute') = server)
         then 'as designed' else 'different' end from fn
  union all select 21, 'events', null, (select count(*) from public.planning_events)::text
  union all select 22, 'messages', null, (select count(*) from public.planning_messages)::text
  union all select 23, 'tasks', null, (select count(*) from public.planning_tasks)::text
  union all select 24, 'fingerprint of all event rows', null, (select coalesce(md5(string_agg(e.id::text || e.version || md5(e.decisions::text || e.plan::text || coalesce(e.expected_attendance::text, '')), ',' order by e.id)), 'none') from public.planning_events e)
)
select n, item, wanted, found, case when wanted is null then null else wanted = found end as ok from checks order by n;
rollback;
