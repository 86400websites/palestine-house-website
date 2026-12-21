-- 0038_program_library_upload_path.down.sql
-- PL1 (Program Library) · 2026-12-21
--
-- Reverses 0038: drops the reserved-path read. No data is held by it.
--
-- Rollback order: revert the app first (finishing an upload calls this
-- function and fails closed without it: the upload is refused and its bytes
-- removed, nothing is registered). Run this BEFORE 0037's down, if that is
-- run at all. Rehearse on TEST first (WORKFLOW.md §14).

begin;

drop function if exists public.admin_get_program_library_upload(uuid);

commit;
