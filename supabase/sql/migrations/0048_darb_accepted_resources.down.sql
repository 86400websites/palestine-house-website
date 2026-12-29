-- Preserve accepted records and their owner-only RLS for recovery. Roll back
-- the application at the same time; reapplying 0048 restores the RPCs.
begin;
drop function if exists public.planning_server_accept_resources(uuid, uuid, integer, uuid[], jsonb);
drop function if exists public.planning_remove_resource(uuid, integer, uuid);
commit;
