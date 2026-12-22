-- 0039_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-21 · independent review round 2
--
-- READ-ONLY. Safe on production at any time: before 0037, between 0037 and
-- 0039, after 0039, and after 0039's down. ONE statement, one row per check,
-- so the SQL Editor shows every row at once.
--
-- Every `ok` is true once 0037, 0038 and 0039 are applied. Before 0039, the
-- 0039 rows read false: that is the "not yet applied" signal, not a failure.
-- Nothing is assumed to exist. Catalog checks count what they find. The
-- checks that read the library's own tables reach them through query_to_xml,
-- only after to_regclass finds them (otherwise ok = false), as 0037's do.
-- Every query handed to query_to_xml is an aggregate, so it always returns
-- one row: an empty result would be an empty XML document, which xpath
-- refuses (found on production, where the bucket did not yet exist).
--
-- Rows 13 to 16 are the integrity audit. Run it before AND after the deploy:
--   13  every registered file is still the exact object it was checked as
--       (must be 0 mismatched);
--   14  orphaned objects older than a day (informational: the sweep that
--       runs before each new upload removes them);
--   15  accounts on the admin roster that are NOT approved. Under 0039 they
--       lose every admin screen (D-PL1-d). Production had none when this
--       was written; false here means someone must be approved or removed;
--   16  uploads in flight (informational).

