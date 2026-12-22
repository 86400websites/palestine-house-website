-- 0042_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-22 · review round 4, build-side check
--
-- READ-ONLY. Safe on production at any time. ONE statement, one row per
-- check. Run it after 0041_verify_PROD_safe_readonly.sql, whose rows all
-- still hold with 0042. Before 0042 both rows read false: the "not yet
-- applied" signal, not a failure.

select n, check_name, detail, ok
from (

  select 1 as n,
         'guard compares only what identifies the object and its bytes'::text as check_name,
         count(*)::text as detail,
         coalesce(count(*) = 1 and bool_and(p.prosrc ~ 'jsonb_build_array'
           and p.prosrc ~ '''version''' and p.prosrc ~ '''name''' and p.prosrc ~ '''bucket_id'''
           and p.prosrc ~ '''archived_at''' and p.prosrc ~ '''size'''
           and p.prosrc ~ 'tg_op = ''DELETE'''), false) as ok
  from pg_proc p where p.oid = to_regprocedure('public._program_library_object_guard()')

  union all
  select 2, 'guard function: definer, pinned, no client role, not the key; trigger enabled',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
           and not has_function_privilege('service_role', p.oid, 'EXECUTE')
           and exists (select 1 from pg_trigger t
                       where t.tgname = 'program_library_objects_guard'
                         and t.tgrelid = 'storage.objects'::regclass
                         and t.tgfoid = p.oid and t.tgenabled = 'O')), false)
  from pg_proc p where p.oid = to_regprocedure('public._program_library_object_guard()')

) checks
order by n;
