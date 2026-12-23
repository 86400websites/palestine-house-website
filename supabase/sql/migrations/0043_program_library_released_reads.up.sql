-- 0043_program_library_released_reads.up.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 5
--
-- Needs 0042. Applied in the same sitting as 0037-0042 on production
-- (docs/program-library/DEPLOYMENT.md). 0041 and 0042 are applied on TEST
-- and are not edited, so this file replaces 0041's read helper.
--
-- Round 5, finding 1: 0041's program_library_object_readable() let an
-- approved admin session read ANY object no file row names. A save that
-- removes or replaces a file releases its row in the save transaction and
-- deletes the bytes afterwards, best-effort. If that delete failed, the
-- bytes of a quarantined (unstamped) or superseded file became readable,
-- downloadable and signable by an admin session until something deleted
-- them. The reason for allowing those reads was cleanup: Storage's remove()
-- authorizes with DELETE ... RETURNING under the caller's policies, so it
-- needs SELECT as well as DELETE on what it removes.
--
-- Storage tells the database which operation it is running: it sets
-- storage.operation per request transaction (storage.operation(),
-- storage.allow_any_operation(), read on TEST and production with the same
-- source). The read rule is now split by what names the object:
--
--   * A file row names it: readable only when the row is stamped and names
--     this exact object id and version (as 0041; never by the upload branch).
--   * An upload row names it (and no file row): readable while the
--     reservation is open (bytes still arriving), and once sealed only as
--     the exact object the seal recorded (the server's check of the staged
--     bytes reads that object).
--   * Nothing names it (released: removed, replaced, cancelled, stale or an
--     orphan): readable ONLY inside a Storage delete (object.delete_many,
--     the remove() call every cleanup uses, or object.delete). Download,
--     sign, sign_many, info, list and list_v2 do not match, so the bytes of
--     a released object cannot be read or signed by any session, while
--     deleting them still works. The delete policy (0041 §4) is unchanged.
--
-- storage.operation is a transaction-local setting that Storage writes. A
-- client cannot set it through Storage, and the data API does not expose
-- the storage schema; even with it set, a delete returns only the names it
-- deleted.
--
-- Rollback: 0043_program_library_released_reads.down.sql restores 0041's
-- helper exactly (released objects readable again by approved admins).

begin;

do $$
begin
  if to_regprocedure('public._program_library_object_guard()') is null
     or to_regprocedure('public.program_library_object_readable(text,uuid,text)') is null then
    raise exception '0043 needs 0041 and 0042 applied first';
  end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public._program_library_object_guard()')
                 and prosrc ~ 'jsonb_build_array') then
    raise exception '0043 needs 0042 applied first';
  end if;
  if to_regprocedure('storage.allow_any_operation(text[])') is null then
    raise exception '0043 needs Storage''s operation helper storage.allow_any_operation(text[])';
  end if;
end;
$$;

create or replace function public.program_library_object_readable(p_name text, p_id uuid, p_version text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.program_library_is_admin()
     and (
       -- Registered: stamped, and this exact object.
       exists (
         select 1 from public.program_library_files f
         where f.storage_path = p_name
           and f.attested_at is not null
           and f.object_id = p_id
           and f.object_version = p_version
       )
       -- Reserved: open, or sealed and still the sealed object.
       or (
         not exists (select 1 from public.program_library_files f where f.storage_path = p_name)
         and exists (
           select 1 from public.program_library_uploads u
           where u.storage_path = p_name
             and (u.sealed_at is null
                  or (u.object_id = p_id and u.object_version = p_version))
         )
       )
       -- Released: only while Storage is deleting it.
       or (
         not exists (select 1 from public.program_library_files f where f.storage_path = p_name)
         and not exists (select 1 from public.program_library_uploads u where u.storage_path = p_name)
         and storage.allow_any_operation(array['object.delete_many', 'object.delete'])
       )
     );
$$;
revoke execute on function public.program_library_object_readable(text, uuid, text) from public, anon;
grant execute on function public.program_library_object_readable(text, uuid, text) to authenticated;

-- =============================================================================
-- Post-conditions: refuse to commit a half-applied state.
-- =============================================================================
do $$
declare
  n int;
begin
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')
                   and p.prosecdef and 'search_path=""' = any (p.proconfig)
                   and p.prosrc ~ 'allow_any_operation'
                   and p.prosrc ~ 'object\.delete_many'
                   and p.prosrc ~ 'attested_at is not null'
                   and p.prosrc ~ 'sealed_at is null') then
    raise exception '0043 post-check: readable helper';
  end if;
  if has_function_privilege('anon', 'public.program_library_object_readable(text,uuid,text)', 'EXECUTE') then
    raise exception '0043 post-check: readable granted to anon';
  end if;

  -- The select policy still calls the helper (0041 §3, unchanged).
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'program_library_select_admin'
    and qual ~ 'program_library_is_admin' and qual ~ 'program_library_object_readable';
  if n <> 1 then raise exception '0043 post-check: select policy'; end if;

  -- 0039_verify_PROD_safe_readonly.sql row 3, as it reads.
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%'
    and coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin';
  if n <> 4 then raise exception '0043 post-check: % of 4 library storage policies name the admin gate', n; end if;

  -- Outside a Storage request (this transaction) a released object is not
  -- readable: the operation helper says no.
  if storage.allow_any_operation(array['object.delete_many', 'object.delete']) then
    raise exception '0043 post-check: storage.operation is set in the migration session';
  end if;
end;
$$;

commit;
