-- 0037_program_library.down.sql
-- PL1 (Program Library) · 2026-12-21
--
-- Reverses 0037: drops the Program Library functions, the five storage
-- policies on bucket 'program-library', the four tables and the bucket.
--
-- ⚠️ Only run this to unwind a bad deploy BEFORE any real library content
-- exists. Once admins have published entries, fix forward instead.
--
-- It REFUSES rather than destroys:
--   - if any entry exists (rows are curated content; a .down.sql restores
--     rows, never Storage objects — D-PP-k), and
--   - if the bucket still holds objects (Storage bytes cannot be restored by
--     SQL; empty the bucket deliberately in the dashboard after taking a copy).
-- The preset categories are seed data and are dropped with their table.
--
-- Rollback order for a deploy: revert the app first (the pages call these
-- RPCs and fail closed to empty states without them), then run this.
-- Rehearse on TEST first (WORKFLOW.md §14).

begin;

do $guard$
begin
  if exists (select 1 from public.program_library_entries) then
    raise exception 'refusing to reverse 0037: program_library_entries holds % row(s); fix forward or remove them deliberately first',
      (select count(*) from public.program_library_entries)
      using errcode = '23514';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'program-library') then
    raise exception 'refusing to reverse 0037: bucket program-library still holds objects; copy and empty it deliberately first'
      using errcode = '23514';
  end if;
end
$guard$;

drop policy if exists "program_library_select_approved" on storage.objects;
drop policy if exists "program_library_select_admin" on storage.objects;
drop policy if exists "program_library_insert_admin" on storage.objects;
drop policy if exists "program_library_update_admin" on storage.objects;
drop policy if exists "program_library_delete_admin" on storage.objects;

drop function if exists public.admin_claim_stale_program_library_uploads();
drop function if exists public.admin_cancel_program_library_upload(uuid);
drop function if exists public.admin_finish_program_library_upload(uuid);
drop function if exists public.admin_begin_program_library_upload(uuid, text, text, text, bigint);
drop function if exists public.admin_set_program_library_published(uuid, boolean);
drop function if exists public.admin_save_program_library_entry(uuid, text, jsonb, text, text[]);
drop function if exists public.admin_get_program_library_entry(uuid);
drop function if exists public.admin_list_program_library_categories();
drop function if exists public.admin_list_program_library();
drop function if exists public.get_program_library_file(uuid, text);
drop function if exists public.get_program_library_entries();
drop function if exists public.program_library_upload_expected(text);
drop function if exists public.program_library_object_visible(text);
drop function if exists public._program_library_text(jsonb, text);
drop function if exists public._program_library_publish_issue(uuid);
drop function if exists public._program_library_visible(uuid);

drop table if exists public.program_library_uploads;
drop table if exists public.program_library_files;
drop table if exists public.program_library_entries;
drop table if exists public.program_library_categories;

-- Supabase blocks direct DELETEs on storage tables (storage.protect_delete)
-- to stop SQL orphaning Storage bytes. That cannot happen here: the guard at
-- the top refused unless the bucket holds no objects, so this removes an
-- EMPTY bucket row only. The switch is SET LOCAL: it ends with this
-- transaction. (Found by the TEST rehearsal, 2026-12-21: without it the down
-- failed with 42501 and rolled back whole.)
set local storage.allow_delete_query = 'true';
delete from storage.buckets where id = 'program-library';

commit;
