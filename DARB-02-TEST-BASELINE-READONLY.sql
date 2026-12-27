-- Darb 0035 — TEST baseline check. READ-ONLY: catalog metadata and row COUNTS
-- only (no names, emails or content). Run on palestine-house-test-database
-- (sdszcralogcrujtyghig) AFTER DARB-01-PREFLIGHT-READONLY.sql and BEFORE 0035.
-- It covers what the preflight does not: that TEST carries the 0033/0034
-- baseline the 0035 postcheck asserts, the content RPCs the app reads, the
-- signup trigger that creates profiles, and the robot accounts. Safe on any
-- project, but it is meant for TEST.
with
  app_rpcs(sig) as (values
    ('public.get_my_profile()'), ('public.get_platform_sections()'),
    ('public.is_admin()'), ('public.set_my_account(text,boolean)')
  ),
  missing_rpcs as (
    select string_agg(sig, ', ') items from app_rpcs
    where to_regprocedure(sig) is null
  ),
  content_rpcs as (
    select count(*) n from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname in ('get_platform_topics', 'get_platform_sections', 'get_element')
  ),
  anon_definer as (
    select count(*) n, string_agg(p.proname, ', ' order by p.proname) names
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE')
  )
select check_name, status, details from (
  select 1 n, 'Project identity reminder' check_name, 'READ' status,
         'Confirm the Dashboard project selector shows palestine-house-test-database (sdszcralogcrujtyghig) before trusting these rows.' details
  union all
  select 2, 'programming_sessions default-deny (0033 baseline)',
    case when to_regclass('public.programming_sessions') is null then 'STOP'
         when (select relrowsecurity from pg_catalog.pg_class where oid = 'public.programming_sessions'::regclass)
              and (select count(*) from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'programming_sessions') = 0
         then 'OK' else 'STOP' end,
    coalesce((select 'RLS on: ' || relrowsecurity || ', policies: ' ||
               (select count(*) from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'programming_sessions')
              from pg_catalog.pg_class where oid = to_regclass('public.programming_sessions')), 'table missing')
    || ' (0035 postcheck #9 expects RLS on and 0 policies)'
  union all
  select 3, 'No anon-executable SECURITY DEFINER (0034 baseline)',
    case when n = 0 then 'OK' else 'STOP' end,
    case when n = 0 then 'none (0035 postcheck #7 expects none)' else n || ': ' || names end
  from anon_definer
  union all
  select 4, 'App RPCs present',
    case when items is null then 'OK' else 'STOP' end,
    coalesce('missing: ' || items, 'get_my_profile, get_platform_sections, is_admin, set_my_account')
  from missing_rpcs
  union all
  select 5, 'Platform content RPCs (dashboard reads these)',
    case when n = 3 then 'OK' else 'REVIEW' end,
    n || ' of 3 (get_platform_topics, get_platform_sections, get_element)'
  from content_rpcs
  union all
  select 6, 'Signup creates a pending profile',
    case when exists (select 1 from pg_catalog.pg_trigger t
                      where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created' and not t.tgisinternal)
         then 'OK' else 'STOP' end,
    'trigger on_auth_user_created on auth.users (0001/0008)'
  union all
  select 7, 'Robot test accounts (counts only)', 'INFO',
    (select count(*) from auth.users u where u.email like '%@robot-test.invalid') || ' robot accounts; ' ||
    (select count(*) from auth.users u join public.profiles p on p.id = u.id
      where u.email like '%@robot-test.invalid' and p.is_approved) || ' approved'
  union all
  select 8, 'Planning schema',
    case when to_regclass('public.planning_events') is null then 'NOT YET APPLIED' else 'ALREADY PRESENT — STOP, compare before any rerun' end,
    'Expected NOT YET APPLIED before the forward migration'
) checks order by n;
