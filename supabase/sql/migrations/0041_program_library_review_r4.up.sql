-- 0041_program_library_review_r4.up.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 4 (Codex)
--
-- Needs 0037 to 0040. Applied in the same sitting as them on production
-- (docs/program-library/DEPLOYMENT.md). 0037-0040 are not edited: they are
-- applied on TEST, so this file carries the round-4 fixes.
--
--   §1 (finding 1) A database guard on Storage's own table. Once a file row
--      names an object, nothing may change or delete that object: not an
--      admin session, not an upload token (Storage writes the row as its own
--      superuser role, so a token minted while the reservation was open used
--      to be able to overwrite it after registration), and not the server's
--      key. The only change allowed is Storage's bookkeeping (updated_at,
--      last_accessed_at). A refused overwrite aborts Storage's transaction:
--      the registered row and its bytes stay as they were, and the refused
--      bytes are cleaned up by Storage. The save removes the file row in its
--      own transaction before the server deletes the old object after the
--      commit, and every cleanup path (save, cancel, stale claim, a failed
--      check) releases its row before it deletes, so cleanup is unchanged.
--   §2 (finding 1, the race) The file stamp of 0040 is restated: when the
--      save registers an accepted upload, it now locks the Storage row FOR
--      SHARE and requires it to be the accepted object (same name, id and
--      version, live). An overwrite that committed after the save's identity
--      check fails the save; one that arrives after the lock waits for the
--      save to commit and is then refused by §1.
--   §3 (finding 2) A session's direct Storage read of a REGISTERED object
--      needs the server's stamp and the registered identity: an admin
--      session can no longer read or sign a quarantined object. Objects no
--      file row names (an upload in progress, a staged upload the server is
--      checking, an orphan being cleaned up) stay readable to approved
--      admins, as the upload check and the cleanup need.
--   §4 (finding 3) The select and delete policies name
--      public.program_library_is_admin() again, so all four library storage
--      policies carry the approved-admin gate literally, and
--      0039_verify_PROD_safe_readonly.sql row 3 holds unchanged.
--
-- Rollback: 0041_program_library_review_r4.down.sql restores the 0039 select
-- policy, the 0040 delete policy and the 0040 stamp function exactly and
-- drops what this adds. App first.

begin;

-- =============================================================================
-- 0. Preconditions.
-- =============================================================================
do $$
begin
  if to_regprocedure('public.program_library_object_releasable(text)') is null
     or to_regprocedure('public._program_library_file_attest()') is null then
    raise exception '0041 needs 0040 applied first';
  end if;
end;
$$;

-- =============================================================================
-- 1. The guard: a registered object cannot be changed or deleted.
-- =============================================================================
-- Function in public (Storage's schema takes no new functions), definer so it
-- can read the file rows whoever writes storage.objects, no client grant.
create or replace function public._program_library_object_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One statement, so one snapshot: a save that commits between two reads
  -- cannot slip past (before its commit the object is staged and §2 locks
  -- it; after, the file row is visible here).
  if exists (select 1 from public.program_library_files f where f.storage_path = old.name)
     and (
       tg_op = 'DELETE'
       -- Anything but Storage's own timestamps: name, bucket, id, version,
       -- size, owner, and on a versioned bucket archived_at too. path_tokens
       -- is generated from name, so it is left out of the comparison.
       or (to_jsonb(new) - array['updated_at', 'last_accessed_at', 'path_tokens'])
          is distinct from
          (to_jsonb(old) - array['updated_at', 'last_accessed_at', 'path_tokens'])
     ) then
    raise exception 'program library: this file is in use' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke execute on function public._program_library_object_guard() from public, anon, authenticated, service_role;

-- Created once; never dropped and re-created here (a re-run only replaces the
-- function above). A trigger fires for every role, Storage's included.
do $$
begin
  if not exists (select 1 from pg_trigger
                 where tgname = 'program_library_objects_guard'
                   and tgrelid = 'storage.objects'::regclass) then
    create trigger program_library_objects_guard
      before update or delete on storage.objects
      for each row
      when (old.bucket_id = 'program-library')
      execute function public._program_library_object_guard();
  end if;
end;
$$;

-- =============================================================================
-- 2. The stamp, now holding the accepted object until the save commits.
-- =============================================================================
-- 0040's function, with one change: when an accepted upload matches, the
-- Storage row must still be that object, and is locked FOR SHARE.
create or replace function public._program_library_file_attest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  if tg_op = 'UPDATE'
     and new.storage_path = old.storage_path
     and new.object_id = old.object_id
     and new.object_version = old.object_version then
    new.attested_at := old.attested_at;
    return new;
  end if;
  select u.verified_at into v_at
  from public.program_library_uploads u
  where u.storage_path = new.storage_path
    and u.object_id = new.object_id
    and u.object_version = new.object_version
    and u.sealed_at is not null
    and u.verified_at is not null
  limit 1;
  if v_at is not null then
    perform 1
    from storage.objects o
    where o.bucket_id = 'program-library'
      and o.name = new.storage_path
      and o.id = new.object_id
      and o.version = new.object_version
      and o.archived_at is null
      and o.is_delete_marker is not true
    for share of o;
    if not found then
      raise exception 'upload not ready: object changed' using errcode = '22023';
    end if;
  end if;
  new.attested_at := v_at;
  return new;
end;
$$;
revoke execute on function public._program_library_file_attest() from public, anon, authenticated;

-- =============================================================================
-- 3. Session reads: a registered object only when stamped and the same one.
-- =============================================================================
create or replace function public.program_library_object_readable(p_name text, p_id uuid, p_version text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.program_library_is_admin()
     and (
       not exists (select 1 from public.program_library_files f where f.storage_path = p_name)
       or exists (
         select 1 from public.program_library_files f
         where f.storage_path = p_name
           and f.attested_at is not null
           and f.object_id = p_id
           and f.object_version = p_version
       )
     );
$$;
revoke execute on function public.program_library_object_readable(text, uuid, text) from public, anon;
grant execute on function public.program_library_object_readable(text, uuid, text) to authenticated;

drop policy if exists "program_library_select_admin" on storage.objects;
create policy "program_library_select_admin"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_object_readable(name, id, version)
  );

-- =============================================================================
-- 4. Delete: the approved-admin gate named again, then 0040's check.
-- =============================================================================
drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_object_releasable(name)
  );

