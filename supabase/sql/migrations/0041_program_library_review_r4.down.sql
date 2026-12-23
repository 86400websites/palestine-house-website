-- 0041_program_library_review_r4.down.sql
-- PL1 (Program Library) · 2026-12-22
--
-- Reverses 0041: puts back 0039's storage select policy, 0040's storage
-- delete policy and 0040's stamp function EXACTLY (every block between the
-- "verbatim" markers was copied from those files by line range, not
-- retyped), then drops what 0041 added: the guard trigger on storage.objects,
-- its function, and the readable check.
--
-- ⚠️ Rolling back brings back the round-4 defects 0041 fixed: an upload token
-- minted while a reservation was open can overwrite the file once it is
-- registered, an admin session can read a quarantined object directly, and
-- 0039_verify_PROD_safe_readonly.sql row 3 reads false again. Only roll back
-- to unwind a bad deploy, and only together with the app.
--
-- Rollback order: revert the APP first, then run this, then 0040's down,
-- 0039's down, 0038's down and 0037's down if those are being unwound too
-- (0040's down refuses to run while 0041 is applied). Rehearse on TEST first
-- (WORKFLOW.md §14).
--
-- Permission: storage.objects belongs to Storage, not to postgres. Supabase
-- lets postgres create triggers on it (TRIGGER privilege) and drop them
-- (supautils.drop_trigger_grants lists storage.objects for postgres; read on
-- TEST and production 2026-12-22). If a project ever refuses the drop, this
-- whole file rolls back and nothing changes.
--
-- Data: nothing is lost. File rows and objects are untouched.

begin;

-- =============================================================================
-- 1. The guard (first, so nothing below runs with it half-removed).
-- =============================================================================
drop trigger if exists program_library_objects_guard on storage.objects;
drop function if exists public._program_library_object_guard();

-- =============================================================================
-- 2. Storage policies as 0039 (select) and 0040 (delete) wrote them.
-- =============================================================================
-- ===================== verbatim from 0039 (begins) ===========================
drop policy if exists "program_library_select_admin" on storage.objects;
create policy "program_library_select_admin"
  on storage.objects for select to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin());
-- ===================== verbatim from 0039 (ends) =============================

-- ===================== verbatim from 0040 (begins) ===========================
drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'program-library' and public.program_library_object_releasable(name));
-- ===================== verbatim from 0040 (ends) =============================

drop function if exists public.program_library_object_readable(text, uuid, text);

-- =============================================================================
-- 3. The stamp as 0040 wrote it (without the lock on the object).
-- =============================================================================
-- ===================== verbatim from 0040 (begins) ===========================
-- Set ONLY here, from the accepted upload being registered: the same path,
-- object id and version, sealed and accepted by the server's key. A row that
-- keeps its object keeps its stamp; any other write gets NULL.
create or replace function public._program_library_file_attest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.storage_path = old.storage_path
     and new.object_id = old.object_id
     and new.object_version = old.object_version then
    new.attested_at := old.attested_at;
    return new;
  end if;
  new.attested_at := (
    select u.verified_at
    from public.program_library_uploads u
    where u.storage_path = new.storage_path
      and u.object_id = new.object_id
      and u.object_version = new.object_version
      and u.sealed_at is not null
      and u.verified_at is not null
    limit 1
  );
  return new;
end;
$$;
revoke execute on function public._program_library_file_attest() from public, anon, authenticated;
-- ===================== verbatim from 0040 (ends) =============================

-- =============================================================================
-- 4. Post-conditions.
-- =============================================================================
do $check$
declare
  n int;
begin
  if exists (select 1 from pg_trigger
             where tgname = 'program_library_objects_guard' and tgrelid = 'storage.objects'::regclass) then
    raise exception '0041 down: guard trigger remains';
  end if;
  if to_regprocedure('public._program_library_object_guard()') is not null
     or to_regprocedure('public.program_library_object_readable(text,uuid,text)') is not null then
    raise exception '0041 down: a function added by 0041 remains';
  end if;

  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%';
  if n <> 4 then raise exception '0041 down: % library storage policies, expected 4', n; end if;

  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'program_library_select_admin'
                   and qual ~ 'program_library_is_admin' and qual !~ 'readable') then
    raise exception '0041 down: select policy is not 0039''s';
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'program_library_delete_admin'
                   and qual ~ 'program_library_object_releasable' and qual !~ 'program_library_is_admin') then
    raise exception '0041 down: delete policy is not 0040''s';
  end if;

  if not exists (select 1 from pg_proc where oid = to_regprocedure('public._program_library_file_attest()')
                 and prosrc !~ 'for share' and prosrc ~ 'verified_at') then
    raise exception '0041 down: the 0040 stamp function is not back';
  end if;
  if not exists (select 1 from pg_trigger
                 where tgname = 'program_library_files_attest'
                   and tgrelid = 'public.program_library_files'::regclass and tgenabled = 'O') then
    raise exception '0041 down: the 0040 stamp trigger is gone';
  end if;

  raise notice '0041 down OK — the 0039 select policy and the 0040 delete policy and stamp are back';
end
$check$;

commit;
