-- 0040_program_library_review_r3.up.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 3 (Codex)
--
-- Needs 0037, 0038 and 0039. Applied in the same sitting as them on
-- production (docs/program-library/DEPLOYMENT.md). 0037-0039 are not edited:
-- they are applied on TEST, so this file carries the round-3 fixes.
--
--   §1 (finding 1) An approved admin SESSION may delete only an object that
--      no file row and no reservation names, and may update only an object
--      at an open reservation. A registered file can therefore be replaced
--      or removed only by the save, which removes its row in the same
--      transaction; the server deletes the old object after the commit, and
--      every cleanup path (save, cancel, stale claim) releases the row before
--      it deletes the object, so cleanup is unchanged.
--   §2 (finding 2) The last-admin guards follow D-PL1-d (an admin is on the
--      roster AND approved). admin_remove_admin and admin_set_application_
--      status take the same lock on public.admins, re-check the caller after
--      the lock, and refuse any change that would leave no approved account
--      on the roster: removing the last one, or declining the last one's
--      application. The admin-roster count guard of 0024 is kept.
--   §3 (finding 3) A file row records that the server checked its bytes:
--      attested_at, copied by a trigger from the accepted upload the save is
--      registering (same path, object id and version). Nothing else can set
--      it. Rows that exist when this runs (none on TEST or production when
--      it was written; any would be 0037-era registrations, never checked)
--      stay NULL: quarantined. The member yes/no and the service-only file
--      read require it, so a quarantined file is never signed; re-uploading
--      it through the editor replaces it with a checked one.
--
-- Rollback: 0040_program_library_review_r3.down.sql restores the 0039, 0024
-- and 0010 definitions exactly and drops what this adds. App first.

begin;

-- =============================================================================
-- 0. Preconditions.
-- =============================================================================
do $$
begin
  if to_regprocedure('public.program_library_is_admin()') is null
     or to_regprocedure('public.program_library_upload_expected(text)') is null
     or to_regprocedure('public.program_library_file_for_user(uuid,uuid,text)') is null then
    raise exception '0040 needs 0039 applied first';
  end if;
end;
$$;

-- =============================================================================
-- 1. Storage: registered and reserved objects are out of a session's reach.
-- =============================================================================

-- May an approved admin SESSION delete this object? Only when nothing names
-- it: no file row (registered) and no upload row (open, sealed or staged).
-- The save, cancel and stale claim remove those rows first, then the server
-- deletes the object, so this never blocks their cleanup.
create or replace function public.program_library_object_releasable(p_name text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.program_library_is_admin()
     and not exists (select 1 from public.program_library_files f where f.storage_path = p_name)
     and not exists (select 1 from public.program_library_uploads u where u.storage_path = p_name);
$$;
revoke execute on function public.program_library_object_releasable(text) from public, anon;
grant execute on function public.program_library_object_releasable(text) to authenticated;

-- UPDATE: both the row as it is and the row as it would be must be an open
-- reservation (a move or overwrite of a registered object is refused).
drop policy if exists "program_library_update_admin" on storage.objects;
create policy "program_library_update_admin"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_upload_expected(name)
  )
  with check (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'program-library' and public.program_library_object_releasable(name));

-- =============================================================================
-- 2. Last-admin guards under D-PL1-d.
-- =============================================================================

