-- 0035_event_planning.up.sql
-- EP1 — AI Event Planning Assistant + My Events (owner-authorised extension).
--
-- WHY THIS EXISTS
-- ---------------
-- The Community Platform has been a reference with no saved per-user state
-- beyond the partner's own account (D-PP-b). The owner has explicitly
-- authorised ONE exception: a private event-planning workspace where each
-- approved partner keeps their own events, the planning conversation and the
-- plan that grows out of it. Nothing else about the reference platform
-- changes, and no existing table, policy or function is touched here.
--
-- `programming_sessions` is NOT reused (CLAUDE.md: it stays default-deny with
-- zero policies and zero rows). Everything below is new and prefixed
-- `planning_`.
--
-- TABLES
-- ------
--   planning_events         one row per event: structured details, the plan
--                           sections, and the compact memory (decisions, open
--                           questions, pending proposals, summary, next step).
--                           `version` gives optimistic concurrency so two tabs
--                           (or a tab and a streaming AI reply) cannot silently
--                           overwrite each other.
--   planning_messages       the conversation, per event. (event_id, client_id)
--                           is unique, so a retried send can never duplicate.
--   planning_tasks          the checklist, per event.
--   planning_user_settings  per-user AI-processing consent.
--   planning_ai_turns       one row per AI attempt. Content-free (ids, status,
--                           timestamps). It is the shared, cross-instance rate
--                           limiter, the duplicate-request guard and the
--                           retry ledger — Postgres instead of a new paid
--                           service. Not client-readable at all.
--
-- ACCESS MODEL (matches 0003/0004/0012/0018)
-- ------------------------------------------
--   * RLS on every table, default-deny.
--   * Clients may only SELECT, and only rows of events they OWN while they are
--     APPROVED (`is_approved()` is evaluated on every read, so a revoked
--     partner loses access on the next request). Child tables prove ownership
--     through their parent event — they carry no owner column of their own.
--   * Every WRITE goes through a hardened SECURITY DEFINER RPC: pinned
--     search_path = '', fully-qualified objects, auth.uid() authorisation
--     (never an owner argument), is_approved() checked inside, EXECUTE revoked
--     from public/anon then granted to authenticated. A pending, declined or
--     revoked caller gets 42501 from every RPC.
--   * Not-owned and not-found are the SAME error (42501), so ids cannot be
--     probed.
--   * Deleting an event cascades to its messages and tasks; AI turn rows keep
--     no content and have their event reference nulled.
--
-- Apply to TEST first, then PRODUCTION, by hand in the SQL Editor
-- (supabase/sql/README.md §3). Verify with
-- verification/0035_verify_TEST_db_only.sql (TEST) and
-- verification/0035_verify_PROD_safe_readonly.sql (any database).

begin;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table public.planning_events (
  id                     uuid        primary key default gen_random_uuid(),
  owner_id               uuid        not null references auth.users (id) on delete cascade,
  create_client_id       uuid,
  title                  text        not null,
  title_is_provisional   boolean     not null default true,
  category               text,
  status                 text        not null default 'draft',
  status_before_archive  text,
  current_stage          text        not null default 'idea',

  -- Structured event details (the "facts"). NULL = not decided yet.
  description            text,
  purpose                text,
  audience               text,
  expected_attendance    integer,
  budget_amount          numeric(12, 2),
  currency               text,
  event_date             date,
  start_time             time,
  end_time               time,
  timezone               text,
  venue                  text,
  location               text,
  languages              text,
  accessibility          text,

  -- Editable plan sections (budget breakdown, programme, …) as one object.
  plan                   jsonb       not null default '{}'::jsonb,
  -- Where each fact came from: 'manual' (typed by the partner in a form),
  -- 'guided' (answered in guided planning) or 'conversation' (stated in the
  -- chat and extracted by the assistant). The assistant may never overwrite a
  -- 'manual' fact — enforced in planning_apply_ai_update below.
  field_sources          jsonb       not null default '{}'::jsonb,

  -- Compact memory.
  decisions              jsonb       not null default '[]'::jsonb,
  open_questions         jsonb       not null default '[]'::jsonb,
  proposals              jsonb       not null default '[]'::jsonb,
  summary                text,
  next_step              text,

  version                integer     not null default 1,
  last_activity_at       timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint planning_events_title_len      check (char_length(btrim(title)) between 1 and 120),
  constraint planning_events_category_len   check (category is null or char_length(category) between 1 and 80),
  constraint planning_events_status         check (status in ('draft', 'planning', 'ready', 'completed', 'archived')),
  constraint planning_events_prev_status    check (status_before_archive is null
                                                   or status_before_archive in ('draft', 'planning', 'ready', 'completed')),
  constraint planning_events_stage          check (current_stage in ('idea', 'audience', 'logistics', 'people',
                                                                      'promotion', 'event_day', 'follow_up')),
  constraint planning_events_description_len check (description is null or char_length(description) <= 2000),
  constraint planning_events_purpose_len    check (purpose is null or char_length(purpose) <= 1500),
  constraint planning_events_audience_len   check (audience is null or char_length(audience) <= 1500),
  constraint planning_events_attendance     check (expected_attendance is null or expected_attendance between 1 and 100000),
  constraint planning_events_budget         check (budget_amount is null or (budget_amount >= 0 and budget_amount < 10000000000)),
  constraint planning_events_currency       check (currency is null or currency ~ '^[A-Z]{3}$'),
  constraint planning_events_timezone_len   check (timezone is null or char_length(timezone) <= 64),
  constraint planning_events_venue_len      check (venue is null or char_length(venue) <= 300),
  constraint planning_events_location_len   check (location is null or char_length(location) <= 300),
  constraint planning_events_languages_len  check (languages is null or char_length(languages) <= 200),
  constraint planning_events_access_len     check (accessibility is null or char_length(accessibility) <= 1000),
  constraint planning_events_summary_len    check (summary is null or char_length(summary) <= 2000),
  constraint planning_events_next_step_len  check (next_step is null or char_length(next_step) <= 400),
  constraint planning_events_plan_shape     check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 60000),
  constraint planning_events_sources_shape  check (jsonb_typeof(field_sources) = 'object'),
  constraint planning_events_decisions_shape check (jsonb_typeof(decisions) = 'array'
                                                    and jsonb_array_length(decisions) <= 60),
  constraint planning_events_questions_shape check (jsonb_typeof(open_questions) = 'array'
                                                    and jsonb_array_length(open_questions) <= 12),
  constraint planning_events_proposals_shape check (jsonb_typeof(proposals) = 'array'
                                                    and jsonb_array_length(proposals) <= 20),
  constraint planning_events_version_pos    check (version >= 1),
  constraint planning_events_create_once    unique (owner_id, create_client_id)
);