-- =============================================================================
-- 5. Post-conditions: refuse to commit a half-applied state.
-- =============================================================================
do $$
declare
  n int;
  v text;
begin
  if not exists (select 1 from pg_trigger
                 where tgname = 'program_library_objects_guard'
                   and tgrelid = 'storage.objects'::regclass
                   and tgenabled = 'O'
                   and tgfoid = to_regprocedure('public._program_library_object_guard()')
                   -- Postgres prints the events as DELETE OR UPDATE.
                   and pg_get_triggerdef(oid) ~ 'BEFORE DELETE OR UPDATE ON storage\.objects FOR EACH ROW') then
    raise exception '0041 post-check: guard trigger';
  end if;
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public._program_library_object_guard()')
                   and p.prosecdef and 'search_path=""' = any (p.proconfig)) then
    raise exception '0041 post-check: guard function';
  end if;
  if has_function_privilege('authenticated', 'public._program_library_object_guard()', 'EXECUTE')
     or has_function_privilege('anon', 'public._program_library_object_guard()', 'EXECUTE') then
    raise exception '0041 post-check: guard granted to a client role';
  end if;

  if not exists (select 1 from pg_proc where oid = to_regprocedure('public._program_library_file_attest()')
                 and prosrc ~ 'for share of o' and prosrc ~ 'object changed') then
    raise exception '0041 post-check: stamp function';
  end if;

  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'program_library_select_admin'
    and qual ~ 'program_library_is_admin' and qual ~ 'program_library_object_readable';
  if n <> 1 then raise exception '0041 post-check: select policy'; end if;

  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'program_library_delete_admin'
    and qual ~ 'program_library_is_admin' and qual ~ 'program_library_object_releasable';
  if n <> 1 then raise exception '0041 post-check: delete policy'; end if;

  -- 0039_verify_PROD_safe_readonly.sql row 3, as it reads.
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%'
    and coalesce(qual, '') || coalesce(with_check, '') ~ 'program_library_is_admin';
  if n <> 4 then raise exception '0041 post-check: % of 4 library storage policies name the admin gate', n; end if;

  if has_function_privilege('anon', 'public.program_library_object_readable(text,uuid,text)', 'EXECUTE') then
    raise exception '0041 post-check: readable granted to anon';
  end if;

  -- The guard refuses any change, so it holds on a versioned bucket too, but
  -- the upload flow was designed and tested with versioning off: say so if
  -- that ever changes.
  select to_jsonb(b) ->> 'versioning_status' into v from storage.buckets b where b.id = 'program-library';
  if v is not null and v <> 'DISABLED' then
    raise exception '0041 post-check: program-library bucket versioning is %, expected DISABLED', v;
  end if;
end;
$$;

commit;
