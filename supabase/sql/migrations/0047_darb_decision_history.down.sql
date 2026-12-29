-- Rollback retains the owner-scoped history table and its RLS: dropping it
-- would destroy prior decisions. Re-applying 0047 reuses that table.
begin;
drop function if exists public.planning_resolve_draft_attendance(uuid, jsonb, text, text, integer);
drop trigger if exists planning_guard_retired_decisions on public.planning_events;
drop function if exists public.planning_guard_retired_decisions();
drop function if exists public.planning_attendance_decision_value(text);
drop function if exists public.planning_transition_decision(uuid, integer, text, text, integer);
create or replace function public.planning_update_event(p_event_id uuid, p_expected_version integer, p_patch jsonb)
returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  ev := public._planning_apply_patch(p_event_id, p_patch, 'manual');
  return query select ev.version, ev.updated_at;
end;
$$;
commit;