create index planning_events_owner_activity_idx
  on public.planning_events (owner_id, last_activity_at desc);

create table public.planning_messages (
  id          uuid        primary key default gen_random_uuid(),
  event_id    uuid        not null references public.planning_events (id) on delete cascade,
  client_id   uuid        not null,
  role        text        not null,
  content     text        not null,
  status      text        not null default 'complete',
  seq         bigint      generated always as identity,
  created_at  timestamptz not null default now(),

  constraint planning_messages_role      check (role in ('user', 'assistant', 'guide')),
  constraint planning_messages_status    check (status in ('complete', 'interrupted')),
  constraint planning_messages_content   check (char_length(content) between 1 and 12000),
  constraint planning_messages_once      unique (event_id, client_id)
);

create index planning_messages_event_seq_idx
  on public.planning_messages (event_id, seq desc);

create table public.planning_tasks (
  id            uuid        primary key default gen_random_uuid(),
  event_id      uuid        not null references public.planning_events (id) on delete cascade,
  client_id     uuid,
  title         text        not null,
  stage         text        not null,
  status        text        not null default 'todo',
  source        text        not null default 'user',
  due_date      date,
  position      integer     not null default 0,
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint planning_tasks_title_len  check (char_length(btrim(title)) between 1 and 300),
  constraint planning_tasks_stage      check (stage in ('idea', 'audience', 'logistics', 'people',
                                                      'promotion', 'event_day', 'follow_up')),
  constraint planning_tasks_status     check (status in ('suggested', 'todo', 'done')),
  constraint planning_tasks_source     check (source in ('user', 'assistant', 'guided')),
  constraint planning_tasks_once       unique (event_id, client_id)
);

create index planning_tasks_event_idx
  on public.planning_tasks (event_id, position, created_at);

create table public.planning_user_settings (
  user_id             uuid        primary key references auth.users (id) on delete cascade,
  ai_consent_version  text,
  ai_consent_at       timestamptz,
  updated_at          timestamptz not null default now(),

  constraint planning_user_settings_version_len
    check (ai_consent_version is null or char_length(ai_consent_version) between 1 and 40)
);

create table public.planning_ai_turns (
  id                    uuid        primary key default gen_random_uuid(),
  user_id               uuid        not null references auth.users (id) on delete cascade,
  event_id              uuid        references public.planning_events (id) on delete set null,
  user_message_id       uuid        references public.planning_messages (id) on delete set null,
  assistant_message_id  uuid        references public.planning_messages (id) on delete set null,
  status                text        not null default 'pending',
  error_code            text,
  applied_at            timestamptz,
  created_at            timestamptz not null default now(),
  finished_at           timestamptz,

  constraint planning_ai_turns_status    check (status in ('pending', 'completed', 'failed', 'cancelled')),
  constraint planning_ai_turns_error_len check (error_code is null or error_code ~ '^[a-z_]{1,40}$')
);

create index planning_ai_turns_user_time_idx
  on public.planning_ai_turns (user_id, created_at desc);
create index planning_ai_turns_message_idx
  on public.planning_ai_turns (user_message_id, created_at desc);
create index planning_ai_turns_event_idx
  on public.planning_ai_turns (event_id, status);

-- ---------------------------------------------------------------------------
-- 2. Row Level Security: default-deny, then owner + approved SELECT only.
-- ---------------------------------------------------------------------------

