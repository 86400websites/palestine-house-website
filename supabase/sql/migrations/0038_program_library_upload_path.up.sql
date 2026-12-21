-- 0038_program_library_upload_path.up.sql
-- PL1 (Program Library) · 2026-12-21 · independent review round 1, finding 2
--
-- WHY THIS EXISTS
-- ---------------
-- After a resumable upload, the server checks the object's first bytes and
-- then registers it (admin_finish_program_library_upload, 0037). Before this
-- migration the server took the object's path from the browser, because 0037
-- gave it no way to read a reservation without consuming it. A tampered or
-- stale browser could then have the bytes of ONE object checked while
-- ANOTHER was registered, or have a path deleted that was not the
-- reservation's.
--
-- This adds one read: the reserved path, role and extension of a pending
-- upload, by upload id. The server now checks the bytes of the path the
-- DATABASE reserved, refuses a browser path that differs, and deletes only
-- paths the database returned. It also lets the server re-sign the same
-- reserved path when a long upload outlives its 2-hour token (finding 3).
--
-- CLASSIFICATION: ADDITIVE. One new function. Nothing in 0037 is altered.
-- Apply AFTER 0037 (it reads public.program_library_uploads).
--
-- SECURITY: SECURITY DEFINER, `set search_path = ''`, fully qualified names,
-- is_admin() checked first, `revoke ... from public, anon` before the grant
-- to authenticated (the 0037 rules). It returns a storage path, so it is for
-- the admin SERVER only; the editor never receives more than it already
-- received from admin_begin_program_library_upload (the same path).

begin;

create or replace function public.admin_get_program_library_upload(p_upload_id uuid)
returns table (storage_path text, role text, file_ext text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select u.storage_path, u.role, u.file_ext
    from public.program_library_uploads u
    where u.id = p_upload_id;
end;
$$;
revoke execute on function public.admin_get_program_library_upload(uuid) from public, anon;
grant execute on function public.admin_get_program_library_upload(uuid) to authenticated;

-- Post-conditions.
do $check$
declare
  n integer;
begin
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'admin_get_program_library_upload'
    and p.prosecdef
    and p.proconfig @> array['search_path=""']
    and not has_function_privilege('anon', p.oid, 'EXECUTE')
    and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if n <> 1 then
    raise exception '0038: admin_get_program_library_upload is missing or not hardened';
  end if;
  raise notice '0038 OK — reserved-path read is definer, search_path pinned, not anon-executable';
end
$check$;

commit;

-- Verify: supabase/sql/verification/0038_verify_TEST_db_only.sql (role probes,
-- TEST only). The PROD-safe read-only check is the post-condition above plus
-- 0037_verify_PROD_safe_readonly.sql, which already counts every
-- program_library definer that anon can execute (expected 0).
