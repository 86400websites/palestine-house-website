-- Read-only post-migration verification. Run only on independently verified TEST.
-- Compare aggregate counts with preflight while application writes are paused.

-- Expected: all present = true.
select x.name, to_regclass(x.name) is not null as present from (values
 ('public.planning_events'),('public.planning_pending_drafts'),('public.planning_accepted_resources'),
 ('public.darb_ai_catalogue'),('public.planning_decision_history')) x(name);
select x.signature, to_regprocedure(x.signature) is not null as present from (values
 ('public.planning_update_event(uuid,integer,jsonb)'), ('public.planning_resolve_draft(uuid,boolean,jsonb)'),
 ('public.planning_transition_decision(uuid,integer,text,text,integer)'),
 ('public.planning_resolve_draft_attendance(uuid,jsonb,text,text,integer)'),
 ('public.planning_guard_retired_decisions()'), ('public.planning_attendance_decision_value(text)'),
 ('public.darb_ai_catalogue_read()'), ('public.planning_server_accept_resources(uuid,uuid,integer,uuid[],jsonb)'),
 ('public.planning_remove_resource(uuid,integer,uuid)')) x(signature);

-- Expected: guard trigger enabled (O); required functions SECURITY DEFINER
-- and their configured search path empty. Attendance parsing is an immutable
-- helper, not a SECURITY DEFINER function. Inspect any unexpected setting.
select t.tgname,t.tgenabled from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname='planning_events' and t.tgname='planning_guard_retired_decisions' and not t.tgisinternal;
select p.oid::regprocedure as function, p.prosecdef as security_definer, p.proconfig as configured_settings
from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
 ('planning_update_event','planning_transition_decision','planning_resolve_draft_attendance','planning_guard_retired_decisions','planning_attendance_decision_value') order by p.proname;

-- Expected: RLS enabled and history has only the intended approved-owner
-- SELECT policy. Investigate any extra permissive policies before use.
select c.relname,c.relrowsecurity as rls_enabled from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('planning_events','planning_pending_drafts','planning_accepted_resources','darb_ai_catalogue','planning_decision_history') order by c.relname;
select tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies
where schemaname='public' and tablename in ('planning_decision_history','planning_pending_drafts','planning_accepted_resources','darb_ai_catalogue') order by tablename,policyname;

-- Expected: history anon SELECT=false; authenticated SELECT=true and all
-- authenticated writes=false. Missing objects produce NULL, which is a failure.
select x.name,has_table_privilege('anon',to_regclass(x.name),'SELECT') as anon_select,
 has_table_privilege('authenticated',to_regclass(x.name),'SELECT') as authenticated_select,
 has_table_privilege('authenticated',to_regclass(x.name),'INSERT') as authenticated_insert,
 has_table_privilege('authenticated',to_regclass(x.name),'UPDATE') as authenticated_update,
 has_table_privilege('authenticated',to_regclass(x.name),'DELETE') as authenticated_delete
from (values ('public.planning_decision_history'),('public.planning_pending_drafts'),('public.planning_accepted_resources'),('public.darb_ai_catalogue')) x(name);

-- Expected: anon=false everywhere. Transition/draft resolver: authenticated
-- true. Guard/parser: authenticated false. Catalogue/store/accept: service
-- true and authenticated false. Remove-resource: authenticated true.
select x.signature,has_function_privilege('anon',to_regprocedure(x.signature),'EXECUTE') as anon_execute,
 has_function_privilege('authenticated',to_regprocedure(x.signature),'EXECUTE') as authenticated_execute,
 has_function_privilege('service_role',to_regprocedure(x.signature),'EXECUTE') as service_execute
from (values ('public.planning_transition_decision(uuid,integer,text,text,integer)'),
 ('public.planning_resolve_draft_attendance(uuid,jsonb,text,text,integer)'),('public.planning_guard_retired_decisions()'),
 ('public.planning_attendance_decision_value(text)'),('public.planning_resolve_draft(uuid,boolean,jsonb)'),
 ('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)'),('public.darb_ai_catalogue_read()'),
 ('public.planning_server_accept_resources(uuid,uuid,integer,uuid[],jsonb)'),('public.planning_remove_resource(uuid,integer,uuid)')) x(signature);

-- 0047 stores optional subject/value keys in decision JSON; it adds no
-- structured identity columns. Counts are aggregate and reveal no content.
-- Expected: first three counts unchanged from preflight; history initially
-- zero for a genuinely new table. Nonzero legacy counts require review.
select 'events' as item,count(*) as total from public.planning_events
union all select 'pending drafts',count(*) from public.planning_pending_drafts where state='pending'
union all select 'accepted resources',count(*) from public.planning_accepted_resources
union all select 'decision history',count(*) from public.planning_decision_history;
select count(*) filter(where d->>'status'='confirmed' and d->>'subject'='attendance') as structured_attendance_decisions,
 count(*) filter(where d->>'status'='confirmed' and not (d ? 'subject')) as unclassified_confirmed_decisions
from public.planning_events e cross join lateral jsonb_array_elements(e.decisions) d;
