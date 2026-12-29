-- Read-only TEST preflight. No event identifiers or event content are returned.
-- Run only after independently confirming the SQL editor is connected to TEST.
-- Missing prerequisites or existing 0047 objects are STOP conditions.

-- Expected: every prerequisite present = true.
select x.name, to_regclass(x.name) is not null as present
from (values ('public.planning_events'), ('public.planning_ai_turns'), ('public.planning_pending_drafts'),
 ('public.planning_accepted_resources'), ('public.darb_ai_catalogue'), ('public.profiles')) x(name);

-- Expected: every prerequisite present = true. 0045 is not a prerequisite.
select x.signature, to_regprocedure(x.signature) is not null as present
from (values ('public.is_approved()'), ('public._planning_owned_event(uuid)'),
 ('public._planning_owned_event_for(uuid,uuid)'), ('public._planning_items_ok(jsonb,text)'),
 ('public._planning_apply_patch(uuid,jsonb,text)'), ('public.planning_update_event(uuid,integer,jsonb)'),
 ('public.planning_resolve_draft(uuid,boolean,jsonb)'), ('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)'),
 ('public.darb_ai_catalogue_read()'), ('public.planning_server_accept_resources(uuid,uuid,integer,uuid[],jsonb)'),
 ('public.planning_remove_resource(uuid,integer,uuid)')) x(signature);

-- Expected: all required columns present. Structured decisions are JSON,
-- not separate database columns.
select x.table_name, x.column_name, exists(select 1 from information_schema.columns c
 where c.table_schema='public' and c.table_name=x.table_name and c.column_name=x.column_name) as present
from (values ('planning_events','id'), ('planning_events','owner_id'), ('planning_events','status'),
 ('planning_events','version'), ('planning_events','decisions'), ('planning_events','proposals'),
 ('planning_events','expected_attendance'), ('planning_events','plan'),
 ('planning_pending_drafts','id'), ('planning_pending_drafts','event_id'), ('planning_pending_drafts','state'),
 ('planning_pending_drafts','draft'), ('planning_pending_drafts','base_plan'), ('planning_pending_drafts','base_version'),
 ('planning_accepted_resources','event_id'), ('planning_accepted_resources','resource_id')) x(table_name,column_name);

-- Expected: false throughout for a first application. Any existing object
-- needs explicit inspection: 0047 uses CREATE TABLE IF NOT EXISTS and rollback retains history.
select 'history table' as object, to_regclass('public.planning_decision_history') is not null as present
union all select 'attendance parser', to_regprocedure('public.planning_attendance_decision_value(text)') is not null
union all select 'decision transition', to_regprocedure('public.planning_transition_decision(uuid,integer,text,text,integer)') is not null
union all select 'draft attendance resolver', to_regprocedure('public.planning_resolve_draft_attendance(uuid,jsonb,text,text,integer)') is not null
union all select 'decision guard function', to_regprocedure('public.planning_guard_retired_decisions()') is not null
union all select 'decision guard trigger', exists(select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='planning_events' and t.tgname='planning_guard_retired_decisions' and not t.tgisinternal);

-- Expected: RLS enabled. Inspect the returned policies for approved-owner
-- access and ensure no additional permissive policies expose records.
select c.relname, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('planning_events','planning_pending_drafts','planning_accepted_resources','darb_ai_catalogue') order by c.relname;
select tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies
where schemaname='public' and tablename in ('planning_events','planning_pending_drafts','planning_accepted_resources','darb_ai_catalogue') order by tablename,policyname;

-- Expected: anonymous false; authenticated can SELECT the two owner-scoped
-- tables but cannot modify them. Catalogue metadata is not directly readable.
select x.name, has_table_privilege('anon',to_regclass(x.name),'SELECT') as anon_select,
 has_table_privilege('authenticated',to_regclass(x.name),'SELECT') as authenticated_select,
 has_table_privilege('authenticated',to_regclass(x.name),'INSERT') as authenticated_insert,
 has_table_privilege('authenticated',to_regclass(x.name),'UPDATE') as authenticated_update,
 has_table_privilege('authenticated',to_regclass(x.name),'DELETE') as authenticated_delete
from (values ('public.planning_pending_drafts'),('public.planning_accepted_resources'),('public.darb_ai_catalogue')) x(name);

-- Expected: server-only catalogue/store/accept RPCs have anon=false,
-- authenticated=false, service_role=true. User draft/remove RPCs have
-- anon=false and authenticated=true. NULL means a missing prerequisite.
select x.signature, has_function_privilege('anon',to_regprocedure(x.signature),'EXECUTE') as anon_execute,
 has_function_privilege('authenticated',to_regprocedure(x.signature),'EXECUTE') as authenticated_execute,
 has_function_privilege('service_role',to_regprocedure(x.signature),'EXECUTE') as service_execute
from (values ('public.darb_ai_catalogue_read()'), ('public.planning_server_store_draft(uuid,uuid,jsonb,jsonb,integer)'),
 ('public.planning_server_accept_resources(uuid,uuid,integer,uuid[],jsonb)'),
 ('public.planning_resolve_draft(uuid,boolean,jsonb)'), ('public.planning_remove_resource(uuid,integer,uuid)')) x(signature);

-- Aggregate only. Requires planning_events and the columns above to exist.
-- Nonzero counts require explicit review; heuristic counts do not prove that
-- records are safe or identify all ambiguous/conflicting legacy decisions.
with decision_rows as (
 select e.id, e.expected_attendance, d,
   array(select m[1] from regexp_matches(coalesce(d->>'text',''), '([0-9]+)', 'g') m) as numbers
 from public.planning_events e left join lateral jsonb_array_elements(e.decisions) d on true
), per_event as (
 select id, expected_attendance,
   count(*) filter (where d->>'status'='confirmed' and d->>'text' ~* '(attend|guest|people|audien|حضور|ضيوف|ضيف)' and d->>'text' ~ '[0-9]') as possible_attendance,
   count(*) filter (where d->>'status'='confirmed' and not (d ? 'subject')) as unclassified_confirmed,
   count(*) filter (where d->>'subject'='attendance' and (jsonb_typeof(d->'value') is distinct from 'number' or coalesce(d->>'value','') !~ '^[0-9]{1,6}$')) as malformed_structured,
   count(*) filter (where d->>'status'='confirmed' and expected_attendance is not null and
     d->>'text' ~* '(attend|guest|people|audien|حضور|ضيوف|ضيف)' and
     case when cardinality(numbers)=1 and length(numbers[1])<=6 then numbers[1]::integer <> expected_attendance else false end) as possible_mismatch
 from decision_rows group by id,expected_attendance
)
select count(*) as events, count(*) filter(where possible_attendance > 1) as events_with_possible_multiple_attendance_decisions,
 count(*) filter(where unclassified_confirmed > 0) as events_with_unclassified_confirmed_decisions,
 count(*) filter(where malformed_structured > 0) as events_with_malformed_structured_attendance,
 count(*) filter(where possible_mismatch > 0) as events_with_possible_attendance_mismatch
from per_event;

-- Record these aggregate counts securely and compare after applying. Pause
-- application writes for a meaningful before/after comparison.
select 'events' as item,count(*) as total from public.planning_events
union all select 'pending drafts',count(*) from public.planning_pending_drafts where state='pending'
union all select 'accepted resources',count(*) from public.planning_accepted_resources;