alter table public.planning_events        enable row level security;
alter table public.planning_messages      enable row level security;
alter table public.planning_tasks         enable row level security;
alter table public.planning_user_settings enable row level security;
alter table public.planning_ai_turns      enable row level security;

create policy planning_events_select_own
  on public.planning_events
  for select
  to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_approved()));

create policy planning_messages_select_own
  on public.planning_messages
  for select
  to authenticated
  using (
    (select public.is_approved())
    and exists (
      select 1 from public.planning_events e
      where e.id = planning_messages.event_id
        and e.owner_id = (select auth.uid())
    )
  );

create policy planning_tasks_select_own
  on public.planning_tasks
  for select
  to authenticated
  using (
    (select public.is_approved())
    and exists (
      select 1 from public.planning_events e
      where e.id = planning_tasks.event_id
        and e.owner_id = (select auth.uid())
    )
  );

create policy planning_user_settings_select_own
  on public.planning_user_settings
  for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_approved()));

-- planning_ai_turns: no policy at all — never client-readable.

-- Table privileges: nothing for anon; SELECT only for authenticated (RLS still
-- decides which rows). Writes exist only inside the RPCs below.
revoke all on public.planning_events, public.planning_messages, public.planning_tasks,
              public.planning_user_settings, public.planning_ai_turns
  from public, anon, authenticated;
grant select on public.planning_events, public.planning_messages, public.planning_tasks,
                public.planning_user_settings
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Internal helpers (not client-callable)
-- ---------------------------------------------------------------------------