-- 0024's removal, with the caller re-checked after the lock (a caller removed
-- or declined while waiting is no longer an admin) and a guard that counts
-- APPROVED accounts on the roster, as is_admin() now does.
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
  -- Serialize every change to who is an admin (removals here, declines in
  -- admin_set_application_status) BEFORE reading anything: SHARE ROW
  -- EXCLUSIVE conflicts with itself, so the second caller waits for the first
  -- to commit. Plain reads (is_admin/is_approved) are not blocked.
  lock table public.admins in share row exclusive mode;
  -- The caller may have stopped being an admin while waiting.
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'cannot remove yourself' using errcode = '22023';
  end if;
  -- Never delete the last remaining roster row (0024's guard, kept).
  if exists (select 1 from public.admins a where a.user_id = p_user_id)
     and (select count(*) from public.admins) <= 1 then
    raise exception 'cannot remove the last admin' using errcode = '22023';
  end if;
  -- Never remove the last APPROVED account on the roster (D-PL1-d).
  if exists (
       select 1 from public.admins a join public.profiles p on p.id = a.user_id
       where a.user_id = p_user_id and p.is_approved
     )
     and not exists (
       select 1 from public.admins a join public.profiles p on p.id = a.user_id
       where p.is_approved and a.user_id <> p_user_id
     ) then
    raise exception 'cannot remove the last admin' using errcode = '22023';
  end if;

  delete from public.admins where user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;
revoke execute on function public.admin_remove_admin(uuid) from public, anon;
grant execute on function public.admin_remove_admin(uuid) to authenticated;

-- 0010's approval decision, under the same lock and the same re-check, and
-- refusing to decline the last approved account on the roster (a decline
-- turns its is_approved off, which under D-PL1-d ends its admin access).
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

  lock table public.admins in share row exclusive mode;
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_status = 'declined' then
    select a.user_id into v_user_id
    from public.applications a
    where a.id = p_application_id;
    if v_user_id is not null
       and exists (
         select 1 from public.admins ad join public.profiles p on p.id = ad.user_id
         where ad.user_id = v_user_id and p.is_approved
       )
       and not exists (
         select 1 from public.admins ad join public.profiles p on p.id = ad.user_id
         where p.is_approved and ad.user_id <> v_user_id
       ) then
      raise exception 'cannot decline the last admin' using errcode = '22023';
    end if;
    v_user_id := null;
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

-- =============================================================================
-- 3. A file row records that the server checked its bytes.
-- =============================================================================
alter table public.program_library_files
  add column if not exists attested_at timestamptz;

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

drop trigger if exists program_library_files_attest on public.program_library_files;
create trigger program_library_files_attest
  before insert or update on public.program_library_files
  for each row execute function public._program_library_file_attest();

-- Rows already here were never checked by the server under this contract:
-- they stay quarantined (attested_at NULL). Say how many.
do $$
declare
  n bigint;
begin
  select count(*) into n from public.program_library_files where attested_at is null;
  if n > 0 then
    raise notice '0040: % existing file row(s) quarantined until re-uploaded', n;
  end if;
end;
$$;

-- 0039's member yes/no, now also requiring the server's stamp.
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
      and f.attested_at is not null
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

-- 0039's service-only file read, now also requiring the server's stamp.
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
    and f.attested_at is not null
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

-- =============================================================================
-- 4. Post-conditions: refuse to commit a half-applied state.
-- =============================================================================
do $$
declare
  n int;
begin
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'program_library_delete_admin'
    and qual ~ 'program_library_object_releasable';
  if n <> 1 then raise exception '0040 post-check: delete policy'; end if;

  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'program_library_update_admin'
    and qual ~ 'program_library_upload_expected'
    and with_check ~ 'program_library_upload_expected';
  if n <> 1 then raise exception '0040 post-check: update policy'; end if;

  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program_library_%';
  if n <> 4 then raise exception '0040 post-check: % library storage policies, expected 4', n; end if;

  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_remove_admin(uuid)')
                 and prosrc ~ 'lock table public\.admins' and prosrc ~ 'p\.is_approved') then
    raise exception '0040 post-check: admin_remove_admin';
  end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_set_application_status(uuid,text)')
                 and prosrc ~ 'lock table public\.admins' and prosrc ~ 'cannot decline the last admin') then
    raise exception '0040 post-check: admin_set_application_status';
  end if;

  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'program_library_files'
                   and column_name = 'attested_at') then
    raise exception '0040 post-check: attested_at';
  end if;
  if not exists (select 1 from pg_trigger
                 where tgname = 'program_library_files_attest'
                   and tgrelid = 'public.program_library_files'::regclass
                   and tgenabled = 'O') then
    raise exception '0040 post-check: attest trigger';
  end if;
  if (select count(*) from pg_proc
      where oid in (to_regprocedure('public.program_library_file_allowed(uuid,text)'),
                    to_regprocedure('public.program_library_file_for_user(uuid,uuid,text)'))
        and prosrc ~ 'attested_at is not null') <> 2 then
    raise exception '0040 post-check: file reads';
  end if;
  if has_function_privilege('anon', 'public.program_library_object_releasable(text)', 'EXECUTE') then
    raise exception '0040 post-check: releasable granted to anon';
  end if;
end;
$$;

commit;
