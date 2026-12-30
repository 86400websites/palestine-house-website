select p.prosecdef as security_definer, p.proconfig as settings,
       has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
       has_function_privilege('anon',p.oid,'execute') as anon_execute,
       has_function_privilege('public',p.oid,'execute') as public_execute
from pg_proc p where p.oid = to_regprocedure('public.planning_apply_review_with_task_revisions(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[],jsonb)');
