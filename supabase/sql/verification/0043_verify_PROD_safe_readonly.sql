-- 0043_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 5
--
-- READ-ONLY. Safe on production at any time. ONE statement, one row per
-- check. Run it after 0042_verify_PROD_safe_readonly.sql; every row of
-- 0037-0042's verifications still holds with 0043. Before 0043, row 1 reads
-- false (the "not yet applied" signal, not a failure); rows 2 and 3 hold on
-- any project whose Storage has the operation helpers (TEST and production
-- both do, read 2026-12-22).

select n, check_name, detail, ok
from (

  select 1 as n,
         'readable helper: released objects only inside a Storage delete; definer, pinned, not anon'::text as check_name,
         count(*)::text as detail,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and p.prosrc ~ 'allow_any_operation'
           and p.prosrc ~ 'object\.delete_many'
           and p.prosrc !~ 'object\.(get|sign|list|info)'
           and p.prosrc ~ 'attested_at is not null'
           and p.prosrc ~ 'sealed_at is null'
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')), false) as ok
  from pg_proc p where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')

  union all
  select 2, 'Storage operation helper present',
         count(*)::text,
         count(*) = 1
  from pg_proc p where p.oid = to_regprocedure('storage.allow_any_operation(text[])')

  union all
  -- This session is not a Storage request, so no operation is set: a
  -- released object would read as hidden here.
  select 3, 'no Storage operation set in this session',
         coalesce(current_setting('storage.operation', true), '(none)'),
         coalesce(current_setting('storage.operation', true), '') = ''

) checks
order by n;
