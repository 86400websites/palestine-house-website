select to_regprocedure('public.planning_apply_review(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[])') is not null as review_present,
       to_regprocedure('public._planning_owned_event(uuid)') is not null as ownership_gate_present,
       to_regprocedure('public.planning_apply_review_with_task_revisions(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[],jsonb)') is null as new_rpc_absent;
