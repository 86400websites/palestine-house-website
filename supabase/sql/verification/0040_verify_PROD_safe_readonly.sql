-- 0040_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 3
--
-- READ-ONLY. Safe on production at any time: before 0037, between 0037 and
-- 0040, after 0040, and after 0040's down. ONE statement, one row per check,
-- so the SQL Editor shows every row at once. Run it after
-- 0039_verify_PROD_safe_readonly.sql, whose rows still hold after 0040.
--
-- Every `ok` is true once 0037 to 0040 are applied. Before 0040, rows 1 to 7
-- read false: that is the "not yet applied" signal, not a failure. Nothing is
-- assumed to exist; the library's own tables are reached through
-- query_to_xml only after to_regclass finds them, and every query handed to
-- it is an aggregate, so it always returns one row (as 0039's do).
--
-- Rows 8 and 9 are the data audit. Run them before AND after the deploy:
--   8  file rows without the server's stamp. Each is QUARANTINED (never
--      served, to admins either) until it is re-uploaded through the
--      editor; the detail names them as entry:role, up to 20. Expected 0 on
--      a first deploy, where the library starts empty. After 0040's down and
--      a re-apply it counts EVERY file. An entry whose required film or
--      exhibition file is quarantined stays listed (the publish check sees
--      the row), but its download fails closed: re-upload it;
--   9  approved accounts on the admin roster. Under D-PL1-d these are the
--      admins; the guards in 0040 keep this at one or more.

select n, check_name, detail, ok
from (

  select 1 as n,
         'storage delete: only an object no row names (finding 1)'::text as check_name,
         count(*)::text || ' polic' || case when count(*) = 1 then 'y' else 'ies' end as detail,
         coalesce(count(*) = 1 and bool_and(coalesce(qual, '') ~ 'program_library_object_releasable'), false) as ok
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname = 'program_library_delete_admin'

  union all
  select 2, 'storage update: only an open reservation, before and after (finding 1)',
         count(*)::text || ' polic' || case when count(*) = 1 then 'y' else 'ies' end,
         coalesce(count(*) = 1 and bool_and(coalesce(qual, '') ~ 'program_library_upload_expected'
                                            and coalesce(with_check, '') ~ 'program_library_upload_expected'), false)
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname = 'program_library_update_admin'

  union all
  select 3, 'releasable check: definer, pinned, authenticated only',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'program_library_object_releasable'

  union all
  select 4, 'last-admin guards count APPROVED roster accounts, under one lock (finding 2)',
         count(*) filter (where p.prosrc ~ 'lock table public\.admins' and p.prosrc ~ 'p\.is_approved') || ' of 2',
         count(*) = 2
           and count(*) filter (where p.prosrc ~ 'lock table public\.admins' and p.prosrc ~ 'p\.is_approved') = 2
           and count(*) filter (where p.prosrc ~ 'cannot decline the last admin') = 1
           and count(*) filter (where p.prosrc ~ 'cannot remove the last admin') = 1
           and bool_and(p.prosecdef and coalesce('search_path=""' = any (p.proconfig), false)
                        and not has_function_privilege('anon', p.oid, 'EXECUTE'))
  from pg_proc p
  where p.oid in (to_regprocedure('public.admin_remove_admin(uuid)'),
                  to_regprocedure('public.admin_set_application_status(uuid,text)'))

  union all
  select 5, 'file stamp: column and enabled trigger (finding 3)',
         (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'program_library_files'
            and column_name = 'attested_at') || ' column, '
           || count(*) || ' trigger',
         count(*) = 1 and bool_and(t.tgenabled = 'O')
           and exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'program_library_files'
                         and column_name = 'attested_at')
  from pg_trigger t
  where t.tgname = 'program_library_files_attest'
    and t.tgrelid = coalesce(to_regclass('public.program_library_files')::oid, 0::oid)

  union all
  select 6, 'stamp trigger function: definer, pinned, no client role',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p where p.oid = to_regprocedure('public._program_library_file_attest()')

  union all
  select 7, 'both file reads require the stamp',
         count(*) filter (where p.prosrc ~ 'attested_at is not null') || ' of 2',
         count(*) = 2 and count(*) filter (where p.prosrc ~ 'attested_at is not null') = 2
  from pg_proc p
  where p.oid in (to_regprocedure('public.program_library_file_allowed(uuid,text)'),
                  to_regprocedure('public.program_library_file_for_user(uuid,uuid,text)'))

  union all
  select 8, 'audit: file rows quarantined (no stamp; never served)',
         coalesce(y.bad || ' of ' || y.total || ' file(s)'
                  || coalesce(': ' || nullif(y.which, ''), ''), 'n/a (0040 not applied)'),
         coalesce(y.bad = 0, false)
  from (
    select (xpath('/row/bad/text()', x.doc))[1]::text::bigint as bad,
           (xpath('/row/total/text()', x.doc))[1]::text::bigint as total,
           (xpath('/row/which/text()', x.doc))[1]::text as which
    from (
      select case when to_regclass('public.program_library_files') is not null
                   and exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'program_library_files'
                                 and column_name = 'attested_at') then
        query_to_xml($q$
          select count(*) as total, count(*) filter (where attested_at is null) as bad,
                 (select string_agg(q.entry_id || ':' || q.role, ', ' order by q.entry_id, q.role)
                  from (select f2.entry_id, f2.role from public.program_library_files f2
                        where f2.attested_at is null order by f2.entry_id, f2.role limit 20) q) as which
          from public.program_library_files
        $q$, false, true, '')
      end as doc
    ) x
  ) y

  union all
  select 9, 'audit: approved accounts on the admin roster (must stay one or more)',
         count(*) || ' account(s)',
         count(*) >= 1
  from public.admins a join public.profiles p on p.id = a.user_id
  where p.is_approved

) checks
order by n;
