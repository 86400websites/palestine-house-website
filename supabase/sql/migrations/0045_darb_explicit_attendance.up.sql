-- Proposed migration: apply only after review and local/TEST verification.
-- This does not change quotas or the AI decision guard.
begin;
create function public.planning_server_save_explicit_attendance(
  p_user_id uuid, p_turn_id uuid, p_expected_version integer, p_attendance integer, p_explicit_change boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  turn public.planning_ai_turns;
  ev public.planning_events;
begin
  if p_user_id is null or not public._planning_user_approved(p_user_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into turn from public.planning_ai_turns t
    where t.id = p_turn_id and t.user_id = p_user_id;
  if not found or turn.event_id is null or turn.status <> 'pending' then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  ev := public._planning_owned_event_for(p_user_id, turn.event_id);
  select * into strict turn from public.planning_ai_turns t
    where t.id = p_turn_id and t.user_id = p_user_id for update;
  if turn.status <> 'pending' then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if ev.status = 'archived' or p_attendance is null or p_attendance not between 1 and 100000 then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if p_expected_version is null or ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  if (ev.field_sources ->> 'expected_attendance' = 'manual' and p_explicit_change is not true) or ev.expected_attendance = p_attendance then
    return false;
  end if;
  perform public._planning_apply_patch(turn.event_id, jsonb_build_object('expected_attendance', p_attendance),
    case when ev.field_sources ->> 'expected_attendance' = 'manual' then 'manual' else 'conversation' end);
  return true;
end;
$$;
revoke all on function public.planning_server_save_explicit_attendance(uuid, uuid, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.planning_server_save_explicit_attendance(uuid, uuid, integer, integer, boolean) to service_role;
commit;
