-- TEST-only rollback. Removes the curated catalogue and its approvals.
begin;
drop function if exists public.darb_ai_catalogue_read();
drop table if exists public.darb_ai_catalogue;
commit;
