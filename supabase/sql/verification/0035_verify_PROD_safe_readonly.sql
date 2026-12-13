-- 0035_verify_PROD_safe_readonly.sql — EP1 event planning
--
-- READ-ONLY. Safe on production, before or after 0035 (before: the checks
-- report the objects as missing). Every `ok` must be true AFTER the migration.
-- It reads catalogs only: no planning row is read, written or counted.

-- 1. The five tables exist with RLS on.
select 'planning tables exist, RLS on' as check,
       count(*) as tables_found,
       bool_and(c.relrowsecurity) as all_rls_on,
       (count(*) = 5 and bool_and(c.relrowsecurity)) as ok
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('planning_events', 'planning_messages', 'planning_tasks',
                    'planning_user_settings', 'planning_ai_turns');

-- 2. Policies: exactly one SELECT policy on each of four tables, none on the
--    turn ledger, and no INSERT/UPDATE/DELETE policy anywhere.
select 'planning policies are select-only' as check,
       count(*) filter (where p.cmd = 'SELECT') as select_policies,
       count(*) filter (where p.cmd <> 'SELECT') as write_policies,
       count(*) filter (where p.tablename = 'planning_ai_turns') as turn_policies,
       (count(*) filter (where p.cmd = 'SELECT') = 4
        and count(*) filter (where p.cmd <> 'SELECT') = 0
        and count(*) filter (where p.tablename = 'planning_ai_turns') = 0) as ok
from pg_policies p
where p.schemaname = 'public' and p.tablename like 'planning\_%';

-- 3. Every SELECT policy checks approval (is_approved) and ownership.
select 'every planning policy checks is_approved and auth.uid' as check,
       string_agg(p.tablename, ', ' order by p.tablename) as tables,
       bool_and(p.qual like '%is_approved()%' and p.qual like '%auth.uid()%') as ok
from pg_policies p
where p.schemaname = 'public' and p.tablename like 'planning\_%';

-- 4. anon holds no privilege on any planning table; authenticated holds
--    SELECT only (writes go through the RPCs).
select 'table privileges: anon none, authenticated select-only' as check,
       bool_or(has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')) as anon_any,
       bool_or(has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) as auth_write,
       (not bool_or(has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))
        and not bool_or(has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE'))
        and not has_table_privilege('authenticated', 'public.planning_ai_turns', 'SELECT')) as ok
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'planning\_%';

-- 5. The eleven client RPCs: SECURITY DEFINER, pinned search_path, executable
--    by authenticated, NOT by anon.
select 'planning RPCs hardened' as check,
       count(*) as rpcs,
       bool_and(p.prosecdef) as all_definer,
       bool_and(coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=%') as all_pinned,
       bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) as auth_can_execute,
       bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) as anon_can_execute,
       (count(*) = 11 and bool_and(p.prosecdef)
        and bool_and(coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=%')
        and bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
        and not bool_or(has_function_privilege('anon', p.oid, 'EXECUTE'))) as ok
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'planning\_%';

-- 6. The internal helpers are callable by no client role at all.
select 'planning internal helpers locked' as check,
       count(*) as helpers,
       bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')
               or has_function_privilege('authenticated', p.oid, 'EXECUTE')) as client_can_execute,
       (count(*) = 6 and not bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')
                                     or has_function_privilege('authenticated', p.oid, 'EXECUTE'))) as ok
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like '\_planning\_%';

-- 7. The project-wide sweep from 0034 still holds: no anon-executable
--    SECURITY DEFINER function anywhere in public.
select 'no anon-executable SECURITY DEFINER functions' as check,
       count(*) as remaining,
       coalesce(string_agg(p.proname, ', ' order by p.proname), '(none)') as which,
       (count(*) = 0) as ok
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
  and has_function_privilege('anon', p.oid, 'EXECUTE');

-- 8. Cascades: deleting an event removes its messages and tasks; turn rows
--    keep no content and only lose their event reference.
select 'planning foreign keys cascade as designed' as check,
       string_agg(c.conrelid::regclass::text || '.' || a.attname::text || '=' || c.confdeltype::text, ', '
                  order by c.conrelid::regclass::text, a.attname) as fks,
       (count(*) filter (where c.conrelid = 'public.planning_messages'::regclass and c.confdeltype = 'c') = 1
        and count(*) filter (where c.conrelid = 'public.planning_tasks'::regclass and c.confdeltype = 'c') = 1
        and count(*) filter (where c.conrelid = 'public.planning_ai_turns'::regclass
                               and a.attname = 'event_id' and c.confdeltype = 'n') = 1) as ok
from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
where c.contype = 'f'
  and c.conrelid in ('public.planning_messages'::regclass, 'public.planning_tasks'::regclass,
                     'public.planning_ai_turns'::regclass)
  and c.confrelid = 'public.planning_events'::regclass;

-- 9. programming_sessions untouched: still RLS on with zero policies.
select 'programming_sessions still default-deny (not reused)' as check,
       (select relrowsecurity from pg_class where oid = 'public.programming_sessions'::regclass) as rls_on,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'programming_sessions') as policies,
       ((select relrowsecurity from pg_class where oid = 'public.programming_sessions'::regclass)
        and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'programming_sessions') = 0) as ok;
