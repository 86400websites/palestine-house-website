-- TEST proposal only. Requires 0035, 0036 and 0044; 0045 and 0047 are not prerequisites.
begin;
create table if not exists public.planning_accepted_resources (
  event_id uuid not null references public.planning_events(id) on delete cascade,
  resource_id uuid not null,
  title text not null,
  collection text not null,
  category text not null,
  accepted_at timestamptz not null default now(),
  primary key (event_id, resource_id)
);
alter table public.planning_accepted_resources enable row level security;
revoke all on public.planning_accepted_resources from public, anon, authenticated;
grant select on public.planning_accepted_resources to authenticated;
drop policy if exists planning_accepted_resources_owner on public.planning_accepted_resources;
create policy planning_accepted_resources_owner on public.planning_accepted_resources for select to authenticated
  using (public.is_approved() and exists (select 1 from public.planning_events e where e.id = event_id and e.owner_id = auth.uid()));

-- Server only: the app checks roster and validates the curated metadata; this
-- function independently rechecks ownership, version and current catalogue.
create function public.planning_server_accept_resources(p_user_id uuid, p_event_id uuid, p_version integer, p_ids uuid[], p_metadata jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events; added integer; validated jsonb;
begin
  ev := public._planning_owned_event_for(p_user_id, p_event_id);
  if ev.status = 'archived' then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_version is null or ev.version <> p_version then raise exception 'version conflict' using errcode = '40001'; end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 3 or
    (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) then raise exception 'invalid resources' using errcode = '22023'; end if;
  if jsonb_typeof(p_metadata) is distinct from 'array' or jsonb_array_length(p_metadata) <> cardinality(p_ids) then raise exception 'invalid metadata' using errcode = '22023'; end if;
  -- Capture one catalogue result and insert only its validated records. The
  -- metadata is a comparison value, never the source of the stored records.
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'collection', c.collection, 'category', c.category)), '[]'::jsonb)
    into validated from public.darb_ai_catalogue_read() c
      where c.id = any(p_ids) and exists (select 1 from jsonb_array_elements(p_metadata) m
        where m->>'id' = c.id::text and m->>'title' = c.title and m->>'collection' = c.collection and m->>'category' = c.category);
  if jsonb_array_length(validated) <> cardinality(p_ids) then
    raise exception 'resource unavailable' using errcode = '22023';
  end if;
  insert into public.planning_accepted_resources(event_id, resource_id, title, collection, category)
    select ev.id, c.id, c.title, c.collection, c.category
      from jsonb_to_recordset(validated) as c(id uuid, title text, collection text, category text)
    on conflict (event_id, resource_id) do nothing;
  get diagnostics added = row_count;
  if added > 0 then perform public._planning_apply_patch(ev.id, '{}'::jsonb, 'manual'); end if;
end;
$$;
revoke all on function public.planning_server_accept_resources(uuid, uuid, integer, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.planning_server_accept_resources(uuid, uuid, integer, uuid[], jsonb) to service_role;

create function public.planning_remove_resource(p_event_id uuid, p_version integer, p_resource_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare ev public.planning_events; removed integer;
begin
  ev := public._planning_owned_event(p_event_id);
  if ev.status = 'archived' then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_version is null or ev.version <> p_version then raise exception 'version conflict' using errcode = '40001'; end if;
  delete from public.planning_accepted_resources where event_id = ev.id and resource_id = p_resource_id;
  get diagnostics removed = row_count;
  if removed > 0 then perform public._planning_apply_patch(ev.id, '{}'::jsonb, 'manual'); end if;
end;
$$;
revoke all on function public.planning_remove_resource(uuid, integer, uuid) from public, anon;
grant execute on function public.planning_remove_resource(uuid, integer, uuid) to authenticated;
commit;
