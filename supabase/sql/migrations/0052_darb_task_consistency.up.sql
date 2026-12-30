-- Atomic, explicitly selected task revisions around the existing review RPC.
begin;
create function public.planning_apply_review_with_task_revisions(
  p_event_id uuid, p_expected_version integer, p_patch jsonb,
  p_accept_drafts uuid[], p_dismiss_drafts uuid[], p_accept_tasks uuid[], p_dismiss_tasks uuid[],
  p_task_revisions jsonb
) returns table(version integer, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events; r jsonb; task public.planning_tasks; result record; seen uuid[] := '{}'; task_id uuid;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is null or ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = 'PT409';
  end if;
  if p_task_revisions is null or jsonb_typeof(p_task_revisions) <> 'array' or jsonb_array_length(p_task_revisions) > 100 then
    raise exception 'invalid task revisions' using errcode = '22023';
  end if;
  for r in select value from jsonb_array_elements(p_task_revisions) loop
    if jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'id') is distinct from 'string'
       or jsonb_typeof(r->'old_title') is distinct from 'string' or jsonb_typeof(r->'new_title') is distinct from 'string'
       or r->>'status' is distinct from 'todo' or char_length(btrim(r->>'new_title')) not between 1 and 300 then
      raise exception 'invalid task revision' using errcode = '22023';
    end if;
    begin task_id := (r->>'id')::uuid; exception when invalid_text_representation then
      raise exception 'invalid task revision' using errcode = '22023'; end;
    if task_id = any(seen) or task_id = any(coalesce(p_accept_tasks,'{}')) or task_id = any(coalesce(p_dismiss_tasks,'{}')) then
      raise exception 'invalid task revision' using errcode = '22023';
    end if;
    seen := array_append(seen, task_id);
    select * into task from public.planning_tasks t where t.id = task_id and t.event_id = ev.id for update;
    if not found or task.status <> 'todo' or task.title is distinct from r->>'old_title' then
      raise exception 'task changed; review again' using errcode = 'PT409';
    end if;
  end loop;
  if jsonb_array_length(p_task_revisions) > 0 and p_patch = '{}'::jsonb
     and cardinality(coalesce(p_accept_drafts,'{}')) = 0 and cardinality(coalesce(p_dismiss_drafts,'{}')) = 0
     and cardinality(coalesce(p_accept_tasks,'{}')) = 0 and cardinality(coalesce(p_dismiss_tasks,'{}')) = 0 then
    if ev.status = 'archived' then raise exception 'invalid request' using errcode = '22023'; end if;
    select ev.version, ev.updated_at into result;
  else
    select * into result from public.planning_apply_review(p_event_id,p_expected_version,p_patch,p_accept_drafts,p_dismiss_drafts,p_accept_tasks,p_dismiss_tasks);
  end if;
  for r in select value from jsonb_array_elements(p_task_revisions) loop
    update public.planning_tasks set title = btrim(r->>'new_title'), updated_at = now() where id = (r->>'id')::uuid and event_id = ev.id;
  end loop;
  return query select result.version, result.updated_at;
end;
$$;
revoke all on function public.planning_apply_review_with_task_revisions(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[],jsonb) from public, anon;
grant execute on function public.planning_apply_review_with_task_revisions(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[],jsonb) to authenticated;
commit;
