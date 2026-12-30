begin;
drop function if exists public.planning_apply_review_with_task_revisions(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[],jsonb);
commit;
