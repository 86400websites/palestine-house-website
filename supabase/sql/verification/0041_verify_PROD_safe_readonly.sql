-- 0041_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 4
--
-- READ-ONLY. Safe on production at any time: before 0037, between 0037 and
-- 0041, after 0041, and after 0041's down. ONE statement, one row per check,
-- so the SQL Editor shows every row at once. Run it after the 0037 to 0040
-- PROD-safe verifications: with 0041 applied every row of theirs still holds
-- (0039's row 3 included: 0041 names the admin gate in all four storage
-- policies again), except 0037's row 5, which reads false from 0039 on by
-- design.
--
-- Every `ok` is true once 0037 to 0041 are applied. Before 0041, rows 1 to 6
-- read false: that is the "not yet applied" signal, not a failure. Row 7 reads
-- false before 0039 and in the 0040 state, but true after 0039 alone (its four
-- policies all name the gate), so it is not an "applied" signal by itself. Nothing is
-- assumed to exist; the library's own tables are reached through
-- query_to_xml only after to_regclass finds them, and every query handed to
-- it is an aggregate, so it always returns one row.
--
-- Row 9 is the data audit. Run it before AND after the deploy: file rows
-- whose Storage object is not the one they registered (missing, replaced or
-- archived). Expected 0; with 0041 nothing can make it grow, so any row it
-- names predates 0041 and must be re-uploaded through the editor.

select n, check_name, detail, ok
from (

  select 1 as n,
         'guard: a registered object cannot be changed or deleted (finding 1)'::text as check_name,
         count(*)::text || ' trigger' as detail,
         coalesce(count(*) = 1 and bool_and(
           t.tgenabled = 'O'
           and t.tgfoid = coalesce(to_regprocedure('public._program_library_object_guard()')::oid, 0::oid)
           and pg_get_triggerdef(t.oid) ~ 'BEFORE DELETE OR UPDATE ON storage\.objects FOR EACH ROW WHEN \(\(old\.bucket_id = ''program-library''::text\)\)'), false) as ok
  from pg_trigger t
  where t.tgname = 'program_library_objects_guard' and t.tgrelid = 'storage.objects'::regclass

  union all
  select 2, 'guard function: definer, pinned, no client role, not the key',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and p.prosrc ~ 'program_library_files'
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
           and not has_function_privilege('service_role', p.oid, 'EXECUTE')), false)
  from pg_proc p where p.oid = to_regprocedure('public._program_library_object_guard()')

  union all
  select 3, 'stamp: holds the accepted object until the save commits (finding 1)',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosrc ~ 'for share of o' and p.prosrc ~ 'object changed'), false)
  from pg_proc p where p.oid = to_regprocedure('public._program_library_file_attest()')

  union all
  select 4, 'storage select: a registered object only when stamped and the same one (finding 2)',
         count(*) || ' polic' || case when count(*) = 1 then 'y' else 'ies' end,
         coalesce(count(*) = 1 and bool_and(coalesce(qual, '') ~ 'program_library_is_admin'
                                            and coalesce(qual, '') ~ 'program_library_object_readable'), false)
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname = 'program_library_select_admin'

  union all
  select 5, 'readable check: definer, pinned, authenticated only',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and p.prosrc ~ 'attested_at is not null'
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')

  union all
  select 6, 'storage delete: names the admin gate, then releasable (finding 3)',
         count(*) || ' polic' || case when count(*) = 1 then 'y' else 'ies' end,
         coalesce(count(*) = 1 and bool_and(coalesce(qual, '') ~ 'program_library_is_admin'
                                            and coalesce(qual, '') ~ 'program_library_object_releasable'), false)
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname = 'program_library_delete_admin'

  union all
  select 7, 'storage: all four library policies name the approved-admin gate (0039 row 3)',
         count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin')
           || ' of ' || count(*),
         count(*) = 4
           and count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin') = 4
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%'

  union all
  select 8, 'program-library bucket: private, versioning off',
         coalesce(max('public ' || b.public::text || ', versioning ' || coalesce(to_jsonb(b) ->> 'versioning_status', 'n/a')),
                  'n/a (0037 not applied)'),
         coalesce(bool_and(not b.public and coalesce(to_jsonb(b) ->> 'versioning_status', 'DISABLED') = 'DISABLED'), false)
  from storage.buckets b where b.id = 'program-library'

  union all
  select 9, 'audit: file rows whose object is not the registered one',
         coalesce(y.bad || ' of ' || y.total || ' file(s)'
                  || coalesce(': ' || nullif(y.which, ''), ''), 'n/a (0039 not applied)'),
         coalesce(y.bad = 0, false)
  from (
    select (xpath('/row/bad/text()', x.doc))[1]::text::bigint as bad,
           (xpath('/row/total/text()', x.doc))[1]::text::bigint as total,
           (xpath('/row/which/text()', x.doc))[1]::text as which
    from (
      select case when to_regclass('public.program_library_files') is not null
                   and exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'program_library_files'
                                 and column_name = 'object_version') then
        query_to_xml($q$
          with f as (
            select f.entry_id, f.role,
                   exists (select 1 from storage.objects o
                           where o.bucket_id = 'program-library' and o.name = f.storage_path
                             and o.id = f.object_id and o.version = f.object_version
                             and o.archived_at is null and o.is_delete_marker is not true) as matches
            from public.program_library_files f
          )
          select count(*) as total, count(*) filter (where not matches) as bad,
                 (select string_agg(q.entry_id || ':' || q.role, ', ' order by q.entry_id, q.role)
                  from (select entry_id, role from f where not matches order by entry_id, role limit 20) q) as which
          from f
        $q$, false, true, '')
      end as doc
    ) x
  ) y

) checks
order by n;
