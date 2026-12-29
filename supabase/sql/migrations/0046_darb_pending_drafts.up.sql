-- Proposal for review; do not apply to a hosted database without approval.
begin;
create table if not exists public.planning_pending_drafts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.planning_events(id) on delete cascade,
  turn_id uuid not null unique references public.planning_ai_turns(id) on delete cascade,
  draft jsonb not null,
  base_plan jsonb not null,
  base_version integer not null check (base_version > 0),
  created_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending', 'accepted', 'dismissed')),
  check (jsonb_typeof(draft) = 'object' and jsonb_typeof(base_plan) = 'object')
);
alter table public.planning_pending_drafts enable row level security;
revoke all on public.planning_pending_drafts from public, anon, authenticated;
grant select on public.planning_pending_drafts to authenticated;
drop policy if exists planning_pending_drafts_select_owner on public.planning_pending_drafts;
create policy planning_pending_drafts_select_owner on public.planning_pending_drafts
  for select to authenticated using (
    public.is_approved() and exists (select 1 from public.planning_events e where e.id = event_id and e.owner_id = auth.uid())
  );

-- The application invokes this only after session, roster and consent checks.
create function public.planning_server_store_draft(p_user_id uuid, p_turn_id uuid, p_draft jsonb, p_base_plan jsonb, p_base_version integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.planning_ai_turns; e public.planning_events; result uuid; k text;
begin
  if p_user_id is null or not public._planning_user_approved(p_user_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into t from public.planning_ai_turns where id = p_turn_id and user_id = p_user_id;
  if not found or t.event_id is null then raise exception 'not permitted' using errcode = '42501'; end if;
  e := public._planning_owned_event_for(p_user_id, t.event_id);
  select * into strict t from public.planning_ai_turns where id = p_turn_id and user_id = p_user_id for update;
  if t.status <> 'completed' or t.assistant_message_id is null or e.status = 'archived' then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_base_version is null or p_base_version < 1 or p_base_plan is null or not public._planning_items_ok(p_base_plan, 'plan') or
     p_draft is null or jsonb_typeof(p_draft) <> 'object' or not public._planning_items_ok(p_draft, 'plan')
     or (select count(*) from jsonb_object_keys(p_draft)) not between 1 and 4 then
    raise exception 'invalid draft' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_draft) loop
    if jsonb_typeof(p_draft -> k) <> 'string' or char_length(btrim(p_draft ->> k)) not between 1 and 1600 then
      raise exception 'invalid draft' using errcode = '22023';
    end if;
  end loop;
  insert into public.planning_pending_drafts(event_id, turn_id, draft, base_plan, base_version)
    values (e.id, t.id, p_draft, p_base_plan, p_base_version)
    on conflict (turn_id) do nothing returning id into result;
  if result is null then select id into result from public.planning_pending_drafts where turn_id = t.id; end if;
  return result;
end;
$$;
revoke all on function public.planning_server_store_draft(uuid, uuid, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.planning_server_store_draft(uuid, uuid, jsonb, jsonb, integer) to service_role;

create function public.planning_resolve_draft(p_draft_id uuid, p_accept boolean, p_edited jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.planning_pending_drafts; e public.planning_events; changes jsonb; k text;
begin
  if auth.uid() is null or not public.is_approved() then raise exception 'not permitted' using errcode = '42501'; end if;
  select * into d from public.planning_pending_drafts where id = p_draft_id;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;
  e := public._planning_owned_event(d.event_id);
  select * into strict d from public.planning_pending_drafts where id = p_draft_id for update;
  if d.state <> 'pending' or e.status = 'archived' or p_accept is null then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_accept then
    if e.version <> d.base_version then raise exception 'plan changed' using errcode = '40001'; end if;
    changes := coalesce(p_edited, d.draft);
    if jsonb_typeof(changes) <> 'object' or not public._planning_items_ok(changes, 'plan')
       or (select count(*) from jsonb_object_keys(changes)) = 0 then
      raise exception 'invalid draft' using errcode = '22023';
    end if;
    for k in select jsonb_object_keys(changes) loop
      if not (d.draft ? k) or jsonb_typeof(changes -> k) <> 'string'
         or char_length(btrim(changes ->> k)) not between 1 and 6000 then
        raise exception 'invalid draft' using errcode = '22023';
      end if;
      if (e.plan -> k) is distinct from (d.base_plan -> k) then
        raise exception 'plan changed' using errcode = '40001';
      end if;
    end loop;
    perform public._planning_apply_patch(e.id, jsonb_build_object('plan', changes), 'manual');
  end if;
  update public.planning_pending_drafts set state = case when p_accept then 'accepted' else 'dismissed' end where id = d.id;
end;
$$;
revoke all on function public.planning_resolve_draft(uuid, boolean, jsonb) from public, anon;
grant execute on function public.planning_resolve_draft(uuid, boolean, jsonb) to authenticated;
commit;
