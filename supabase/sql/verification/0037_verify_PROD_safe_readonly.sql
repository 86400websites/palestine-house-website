-- 0037_verify_PROD_safe_readonly.sql
-- PL1 (Program Library) · 2026-12-21
--
-- READ-ONLY. Safe on production, before or after `0037`. Every `ok` must be
-- true AFTER the migration (before it, the 0037 rows read false — that is the
-- "not yet applied" signal, not a failure). Aggregates are used throughout so
-- an absent object yields ok = false rather than no row.

-- 1. The four tables exist with RLS on and NO policies (default-deny).
select '1 tables RLS-on' as check,
       count(*) filter (where c.relrowsecurity) as rls_on,
       (count(*) filter (where c.relrowsecurity) = 4) as ok
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('program_library_categories', 'program_library_entries',
                    'program_library_files', 'program_library_uploads');

select '2 tables have zero policies' as check,
       count(*) as policies,
       (count(*) = 0) as ok
from pg_policies
where schemaname = 'public' and tablename like 'program\_library\_%';

-- 3. No client role holds a table privilege on them.
select '3 no client table privileges' as check,
       count(*) as grants,
       (count(*) = 0) as ok
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'program\_library\_%'
  and grantee in ('anon', 'authenticated');

-- 4. The bucket exists and is private.
select '4 bucket private' as check,
       count(*) filter (where b.public = false) as private_buckets,
       (count(*) filter (where b.public = false) = 1) as ok
from storage.buckets b where b.id = 'program-library';

-- 5. The five storage policies exist and each carries an approval or admin gate.
select '5 storage policies gated' as check,
       count(*) as policies,
       count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ '(is_approved|is_admin)') as gated,
       (count(*) = 5 and count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') ~ '(is_approved|is_admin)') = 5) as ok
from pg_policies
where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%';

-- 6. Every program_library SECURITY DEFINER function pins search_path and is
--    not executable by anon.
select '6 definers hardened' as check,
       count(*) as definers,
       count(*) filter (where 'search_path=""' = any (p.proconfig)) as pinned,
       count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE')) as anon_exec,
       (count(*) >= 15
        and count(*) filter (where 'search_path=""' = any (p.proconfig)) = count(*)
        and count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE')) = 0) as ok
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like '%program\_library%' and p.prosecdef;

-- 7. The internal helpers are not executable by authenticated either.
select '7 internal helpers private' as check,
       count(*) filter (where has_function_privilege('authenticated', p.oid, 'EXECUTE')) as auth_exec,
       (count(*) = 3 and count(*) filter (where has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0) as ok
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('_program_library_visible', '_program_library_publish_issue', '_program_library_text');

-- 8. Preset categories: 6 · 7 · 10 · 8 · 9 (custom ones may add to these).
select '8 preset categories' as check,
       string_agg(collection || '=' || n, ', ' order by collection) as counts,
       bool_and(n >= case collection when 'films' then 6 when 'exhibitions' then 7
                      when 'artists' then 10 when 'speakers' then 8 when 'others' then 9 end)
       and count(*) = 5 as ok
from (select collection, count(*) as n from public.program_library_categories group by collection) t;

-- 9. Data integrity: no published entry is incomplete (should always be 0).
select '9 no incomplete published entries' as check,
       count(*) filter (where e.is_published and not public._program_library_visible(e.id)) as published_but_hidden,
       (count(*) filter (where e.is_published and not public._program_library_visible(e.id)) = 0) as ok
from public.program_library_entries e;

-- 10. The toolkit is untouched: proof-number population unchanged (83 coded
--     private templates, excluding the Overviews).
select '10 toolkit templates still 83' as check,
       count(*) as templates,
       (count(*) = 83) as ok
from public.resources r
where r.is_public = false and r.element_id is not null and r.doc_key is null
  and r.code is not null and r.code <> 'OV';

-- 11. Dormant tables untouched: programming_sessions still has zero policies.
select '11 programming_sessions still default-deny' as check,
       count(*) as policies,
       (count(*) = 0) as ok
from pg_policies where schemaname = 'public' and tablename = 'programming_sessions';