select n, check_name, detail, ok
from (

  select 1 as n,
         'is_admin() asks for approval (D-PL1-d)'::text as check_name,
         coalesce(max(case when p.prosrc ~ 'public\.is_approved\(\)' then 'roster AND approved' else 'roster only' end),
                  'missing')::text as detail,
         coalesce(bool_and(p.prosrc ~ 'public\.is_approved\(\)'), false) as ok
  from pg_proc p where p.oid = to_regprocedure('public.is_admin()')

  union all
  select 2, 'library admin gate: definer, pinned, authenticated only',
         count(*)::text,
         coalesce(count(*) = 1 and bool_and(p.prosecdef
           and coalesce('search_path=""' = any (p.proconfig), false)
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'program_library_is_admin'

  union all
  select 3, 'storage: four admin policies on the approved-admin gate; no member policy',
         count(*) || ' policies, '
           || count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin')
           || ' gated, member policy '
           || case when coalesce(bool_or(policyname = 'program_library_select_approved'), false) then 'PRESENT' else 'absent' end,
         coalesce(count(*) = 4
           and count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin') = 4
           and not bool_or(policyname = 'program_library_select_approved'), false)
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%'

  union all
  select 4, 'path read and upload attestation: service_role only',
         count(*) || ' of 3',
         coalesce(count(*) = 3 and bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('program_library_file_for_user', 'program_library_seal_upload', 'program_library_accept_upload')

  union all
  select 5, 'internal user helpers: no client role',
         count(*) || ' of 2',
         coalesce(count(*) = 2 and bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname in ('_program_library_user_is_approved', '_program_library_user_is_admin')

  union all
  select 6, 'member file check answers yes/no only (authenticated, not anon)',
         coalesce(max(pg_get_function_result(p.oid)), 'missing'),
         coalesce(count(*) = 1 and bool_and(pg_get_function_result(p.oid) = 'boolean'
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'program_library_file_allowed'

  union all
  select 7, 'retired: 0037 path read, finish, member object helper',
         coalesce(string_agg(p.proname, ', '), 'none left'),
         count(*) = 0 and to_regprocedure('public.program_library_file_allowed(uuid,text)') is not null
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('get_program_library_file', 'admin_finish_program_library_upload', 'program_library_object_visible')

  union all
  select 8, 'every library definer pinned, none anon-executable',
         count(*) || ' definers, '
           || count(*) filter (where coalesce('search_path=""' = any (p.proconfig), false)) || ' pinned, '
           || count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE')) || ' anon',
         count(*) >= 21
           and count(*) filter (where coalesce('search_path=""' = any (p.proconfig), false)) = count(*)
           and count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE')) = 0
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname like '%program\_library%' and p.prosecdef

  union all
  select 9, 'no table privilege for service_role, anon or authenticated',
         count(*) || ' grant(s)',
         count(*) = 0 and to_regclass('public.program_library_files') is not null
  from pg_class c join pg_namespace s on s.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
  join pg_roles r on r.oid = x.grantee
  where s.nspname = 'public' and c.relname like 'program\_library\_%' and c.relkind = 'r'
    and r.rolname in ('service_role', 'anon', 'authenticated')

  union all
  select 10, 'object identity: file columns NOT NULL, upload columns and their order check',
         count(*) filter (where c.table_name = 'program_library_files' and c.is_nullable = 'NO') || ' of 2 file, '
           || count(*) filter (where c.table_name = 'program_library_uploads') || ' of 4 upload',
         count(*) filter (where c.table_name = 'program_library_files' and c.is_nullable = 'NO') = 2
           and count(*) filter (where c.table_name = 'program_library_uploads') = 4
           and exists (select 1 from pg_constraint k where k.conname = 'program_library_uploads_attest_order')
  from information_schema.columns c
  where c.table_schema = 'public'
    and ((c.table_name = 'program_library_files' and c.column_name in ('object_id', 'object_version'))
      or (c.table_name = 'program_library_uploads'
          and c.column_name in ('sealed_at', 'object_id', 'object_version', 'verified_at')))

  union all
  select 11, 'bucket private and unversioned',
         'public=' || coalesce((select b.public::text from storage.buckets b where b.id = 'program-library'), 'missing')
           || ', versioning=' || coalesce(v.status, 'n/a'),
         coalesce((select not b.public from storage.buckets b where b.id = 'program-library'), false)
           and coalesce(v.status, 'DISABLED') = 'DISABLED'
  from (
    select case when exists (select 1 from information_schema.columns
                             where table_schema = 'storage' and table_name = 'buckets'
                               and column_name = 'versioning_status') then
      (xpath('/row/s/text()', query_to_xml($q$
         select max(coalesce(versioning_status::text, 'DISABLED')) as s
         from storage.buckets where id = 'program-library'
       $q$, false, true, '')))[1]::text
    end as status
  ) v

  union all
  select 12, 'functions that check object identity can read storage.objects',
         coalesce(string_agg(distinct pg_get_userbyid(p.proowner), ', '), 'none'),
         coalesce(count(*) = 5 and bool_and(has_table_privilege(p.proowner, 'storage.objects', 'SELECT')), false)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('program_library_file_for_user', 'program_library_seal_upload', 'program_library_accept_upload',
                      'admin_save_program_library_entry', 'admin_claim_stale_program_library_uploads')

  union all
  select 13, 'integrity: every registered file is the exact object it was checked as',
         coalesce(y.bad || ' of ' || y.total || ' file(s) mismatched', 'n/a (0039 not applied)'),
         coalesce(y.bad = 0, false)
  from (
    select (xpath('/row/bad/text()', x.doc))[1]::text::bigint as bad,
           (xpath('/row/total/text()', x.doc))[1]::text::bigint as total
    from (
      select case when to_regclass('public.program_library_files') is not null
                   and exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'program_library_files'
                                 and column_name = 'object_version') then
        query_to_xml($q$
          select count(*) as total,
                 count(*) filter (where not exists (
                   select 1 from storage.objects o
                   where o.bucket_id = 'program-library' and o.name = f.storage_path
                     and o.id = f.object_id and o.version = f.object_version
                     and o.archived_at is null and o.is_delete_marker is not true)) as bad
          from public.program_library_files f
        $q$, false, true, '')
      end as doc
    ) x
  ) y

  union all
  select 14, 'housekeeping: orphaned objects older than a day (informational)',
         coalesce(y.n || ' orphan(s)', 'n/a'),
         true
  from (
    select (xpath('/row/n/text()', x.doc))[1]::text::bigint as n
    from (
      select case when to_regclass('public.program_library_files') is not null
                   and to_regclass('public.program_library_uploads') is not null then
        query_to_xml($q$
          select count(*) as n
          from storage.objects o
          where o.bucket_id = 'program-library'
            and o.created_at < now() - interval '24 hours'
            and not exists (select 1 from public.program_library_files f where f.storage_path = o.name)
            and not exists (select 1 from public.program_library_uploads u where u.storage_path = o.name)
        $q$, false, true, '')
      end as doc
    ) x
  ) y

  union all
  select 15, 'admin roster: accounts that are not approved (no admin access under D-PL1-d)',
         count(*) || ' account(s)',
         count(*) = 0
  from public.admins a join public.profiles p on p.id = a.user_id
  where not p.is_approved

  union all
  select 16, 'uploads in flight: open / staged (informational)',
         coalesce(y.detail, 'n/a'),
         true
  from (
    select (xpath('/row/d/text()', x.doc))[1]::text as detail
    from (
      select case when to_regclass('public.program_library_uploads') is not null
                   and exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'program_library_uploads'
                                 and column_name = 'sealed_at') then
        query_to_xml($q$
          select count(*) filter (where sealed_at is null) || ' open / '
                 || count(*) filter (where sealed_at is not null) || ' staged' as d
          from public.program_library_uploads
        $q$, false, true, '')
      end as doc
    ) x
  ) y

) checks
order by n;
