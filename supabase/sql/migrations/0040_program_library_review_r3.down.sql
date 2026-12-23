-- 0040_program_library_review_r3.down.sql
-- PL1 (Program Library) · 2026-12-22
--
-- Reverses 0040: puts back the 0039 storage update/delete policies and file
-- reads, 0024's admin_remove_admin and 0010's admin_set_application_status
-- EXACTLY (every block between the "verbatim" markers was copied from those
-- files by line range, not retyped), then drops what 0040 added: the
-- releasable check, the attestation trigger and its function, and the
-- attested_at column.
--
-- ⚠️ Rolling back brings back the round-3 defects 0040 fixed: an approved
-- admin session can delete or overwrite a registered file's object, the
-- last-admin guards count unapproved roster rows again, and file rows are
-- served without the server's stamp. Only roll back to unwind a bad deploy,
-- and only together with the app.
--
-- Rollback order: revert the APP first, then 0041's down if 0041 is
-- applied (this file refuses to run before it), then this, then 0039's down,
-- 0038's down and 0037's down if those are being unwound too. Rehearse on
-- TEST first (WORKFLOW.md §14).
--
-- Data: file rows keep working (they lose only their stamp). Re-applying
-- 0040 afterwards adds the column again EMPTY and nothing can re-stamp a
-- row (the accepted upload that stamped it was released at its save), so
-- EVERY file in the library is quarantined, not only those registered in
-- between: each must be re-uploaded through the editor. An entry whose
-- required file is quarantined stays listed, but its download fails closed.
-- Row 8 of 0040_verify_PROD_safe_readonly.sql names them.

begin;

-- 0041 builds on what this removes (its select policy reads attested_at, its
-- delete policy calls the releasable check): unwind it first.
do $pre$
begin
  if to_regprocedure('public._program_library_object_guard()') is not null
     or to_regprocedure('public.program_library_object_readable(text,uuid,text)') is not null then
    raise exception '0040 down: 0041 is still applied; run 0041_program_library_review_r4.down.sql first';
  end if;
end
$pre$;

-- =============================================================================
-- 1. Storage policies (before the function the 0040 delete policy calls).
-- =============================================================================
-- ===================== verbatim from 0039 (begins) ===========================
drop policy if exists "program_library_update_admin" on storage.objects;
create policy "program_library_update_admin"
  on storage.objects for update to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin())
  with check (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin());
-- ===================== verbatim from 0039 (ends) =============================

drop function if exists public.program_library_object_releasable(text);

-- =============================================================================
-- 2. File reads without the stamp, then the stamp itself.
-- =============================================================================
-- ===================== verbatim from 0039 (begins) ===========================
-- May the CALLER have this file? Approved admins: any file (drafts can be
-- checked before publishing). Approved members: the current file of a
-- visible entry. Everyone else: no. Returns nothing but the answer.
create or replace function public.program_library_file_allowed(p_entry_id uuid, p_role text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.program_library_files f
    join public.program_library_entries e on e.id = f.entry_id
    where f.entry_id = p_entry_id
      and f.role = p_role
      and (
        public.program_library_is_admin()
        or (
          public.is_approved()
          and public._program_library_visible(e.id)
          and (f.role not in ('film', 'exhibition') or e.source = 'upload')
          and (f.role <> 'promo' or e.collection in ('films', 'exhibitions'))
        )
      )
  );
$$;
revoke execute on function public.program_library_file_allowed(uuid, text) from public, anon;
grant execute on function public.program_library_file_allowed(uuid, text) to authenticated;

-- SERVICE-ONLY. One file's path and object version, for a user id the server
-- took from a verified session after program_library_file_allowed() said yes
-- under that session. Re-checks the same rule for that user (so an unpublish
-- or a decline between the two calls wins) and that the current Storage
-- object is the one whose bytes were checked. The server signs the URL for
-- that exact version.
create or replace function public.program_library_file_for_user(
  p_user uuid,
  p_entry_id uuid,
  p_role text
)
returns table (storage_path text, object_version text, file_name text, file_ext text, content_type text, byte_size bigint)
language sql
security definer
set search_path = ''
stable
as $$
  select f.storage_path, f.object_version, f.file_name, f.file_ext, f.content_type, f.byte_size
  from public.program_library_files f
  join public.program_library_entries e on e.id = f.entry_id
  join storage.objects o
    on o.bucket_id = 'program-library'
   and o.name = f.storage_path
   and o.id = f.object_id
   and o.version = f.object_version
   and o.archived_at is null
   and o.is_delete_marker is not true
  where f.entry_id = p_entry_id
    and f.role = p_role
    and public._program_library_user_is_approved(p_user)
    and (
      public._program_library_user_is_admin(p_user)
      or (
        public._program_library_visible(e.id)
        and (f.role not in ('film', 'exhibition') or e.source = 'upload')
        and (f.role <> 'promo' or e.collection in ('films', 'exhibitions'))
      )
    );