-- The stage keys, in journey order.
create or replace function public._planning_is_stage(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p in ('idea', 'audience', 'logistics', 'people', 'promotion', 'event_day', 'follow_up');
$$;

-- The structured "fact" columns a patch may set.
create or replace function public._planning_fact_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['title', 'category', 'description', 'purpose', 'audience', 'expected_attendance',
               'budget_amount', 'currency', 'event_date', 'start_time', 'end_time', 'timezone',
               'venue', 'location', 'languages', 'accessibility'];
$$;

create or replace function public._planning_plan_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['budget_breakdown', 'logistics', 'team', 'programme', 'promotion',
               'event_day', 'evaluation', 'notes'];
$$;

-- Shape check for the memory arrays and the plan object. Lengths are bounded
-- so a single row cannot grow without limit.
create or replace function public._planning_items_ok(p_value jsonb, p_kind text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
  k    text;
begin
  if p_kind = 'plan' then
    if jsonb_typeof(p_value) <> 'object' then return false; end if;
    for k, item in select * from jsonb_each(p_value) loop
      if not (k = any (public._planning_plan_keys())) then return false; end if;
      if jsonb_typeof(item) not in ('string', 'null') then return false; end if;
      if jsonb_typeof(item) = 'string' and char_length(item #>> '{}') > 6000 then return false; end if;
    end loop;
    return true;
  end if;

  if jsonb_typeof(p_value) <> 'array' then return false; end if;

  for item in select * from jsonb_array_elements(p_value) loop
    if jsonb_typeof(item) <> 'object' then return false; end if;
    if jsonb_typeof(item -> 'id') <> 'string' or char_length(item ->> 'id') not between 1 and 40 then
      return false;
    end if;

    if p_kind = 'decisions' then
      if jsonb_typeof(item -> 'text') <> 'string'
         or char_length(btrim(item ->> 'text')) not between 1 and 500
         or not public._planning_is_stage(item ->> 'stage')
         or coalesce(item ->> 'status', '') not in ('confirmed', 'suggested') then
        return false;
      end if;
    elsif p_kind = 'open_questions' then
      if jsonb_typeof(item -> 'text') <> 'string'
         or char_length(btrim(item ->> 'text')) not between 1 and 300
         or not public._planning_is_stage(item ->> 'stage') then
        return false;
      end if;
    elsif p_kind = 'proposals' then
      if not ((item ->> 'field') = any (public._planning_fact_keys()))
         or jsonb_typeof(item -> 'value') not in ('string', 'number')
         or char_length(item ->> 'value') not between 1 and 2000
         or (item ? 'note' and (jsonb_typeof(item -> 'note') <> 'string'
                                or char_length(item ->> 'note') > 300)) then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- Lock and return the caller's own event. Not-approved, not-owned and
-- not-found are all the same 42501, so ids cannot be probed.
create or replace function public._planning_owned_event(p_event_id uuid)
returns public.planning_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.planning_events;
begin
  if (select auth.uid()) is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  select * into ev
  from public.planning_events e
  where e.id = p_event_id
    and e.owner_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return ev;
end;
$$;

-- Apply a validated patch to one (already locked, already owned) event and
-- bump its version. p_source is 'manual' | 'guided' | 'conversation'.
-- Unknown keys are refused; type errors surface as Postgres cast errors;
-- length/shape limits are the table CHECKs plus _planning_items_ok.
create or replace function public._planning_apply_patch(
  p_event_id uuid,
  p_patch    jsonb,
  p_source   text
)
returns public.planning_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev        public.planning_events;
  k         text;
  v         jsonb;
  sources   jsonb;
  new_plan  jsonb;
  facts     text[] := public._planning_fact_keys();
  allowed   text[] := public._planning_fact_keys()
                      || array['current_stage', 'plan', 'decisions', 'open_questions',
                               'proposals', 'summary', 'next_step'];
begin
  if p_source not in ('manual', 'guided', 'conversation') then
    raise exception 'invalid source' using errcode = '22023';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;

  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (allowed)) then
      raise exception 'unknown field %', k using errcode = '22023';
    end if;
  end loop;

  select * into ev from public.planning_events where id = p_event_id;
  sources := ev.field_sources;

  -- Facts: record provenance; NULL clears the fact and its provenance.
  foreach k in array facts loop
    if p_patch ? k then
      v := p_patch -> k;
      if v is null or jsonb_typeof(v) = 'null' then
        sources := sources - k;
      else
        sources := jsonb_set(sources, array[k], to_jsonb(p_source));
      end if;
    end if;
  end loop;

  if p_patch ? 'plan' then
    if not public._planning_items_ok(p_patch -> 'plan', 'plan') then
      raise exception 'invalid plan' using errcode = '22023';
    end if;
    -- Merge key-wise so editing one section never wipes another; a JSON null
    -- clears that section.
    new_plan := ev.plan || (p_patch -> 'plan');
    new_plan := (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
                 from jsonb_each(new_plan) where jsonb_typeof(value) <> 'null');
  else
    new_plan := ev.plan;
  end if;

  foreach k in array array['decisions', 'open_questions', 'proposals'] loop
    if p_patch ? k and not public._planning_items_ok(p_patch -> k, k) then
      raise exception 'invalid %', k using errcode = '22023';
    end if;
  end loop;

  if p_patch ? 'current_stage' and not public._planning_is_stage(p_patch ->> 'current_stage') then
    raise exception 'invalid stage' using errcode = '22023';
  end if;

  update public.planning_events e set
    title                = case when p_patch ? 'title' then btrim(p_patch ->> 'title') else e.title end,
    title_is_provisional = case when p_patch ? 'title' and p_source <> 'conversation' then false
                                else e.title_is_provisional end,
    category             = case when p_patch ? 'category' then nullif(btrim(p_patch ->> 'category'), '') else e.category end,
    description          = case when p_patch ? 'description' then nullif(btrim(p_patch ->> 'description'), '') else e.description end,
    purpose              = case when p_patch ? 'purpose' then nullif(btrim(p_patch ->> 'purpose'), '') else e.purpose end,
    audience             = case when p_patch ? 'audience' then nullif(btrim(p_patch ->> 'audience'), '') else e.audience end,
    expected_attendance  = case when p_patch ? 'expected_attendance' then (p_patch ->> 'expected_attendance')::integer else e.expected_attendance end,
    budget_amount        = case when p_patch ? 'budget_amount' then (p_patch ->> 'budget_amount')::numeric(12, 2) else e.budget_amount end,
    currency             = case when p_patch ? 'currency' then upper(nullif(btrim(p_patch ->> 'currency'), '')) else e.currency end,
    event_date           = case when p_patch ? 'event_date' then (nullif(p_patch ->> 'event_date', ''))::date else e.event_date end,
    start_time           = case when p_patch ? 'start_time' then (nullif(p_patch ->> 'start_time', ''))::time else e.start_time end,
    end_time             = case when p_patch ? 'end_time' then (nullif(p_patch ->> 'end_time', ''))::time else e.end_time end,
    timezone             = case when p_patch ? 'timezone' then nullif(btrim(p_patch ->> 'timezone'), '') else e.timezone end,
    venue                = case when p_patch ? 'venue' then nullif(btrim(p_patch ->> 'venue'), '') else e.venue end,
    location             = case when p_patch ? 'location' then nullif(btrim(p_patch ->> 'location'), '') else e.location end,
    languages            = case when p_patch ? 'languages' then nullif(btrim(p_patch ->> 'languages'), '') else e.languages end,
    accessibility        = case when p_patch ? 'accessibility' then nullif(btrim(p_patch ->> 'accessibility'), '') else e.accessibility end,
    current_stage        = case when p_patch ? 'current_stage' then p_patch ->> 'current_stage' else e.current_stage end,
    plan                 = new_plan,
    decisions            = case when p_patch ? 'decisions' then p_patch -> 'decisions' else e.decisions end,
    open_questions       = case when p_patch ? 'open_questions' then p_patch -> 'open_questions' else e.open_questions end,
    proposals            = case when p_patch ? 'proposals' then p_patch -> 'proposals' else e.proposals end,
    summary              = case when p_patch ? 'summary' then nullif(btrim(p_patch ->> 'summary'), '') else e.summary end,
    next_step            = case when p_patch ? 'next_step' then nullif(btrim(p_patch ->> 'next_step'), '') else e.next_step end,
    field_sources        = sources,
    status               = case when e.status = 'draft' then 'planning' else e.status end,
    version              = e.version + 1,
    last_activity_at     = now(),
    updated_at           = now()
  where e.id = p_event_id
  returning * into ev;

  return ev;
end;
$$;

revoke execute on function public._planning_is_stage(text)                     from public, anon, authenticated;
revoke execute on function public._planning_fact_keys()                        from public, anon, authenticated;
revoke execute on function public._planning_plan_keys()                        from public, anon, authenticated;
revoke execute on function public._planning_items_ok(jsonb, text)              from public, anon, authenticated;
revoke execute on function public._planning_owned_event(uuid)                  from public, anon, authenticated;
revoke execute on function public._planning_apply_patch(uuid, jsonb, text)     from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Client RPCs
-- ---------------------------------------------------------------------------

-- Create a private event draft. Idempotent on p_client_id (a double-submitted
-- form returns the same event). Optionally stores the partner's first message.
create or replace function public.planning_create_event(
  p_client_id     uuid,
  p_title         text,
  p_category      text default null,
  p_first_message text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me        uuid := (select auth.uid());
  new_id    uuid;
  n_events  integer;
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_client_id is null then
    raise exception 'client id required' using errcode = '22023';
  end if;

  select id into new_id from public.planning_events
   where owner_id = me and create_client_id = p_client_id;
  if found then
    return new_id;
  end if;

  select count(*) into n_events from public.planning_events where owner_id = me;
  if n_events >= 100 then
    raise exception 'event limit reached' using errcode = 'P0001', hint = 'event_limit';
  end if;

  insert into public.planning_events (owner_id, create_client_id, title, category, status)
  values (me, p_client_id, btrim(coalesce(nullif(btrim(p_title), ''), 'Untitled event')),
          nullif(btrim(coalesce(p_category, '')), ''),
          case when nullif(btrim(coalesce(p_first_message, '')), '') is null then 'draft' else 'planning' end)
  returning id into new_id;

  if nullif(btrim(coalesce(p_first_message, '')), '') is not null then
    insert into public.planning_messages (event_id, client_id, role, content)
    values (new_id, p_client_id, 'user', left(btrim(p_first_message), 2000));
  end if;

  return new_id;
end;
$$;

-- Partner edit (rename, details, plan sections, stage, decisions, questions,
-- accepting/dismissing proposals). p_expected_version = NULL skips the check;
-- a stale version raises 40001 so the client can reload and retry.
create or replace function public.planning_update_event(
  p_event_id         uuid,
  p_expected_version integer,
  p_patch            jsonb
)
returns table (version integer, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  ev := public._planning_apply_patch(p_event_id, p_patch, 'manual');
  return query select ev.version, ev.updated_at;
end;
$$;

-- Guided planning: one answer saved as a fact or plan section, plus the
-- question and answer kept in the conversation history, atomically.
create or replace function public.planning_save_guided_answer(
  p_event_id          uuid,
  p_expected_version  integer,
  p_patch             jsonb,
  p_question_client_id uuid,
  p_question          text,
  p_answer_client_id  uuid,
  p_answer            text
)
returns table (version integer, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;

  if nullif(btrim(coalesce(p_question, '')), '') is not null and p_question_client_id is not null then
    insert into public.planning_messages (event_id, client_id, role, content)
    values (p_event_id, p_question_client_id, 'guide', left(btrim(p_question), 2000))
    on conflict (event_id, client_id) do nothing;
  end if;
  if nullif(btrim(coalesce(p_answer, '')), '') is not null and p_answer_client_id is not null then
    insert into public.planning_messages (event_id, client_id, role, content)
    values (p_event_id, p_answer_client_id, 'user', left(btrim(p_answer), 2000))
    on conflict (event_id, client_id) do nothing;
  end if;

  ev := public._planning_apply_patch(p_event_id, coalesce(p_patch, '{}'::jsonb), 'guided');
  return query select ev.version, ev.updated_at;
end;
$$;

-- Status: draft | planning | ready | completed | archived, plus 'restore'
-- (un-archive back to the status it had before).
create or replace function public.planning_set_status(
  p_event_id uuid,
  p_status   text
)
returns table (version integer, status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.planning_events;
begin
  ev := public._planning_owned_event(p_event_id);
  if p_status not in ('draft', 'planning', 'ready', 'completed', 'archived', 'restore') then
    raise exception 'invalid status' using errcode = '22023';
  end if;

  update public.planning_events e set
    status = case
               when p_status = 'restore' then coalesce(e.status_before_archive, 'planning')
               else p_status
             end,
    status_before_archive = case
               when p_status = 'archived' and e.status <> 'archived' then e.status
               when p_status = 'archived' then e.status_before_archive
               else null
             end,
    version    = e.version + 1,
    updated_at = now()
  where e.id = p_event_id
    and not (p_status = 'restore' and e.status <> 'archived')
  returning * into ev;

  if not found then
    raise exception 'event is not archived' using errcode = '22023';
  end if;
  return query select ev.version, ev.status;
end;
$$;

-- Permanent delete. p_confirm must be the literal 'delete', which only the
-- confirmation dialog sends. Messages and tasks cascade; AI turn rows (no
-- content) keep the user's rate-limit history with event_id nulled.
create or replace function public.planning_delete_event(
  p_event_id uuid,
  p_confirm  text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._planning_owned_event(p_event_id);
  if p_confirm is distinct from 'delete' then
    raise exception 'confirmation required' using errcode = '22023';
  end if;
  delete from public.planning_events where id = p_event_id;
  return true;
end;
$$;

-- Create or update one task. A new task needs p_client_id (idempotent).
create or replace function public.planning_upsert_task(
  p_event_id  uuid,
  p_task_id   uuid,
  p_client_id uuid,
  p_title     text,
  p_stage     text,
  p_status    text,
  p_due_date  date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  t_id     uuid;
  n_tasks  integer;
begin
  perform public._planning_owned_event(p_event_id);
  if p_status not in ('suggested', 'todo', 'done') or not public._planning_is_stage(p_stage) then
    raise exception 'invalid task' using errcode = '22023';
  end if;

  if p_task_id is not null then
    update public.planning_tasks t set
      title        = btrim(p_title),
      stage        = p_stage,
      status       = p_status,
      due_date     = p_due_date,
      completed_at = case when p_status = 'done' then coalesce(t.completed_at, now()) else null end,
      updated_at   = now()
    where t.id = p_task_id and t.event_id = p_event_id
    returning t.id into t_id;
    if t_id is null then
      raise exception 'not permitted' using errcode = '42501';
    end if;
  else
    if p_client_id is null then
      raise exception 'client id required' using errcode = '22023';
    end if;
    select id into t_id from public.planning_tasks
     where event_id = p_event_id and client_id = p_client_id;
    if t_id is null then
      select count(*) into n_tasks from public.planning_tasks where event_id = p_event_id;
      if n_tasks >= 200 then
        raise exception 'task limit reached' using errcode = 'P0001', hint = 'task_limit';
      end if;
      insert into public.planning_tasks (event_id, client_id, title, stage, status, source, due_date, position,
                                         completed_at)
      values (p_event_id, p_client_id, btrim(p_title), p_stage, p_status, 'user', p_due_date, n_tasks,
              case when p_status = 'done' then now() end)
      returning id into t_id;
    end if;
  end if;

  update public.planning_events e
     set last_activity_at = now(), updated_at = now(),
         status = case when e.status = 'draft' then 'planning' else e.status end
   where e.id = p_event_id;
  return t_id;
end;
$$;

create or replace function public.planning_delete_task(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev_id uuid;
begin
  select event_id into ev_id from public.planning_tasks where id = p_task_id;
  if ev_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform public._planning_owned_event(ev_id);
  delete from public.planning_tasks where id = p_task_id;
  return true;
end;
$$;

-- AI-processing consent (per user). p_granted = false withdraws it.
create or replace function public.planning_set_ai_consent(
  p_version text,
  p_granted boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_granted and nullif(btrim(coalesce(p_version, '')), '') is null then
    raise exception 'version required' using errcode = '22023';
  end if;

  insert into public.planning_user_settings (user_id, ai_consent_version, ai_consent_at, updated_at)
  values (me,
          case when p_granted then btrim(p_version) end,
          case when p_granted then now() end,
          now())
  on conflict (user_id) do update set
    ai_consent_version = excluded.ai_consent_version,
    ai_consent_at      = excluded.ai_consent_at,
    updated_at         = now();
  return coalesce(p_granted, false);
end;
$$;

-- Claim an AI turn. This is the single gate in front of every model call:
-- ownership + approval, consent, one in-flight turn per event, a shared
-- per-user rate limit (per minute and per day, capped server-side no matter
-- what the caller asks for), and duplicate prevention keyed on the client's
-- message id. The user's message is stored here, exactly once.
--
-- status: 'ok' | 'duplicate' (already answered: assistant_content returned,
--         no model call needed) | 'busy' | 'consent_required' |
--         'rate_limited_minute' | 'rate_limited_day'
create or replace function public.planning_claim_ai_turn(
  p_event_id    uuid,
  p_client_id   uuid,
  p_content     text,
  p_per_minute  integer default 6,
  p_per_day     integer default 100
)
returns table (status text, turn_id uuid, user_message_id uuid, assistant_content text, memory_saved boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me          uuid := (select auth.uid());
  msg_id      uuid;
  last_turn   public.planning_ai_turns;
  new_turn    uuid;
  n_minute    integer;
  n_day       integer;
  lim_minute  integer := least(greatest(coalesce(p_per_minute, 6), 1), 20);
  lim_day     integer := least(greatest(coalesce(p_per_day, 100), 1), 500);
  reply       text;
begin
  -- Quota is per user, so claims on two different events must also serialize.
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 35001));
  if (public._planning_owned_event(p_event_id)).status = 'archived' then
    return query select 'archived'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;
  if p_client_id is null then
    raise exception 'client id required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.planning_user_settings s
                 where s.user_id = me and s.ai_consent_at is not null) then
    return query select 'consent_required'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;

  select m.id into msg_id from public.planning_messages m
   where m.event_id = p_event_id and m.client_id = p_client_id and m.role = 'user';

  if msg_id is not null then
    select * into last_turn from public.planning_ai_turns t
     where t.user_message_id = msg_id
     order by t.created_at desc limit 1;
    if found and last_turn.status = 'completed' then
      select m.content into reply from public.planning_messages m where m.id = last_turn.assistant_message_id;
      return query select 'duplicate'::text, last_turn.id, msg_id, reply, last_turn.applied_at is not null;
      return;
    end if;
  end if;

  -- One in-flight reply per event; a pending turn older than 3 minutes is
  -- treated as abandoned (the serverless function that owned it is gone).
  update public.planning_ai_turns t
     set status = 'failed', error_code = 'abandoned', finished_at = now()
   where t.event_id = p_event_id and t.status = 'pending' and t.created_at < now() - interval '3 minutes';
  if exists (select 1 from public.planning_ai_turns t
             where t.event_id = p_event_id and t.status = 'pending') then
    return query select 'busy'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;

  select count(*) filter (where t.created_at > now() - interval '1 minute'),
         count(*)
    into n_minute, n_day
    from public.planning_ai_turns t
   where t.user_id = me and t.created_at > now() - interval '1 day';
  if n_minute >= lim_minute then
    return query select 'rate_limited_minute'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;
  if n_day >= lim_day then
    return query select 'rate_limited_day'::text, null::uuid, msg_id, null::text, false;
    return;
  end if;

  if msg_id is null then
    if nullif(btrim(coalesce(p_content, '')), '') is null then
      raise exception 'message required' using errcode = '22023';
    end if;
    insert into public.planning_messages (event_id, client_id, role, content)
    values (p_event_id, p_client_id, 'user', left(btrim(p_content), 2000))
    returning id into msg_id;
  end if;

  insert into public.planning_ai_turns (user_id, event_id, user_message_id)
  values (me, p_event_id, msg_id)
  returning id into new_turn;

  update public.planning_events e
     set last_activity_at = now(),
         status = case when e.status = 'draft' then 'planning' else e.status end
   where e.id = p_event_id;

  -- Retain linked turns for duplicate detection and interrupted-reply retries.
  -- Once their event is gone they are needed only for quota accounting.
  delete from public.planning_ai_turns t
   where t.user_id = me and t.event_id is null and t.created_at < now() - interval '3 days';

  return query select 'ok'::text, new_turn, msg_id, null::text, false;
end;
$$;

-- Close a turn. On 'completed' (or an interrupted stream with partial text)
-- the assistant's reply is stored, idempotently on p_assistant_client_id.
create or replace function public.planning_finish_ai_turn(
  p_turn_id              uuid,
  p_status               text,
  p_assistant_client_id  uuid,
  p_assistant_content    text,
  p_interrupted          boolean,
  p_error_code           text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me    uuid := (select auth.uid());
  turn  public.planning_ai_turns;
  a_id  uuid;
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid status' using errcode = '22023';
  end if;

  select * into turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me;
  if not found or turn.event_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform public._planning_owned_event(turn.event_id);
  select * into strict turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me for update;
  if turn.status <> 'pending' then
    return turn.assistant_message_id;
  end if;

  if nullif(btrim(coalesce(p_assistant_content, '')), '') is not null then
    if p_assistant_client_id is null then
      raise exception 'client id required' using errcode = '22023';
    end if;
    insert into public.planning_messages (event_id, client_id, role, content, status)
    values (turn.event_id, p_assistant_client_id, 'assistant', left(p_assistant_content, 12000),
            case when coalesce(p_interrupted, false) then 'interrupted' else 'complete' end)
    -- A retry reuses the assistant client id, so a regenerated reply replaces
    -- the interrupted attempt instead of leaving both in the history. Only an
    -- assistant row can be replaced this way.
    on conflict (event_id, client_id) do update
      set content = excluded.content, status = excluded.status, created_at = now()
      where public.planning_messages.role = 'assistant'
        and public.planning_messages.status = 'interrupted'
        and exists (
          select 1 from public.planning_ai_turns previous
          where previous.assistant_message_id = public.planning_messages.id
            and previous.user_message_id = turn.user_message_id
        )
    returning id into a_id;
    if a_id is null then
      update public.planning_ai_turns set status = 'failed', error_code = 'reply_id_conflict', finished_at = now()
      where id = p_turn_id;
      return null;
    end if;
  end if;

  update public.planning_ai_turns t set
    status               = p_status,
    error_code           = case when p_status = 'completed' then null
                                else left(lower(regexp_replace(coalesce(p_error_code, 'unknown'), '[^a-z_]', '', 'g')), 40) end,
    assistant_message_id = a_id,
    finished_at          = now()
  where t.id = p_turn_id;

  update public.planning_events e set last_activity_at = now() where e.id = turn.event_id;
  return a_id;
end;
$$;

-- Apply the assistant's validated memory update for a completed turn, once.
-- Database-enforced guarantees, whatever the application sends:
--   * a fact the partner typed in a form ('manual') is never overwritten —
--     those keys are dropped from the patch here;
--   * every decision the partner has CONFIRMED survives, unchanged;
--   * suggested tasks are added as status 'suggested', source 'assistant';
--   * a stale p_expected_version raises 40001 (the server re-reads, re-merges
--     and retries).
create or replace function public.planning_apply_ai_update(
  p_turn_id          uuid,
  p_expected_version integer,
  p_patch            jsonb,
  p_tasks            jsonb default '[]'::jsonb
)
returns table (version integer, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me       uuid := (select auth.uid());
  turn     public.planning_ai_turns;
  ev       public.planning_events;
  patch    jsonb := coalesce(p_patch, '{}'::jsonb);
  k        text;
  task     jsonb;
  n_tasks  integer;
begin
  if me is null or not public.is_approved() then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  select * into turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me;
  if not found or turn.event_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  ev := public._planning_owned_event(turn.event_id);
  select * into strict turn from public.planning_ai_turns t
   where t.id = p_turn_id and t.user_id = me for update;
  if turn.status <> 'completed' or turn.applied_at is not null
     or turn.finished_at < now() - interval '10 minutes' then
    raise exception 'turn not applicable' using errcode = '22023';
  end if;

  if p_expected_version is not null and ev.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;

  -- Never overwrite a manual fact.
  for k in select key from jsonb_each_text(ev.field_sources) where value = 'manual' loop
    patch := patch - k;
  end loop;
  -- The assistant names a provisional title only.
  if not ev.title_is_provisional then
    patch := patch - 'title';
  end if;

  -- Confirmed decisions must all survive unchanged.
  if patch ? 'decisions' then
    if exists (
      select 1 from jsonb_array_elements(ev.decisions) d
      where d ->> 'status' = 'confirmed'
        and not exists (
          select 1 from jsonb_array_elements(patch -> 'decisions') n
          where n ->> 'id' = d ->> 'id'
            and n ->> 'text' = d ->> 'text'
            and n ->> 'status' = 'confirmed'
        )
    ) then
      raise exception 'confirmed decisions cannot be removed' using errcode = '22023';
    end if;
  end if;

  ev := public._planning_apply_patch(turn.event_id, patch, 'conversation');

  if p_tasks is not null and jsonb_typeof(p_tasks) = 'array' then
    select count(*) into n_tasks from public.planning_tasks where event_id = turn.event_id;
    for task in select * from jsonb_array_elements(p_tasks) limit 5 loop
      exit when n_tasks >= 200;
      if jsonb_typeof(task -> 'title') = 'string'
         and char_length(btrim(task ->> 'title')) between 1 and 300
         and public._planning_is_stage(task ->> 'stage')
         and not exists (select 1 from public.planning_tasks t
                         where t.event_id = turn.event_id
                           and lower(btrim(t.title)) = lower(btrim(task ->> 'title'))) then
        insert into public.planning_tasks (event_id, title, stage, status, source, position)
        values (turn.event_id, btrim(task ->> 'title'), task ->> 'stage', 'suggested', 'assistant', n_tasks);
        n_tasks := n_tasks + 1;
      end if;
    end loop;
  end if;

  update public.planning_ai_turns t set applied_at = now() where t.id = p_turn_id;
  return query select ev.version, ev.updated_at;
end;
$$;

-- Lock down every client RPC: no PUBLIC, no anon; authenticated only.
revoke execute on function public.planning_create_event(uuid, text, text, text)                         from public, anon;
revoke execute on function public.planning_update_event(uuid, integer, jsonb)                           from public, anon;
revoke execute on function public.planning_save_guided_answer(uuid, integer, jsonb, uuid, text, uuid, text) from public, anon;
revoke execute on function public.planning_set_status(uuid, text)                                       from public, anon;
revoke execute on function public.planning_delete_event(uuid, text)                                     from public, anon;
revoke execute on function public.planning_upsert_task(uuid, uuid, uuid, text, text, text, date)        from public, anon;
revoke execute on function public.planning_delete_task(uuid)                                            from public, anon;
revoke execute on function public.planning_set_ai_consent(text, boolean)                                from public, anon;
revoke execute on function public.planning_claim_ai_turn(uuid, uuid, text, integer, integer)            from public, anon;
revoke execute on function public.planning_finish_ai_turn(uuid, text, uuid, text, boolean, text)        from public, anon;
revoke execute on function public.planning_apply_ai_update(uuid, integer, jsonb, jsonb)                 from public, anon;

grant execute on function public.planning_create_event(uuid, text, text, text)                         to authenticated;
grant execute on function public.planning_update_event(uuid, integer, jsonb)                           to authenticated;
grant execute on function public.planning_save_guided_answer(uuid, integer, jsonb, uuid, text, uuid, text) to authenticated;
grant execute on function public.planning_set_status(uuid, text)                                       to authenticated;
grant execute on function public.planning_delete_event(uuid, text)                                     to authenticated;
grant execute on function public.planning_upsert_task(uuid, uuid, uuid, text, text, text, date)        to authenticated;
grant execute on function public.planning_delete_task(uuid)                                            to authenticated;
grant execute on function public.planning_set_ai_consent(text, boolean)                                to authenticated;
grant execute on function public.planning_claim_ai_turn(uuid, uuid, text, integer, integer)            to authenticated;
grant execute on function public.planning_finish_ai_turn(uuid, text, uuid, text, boolean, text)        to authenticated;
grant execute on function public.planning_apply_ai_update(uuid, integer, jsonb, jsonb)                 to authenticated;

commit;
