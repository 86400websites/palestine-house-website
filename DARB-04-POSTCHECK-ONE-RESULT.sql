-- Darb 0035 postcheck as ONE result set (the Supabase SQL Editor shows only
-- the last statement's rows). READ-ONLY, catalog only. Same nine checks as
-- supabase/sql/verification/0035_verify_PROD_safe_readonly.sql.
with
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
),
tbl as (
  select c.oid, c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'planning\_%'
),
pol as (select * from pg_policies where schemaname = 'public' and tablename like 'planning\_%')
select * from (
  select 1 n, 'planning tables exist, RLS on' check_name,
         (select count(*) = 5 and bool_and(relrowsecurity) from tbl) ok,
         (select count(*)::text || ' tables' from tbl) detail
  union all
  select 2, 'policies are select-only (4), none on planning_ai_turns',
         (select count(*) filter (where cmd = 'SELECT') = 4 and count(*) filter (where cmd <> 'SELECT') = 0
                 and count(*) filter (where tablename = 'planning_ai_turns') = 0 from pol),
         (select count(*)::text || ' policies' from pol)
  union all
  select 3, 'every policy checks is_approved() and auth.uid()',
         (select bool_and(qual like '%is_approved()%' and qual like '%auth.uid()%') from pol), ''
  union all
  select 4, 'anon: no table privileges; authenticated: select-only; turns unreadable',
         (select not bool_or(has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE'))
                 and not bool_or(has_table_privilege('authenticated', oid, 'INSERT, UPDATE, DELETE, TRUNCATE'))
                 and not has_table_privilege('authenticated', 'public.planning_ai_turns', 'SELECT') from tbl), ''
  union all
  select 5, '11 client RPCs: definer, pinned search_path, authenticated yes, anon no',
         (select count(*) = 11 and bool_and(prosecdef)
                 and bool_and(coalesce(array_to_string(proconfig, ','), '') like '%search_path=%')
                 and bool_and(has_function_privilege('authenticated', oid, 'EXECUTE'))
                 and not bool_or(has_function_privilege('anon', oid, 'EXECUTE'))
            from fn where proname like 'planning\_%'),
         (select count(*)::text || ' RPCs' from fn where proname like 'planning\_%')
  union all
  select 6, '6 internal helpers: no client role can execute',
         (select count(*) = 6 and not bool_or(has_function_privilege('anon', oid, 'EXECUTE')
                                             or has_function_privilege('authenticated', oid, 'EXECUTE'))
            from fn where proname like '\_planning\_%'),
         (select count(*)::text || ' helpers' from fn where proname like '\_planning\_%')
  union all
  select 7, 'no anon-executable SECURITY DEFINER in public',
         (select count(*) = 0 from fn where prosecdef and has_function_privilege('anon', oid, 'EXECUTE')),
         coalesce((select string_agg(proname, ', ') from fn where prosecdef and has_function_privilege('anon', oid, 'EXECUTE')), 'none')
  union all
  select 8, 'cascades: messages+tasks cascade, turns.event_id set null',
         (select count(*) filter (where c.conrelid = 'public.planning_messages'::regclass and c.confdeltype = 'c') = 1
             and count(*) filter (where c.conrelid = 'public.planning_tasks'::regclass and c.confdeltype = 'c') = 1
             and count(*) filter (where c.conrelid = 'public.planning_ai_turns'::regclass and c.confdeltype = 'n') = 1
            from pg_constraint c
           where c.contype = 'f' and c.confrelid = 'public.planning_events'::regclass), ''
  union all
  select 9, 'programming_sessions still default-deny (not reused)',
         (select relrowsecurity from pg_class where oid = 'public.programming_sessions'::regclass)
           and (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename = 'programming_sessions'),
         ''
) checks order by n;