$$;
revoke execute on function public.program_library_file_for_user(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.program_library_file_for_user(uuid, uuid, text) to service_role;
-- ===================== verbatim from 0039 (ends) =============================

drop trigger if exists program_library_files_attest on public.program_library_files;
drop function if exists public._program_library_file_attest();
alter table public.program_library_files drop column if exists attested_at;

-- =============================================================================
-- 3. The admin roster RPCs as 0024 and 0010 wrote them.
-- =============================================================================
-- ===================== verbatim from 0024 (begins) ===========================
-- Remove an admin, with lockout guards: refuses to remove yourself or the last
-- remaining admin (clear neutral message). Returns false when the target was not
-- an admin (neutral no-op). Concurrent removals are serialized with a table lock
-- so two admins removing each other at once can't race the last-admin guard into
-- an empty table.
create or replace function public.admin_remove_admin(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Serialize membership removals BEFORE reading the count. Two admins removing
  -- each other concurrently would otherwise both read count = 2, both pass the
  -- last-admin guard, and both delete -> an empty admins table (lockout, a
  -- TOCTOU race). SHARE ROW EXCLUSIVE conflicts with itself, so a second
  -- concurrent admin_remove_admin waits for the first to commit and then
  -- re-reads an accurate count. Plain SELECTs (is_admin/is_approved) take
  -- ACCESS SHARE and are NOT blocked.
  lock table public.admins in share row exclusive mode;
  if p_user_id = (select auth.uid()) then
    raise exception 'cannot remove yourself' using errcode = '22023';
  end if;
  -- Never delete the last remaining admin (race-safe under the lock above).
  if exists (select 1 from public.admins a where a.user_id = p_user_id)
     and (select count(*) from public.admins) <= 1 then
    raise exception 'cannot remove the last admin' using errcode = '22023';
  end if;

  delete from public.admins where user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;
revoke execute on function public.admin_remove_admin(uuid) from public, anon;
grant execute on function public.admin_remove_admin(uuid) to authenticated;
-- ===================== verbatim from 0024 (ends) =============================

-- ===================== verbatim from 0010 (begins) ===========================
create or replace function public.admin_set_application_status(
  p_application_id uuid,
  p_status         text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id    uuid;
  v_profile_id uuid;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_status not in ('approved', 'declined') then
    raise exception 'invalid status: %', p_status using errcode = '22023';
  end if;

  update public.applications
  set status = p_status
  where id = p_application_id
  returning user_id into v_user_id;

  if v_user_id is null then
    raise exception 'application not found' using errcode = 'P0002';
  end if;

  update public.profiles
  set is_approved = (p_status = 'approved'),
      updated_at  = now()
  where id = v_user_id
  returning id into v_profile_id;

  if v_profile_id is null then
    -- No profile to mirror the gate onto: refuse rather than half-apply.
    raise exception 'profile not found for applicant' using errcode = 'P0002';
  end if;

  return (p_status = 'approved');
end;
$$;

revoke execute on function public.admin_set_application_status(uuid, text) from public, anon;
grant execute on function public.admin_set_application_status(uuid, text) to authenticated;
-- ===================== verbatim from 0010 (ends) =============================

-- =============================================================================
-- 4. Post-conditions.
-- =============================================================================
do $check$
declare
  n int;
begin
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program_library_%';
  if n <> 4 then raise exception '0040 down: % library storage policies, expected 4', n; end if;

  if exists (select 1 from pg_policies
             where schemaname = 'storage' and tablename = 'objects'
               and policyname = 'program_library_update_admin'
               and qual ~ 'program_library_upload_expected') then
    raise exception '0040 down: update policy still has the 0040 using clause';
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'program_library_update_admin'
                   and with_check ~ 'program_library_upload_expected') then
    raise exception '0040 down: update policy lost the 0039 check clause';
  end if;
  if exists (select 1 from pg_policies
             where schemaname = 'storage' and tablename = 'objects'
               and policyname = 'program_library_delete_admin'
               and qual ~ 'releasable') then
    raise exception '0040 down: delete policy still calls releasable';
  end if;

  if to_regprocedure('public.program_library_object_releasable(text)') is not null
     or to_regprocedure('public._program_library_file_attest()') is not null then
    raise exception '0040 down: a function added by 0040 remains';
  end if;
  if exists (select 1 from pg_trigger
             where tgname = 'program_library_files_attest'
               and tgrelid = 'public.program_library_files'::regclass) then
    raise exception '0040 down: attest trigger remains';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'program_library_files'
               and column_name = 'attested_at') then
    raise exception '0040 down: attested_at remains';
  end if;

  if (select count(*) from pg_proc
      where oid in (to_regprocedure('public.program_library_file_allowed(uuid,text)'),
                    to_regprocedure('public.program_library_file_for_user(uuid,uuid,text)'))
        and prosrc !~ 'attested_at') <> 2 then
    raise exception '0040 down: the 0039 file reads are not back';
  end if;
  if has_function_privilege('authenticated', 'public.program_library_file_for_user(uuid,uuid,text)', 'EXECUTE') then
    raise exception '0040 down: file_for_user executable by authenticated';
  end if;

  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_remove_admin(uuid)')
                 and prosrc ~ 'lock table public\.admins' and prosrc !~ 'p\.is_approved') then
    raise exception '0040 down: admin_remove_admin is not 0024''s';
  end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_set_application_status(uuid,text)')
                 and prosrc !~ 'lock table' and prosrc ~ 'profile not found for applicant') then
    raise exception '0040 down: admin_set_application_status is not 0010''s';
  end if;
  if has_function_privilege('anon', 'public.admin_remove_admin(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_set_application_status(uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.program_library_file_allowed(uuid,text)', 'EXECUTE') then
    raise exception '0040 down: an anon grant came back';
  end if;

  raise notice '0040 down OK — the 0039, 0024 and 0010 definitions are back';
end
$check$;

commit;
