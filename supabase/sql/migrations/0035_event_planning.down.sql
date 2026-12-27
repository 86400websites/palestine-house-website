-- 0035_event_planning.down.sql
--
-- Reverses 0035_event_planning.up.sql exactly: drops the planning RPCs, the
-- internal helpers and the five planning_ tables (their policies and indexes
-- go with them). Nothing outside the planning_ objects is touched.
--
-- ⚠️ DESTRUCTIVE. Every partner's saved events, conversations and tasks are
-- deleted permanently. Before running this on PRODUCTION, take a backup or an
-- export of the planning_ tables, and prefer turning the feature off in the
-- app (remove the routes / set PLANNING_AI_ENABLED=false) if the problem is
-- only the AI. Run on TEST first, like every migration.

begin;

drop function if exists public.planning_apply_ai_update(uuid, integer, jsonb, jsonb);
drop function if exists public.planning_finish_ai_turn(uuid, text, uuid, text, boolean, text);
drop function if exists public.planning_claim_ai_turn(uuid, uuid, text, integer, integer);
drop function if exists public.planning_set_ai_consent(text, boolean);
drop function if exists public.planning_delete_task(uuid);
drop function if exists public.planning_upsert_task(uuid, uuid, uuid, text, text, text, date);
drop function if exists public.planning_delete_event(uuid, text);
drop function if exists public.planning_set_status(uuid, text);
drop function if exists public.planning_save_guided_answer(uuid, integer, jsonb, uuid, text, uuid, text);
drop function if exists public.planning_update_event(uuid, integer, jsonb);
drop function if exists public.planning_create_event(uuid, text, text, text);

drop function if exists public._planning_apply_patch(uuid, jsonb, text);
drop function if exists public._planning_owned_event(uuid);
drop function if exists public._planning_items_ok(jsonb, text);
drop function if exists public._planning_plan_keys();
drop function if exists public._planning_fact_keys();
drop function if exists public._planning_is_stage(text);

drop table if exists public.planning_ai_turns;
drop table if exists public.planning_user_settings;
drop table if exists public.planning_tasks;
drop table if exists public.planning_messages;
drop table if exists public.planning_events;

commit;
