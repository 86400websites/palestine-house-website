-- 0036_verify_PROD_safe_readonly.sql — READ-ONLY, catalog + one policy row.
-- One result set. Every ok must be true after 0036.
with fn as (
  select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
)
select * from (
  select 1 n, 'client AI-turn RPCs removed' check_name,
         (select count(*) = 0 from fn where proname in ('planning_claim_ai_turn','planning_finish_ai_turn','planning_apply_ai_update')) ok
  union all
  select 2, '3 server AI-turn RPCs: service_role only (not anon, not authenticated)',
         (select count(*) = 3
                 and bool_and(has_function_privilege('service_role', oid, 'EXECUTE'))
                 and not bool_or(has_function_privilege('authenticated', oid, 'EXECUTE'))
                 and not bool_or(has_function_privilege('anon', oid, 'EXECUTE'))
            from fn where proname like 'planning\_server\_%')
  union all
  select 3, 'new helpers not client-executable',
         (select count(*) = 2 and not bool_or(has_function_privilege('authenticated', oid, 'EXECUTE')
                                             or has_function_privilege('anon', oid, 'EXECUTE'))
            from fn where proname in ('_planning_user_approved', '_planning_owned_event_for'))
  union all
  select 4, 'planning_ai_policy: RLS on, no policies, no client privileges',
         (select relrowsecurity from pg_class where oid = 'public.planning_ai_policy'::regclass)
         and (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename = 'planning_ai_policy')
         and not has_table_privilege('authenticated', 'public.planning_ai_policy', 'SELECT, INSERT, UPDATE, DELETE')
         and not has_table_privilege('anon', 'public.planning_ai_policy', 'SELECT, INSERT, UPDATE, DELETE')
  union all
  select 5, 'policy row present (one row)', (select count(*) = 1 from public.planning_ai_policy)
  union all
  select 6, 'guided RPCs still 8, authenticated-callable',
         (select count(*) = 8 and bool_and(has_function_privilege('authenticated', oid, 'EXECUTE'))
            from fn where proname like 'planning\_%' and proname not like 'planning\_server\_%')
) checks order by n;
