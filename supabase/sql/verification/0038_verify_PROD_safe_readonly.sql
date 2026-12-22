-- 0038_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-21
--
-- READ-ONLY. Safe on production at any time. One row: ok = true once 0038 is
-- applied and the function is hardened; false before (the "not yet applied"
-- signal).

select
  'admin_get_program_library_upload: definer, search_path pinned, authenticated only' as check_name,
  exists (
    select 1
    from pg_proc p
    join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public'
      and p.proname = 'admin_get_program_library_upload'
      and p.prosecdef
      and p.proconfig @> array['search_path=""']
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) as ok;
