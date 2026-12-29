-- Preserve drafts and owner-scoped RLS for later recovery or re-application.
begin;
drop function if exists public.planning_resolve_draft(uuid, boolean, jsonb);
drop function if exists public.planning_server_store_draft(uuid, uuid, jsonb, jsonb, integer);
commit;
