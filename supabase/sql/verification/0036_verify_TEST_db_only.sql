-- 0036_verify_TEST_db_only.sql — AI trust boundary proof. TEST ONLY.
-- Single result set (the Supabase SQL Editor shows only the last statement).
-- Replace APPROVED_A_UUID, APPROVED_B_UUID, PENDING_UUID (local, uncommitted
-- copy). It temporarily changes the policy row and restores it, and deletes
-- every fixture it creates. One statement: an error rolls everything back.

create or replace function pg_temp.t36_as(p_role text, p_user text)
returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims',
    case when p_user is null then json_build_object('role', p_role)::text
         else json_build_object('role', p_role, 'sub', p_user)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user, ''), true);
  perform set_config('role', p_role, true);
end;
$$;

create or replace function pg_temp.t36_reset()
returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

create or replace function pg_temp.t36()
returns table(scenario text, expected text, observed text, pass boolean)
language plpgsql as $fn$
declare
  a    constant text := 'APPROVED_A_UUID';
  b    constant text := 'APPROVED_B_UUID';
  pend constant text := 'PENDING_UUID';
  t0   timestamptz := now();
  pol0 public.planning_ai_policy;
  ev uuid; t1 uuid; t2 uuid; st text; obs text; ok boolean; n int; v int; fn text;
begin
  select * into strict pol0 from public.planning_ai_policy where id;

  -- 1. Catalog: old client RPCs gone; server RPCs for service_role only.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname in ('planning_claim_ai_turn', 'planning_finish_ai_turn', 'planning_apply_ai_update');
  scenario := 'catalog'; expected := 'client AI-turn RPCs removed'; observed := n || ' remaining'; pass := (n = 0); return next;

  foreach fn in array array['public.planning_server_claim_ai_turn(uuid,uuid,uuid,text)',
                            'public.planning_server_finish_ai_turn(uuid,uuid,text,uuid,text,boolean,text)',
                            'public.planning_server_apply_ai_update(uuid,uuid,integer,jsonb,jsonb)'] loop
    ok := has_function_privilege('service_role', fn::regprocedure, 'EXECUTE')
          and not has_function_privilege('authenticated', fn::regprocedure, 'EXECUTE')
          and not has_function_privilege('anon', fn::regprocedure, 'EXECUTE');
    scenario := 'catalog'; expected := 'service_role only'; observed := split_part(fn, '(', 1); pass := ok; return next;
  end loop;

  -- 2. Direct authenticated calls are refused (the original blocker).
  insert into public.planning_events (owner_id, title) values (a::uuid, '__t36_seed__ A') returning id into ev;
  perform pg_temp.t36_as('authenticated', a);
  begin perform * from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'hi'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'authenticated A'; expected := 'server claim DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('authenticated', a);
  begin perform public.planning_server_finish_ai_turn(a::uuid, gen_random_uuid(), 'completed', gen_random_uuid(), 'forged', false, null);
        obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'authenticated A'; expected := 'server finish DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('authenticated', a);
  begin perform * from public.planning_server_apply_ai_update(a::uuid, gen_random_uuid(), null, '{}', '[]');
        obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'authenticated A'; expected := 'server apply DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('anon', null);
  begin perform * from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'hi'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'anon'; expected := 'server claim DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('authenticated', a);
  begin select count(*) into n from public.planning_ai_policy; obs := 'rows=' || n; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'authenticated A'; expected := 'policy table unreadable'; observed := obs; pass := ok; return next;

  -- 3. Consent is server-owned.
  perform pg_temp.t36_as('authenticated', a);
  begin perform public.planning_set_ai_consent('any-version-string', true); obs := 'ACCEPTED'; ok := false;
  exception when invalid_parameter_value then obs := '22023 stale version'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'authenticated A'; expected := 'caller-chosen consent version refused'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('service_role', null);
  select s.status into st from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'hi') s;
  perform pg_temp.t36_reset();
  scenario := 'server for A'; expected := 'consent_required without consent'; observed := st; pass := (st = 'consent_required'); return next;

  perform pg_temp.t36_as('authenticated', a);
  perform public.planning_set_ai_consent(pol0.consent_version, true);
  perform pg_temp.t36_reset();

  -- 4. Server path works for the owner; refuses other users and pending.
  perform pg_temp.t36_as('service_role', null);
  select s.status, s.turn_id into st, t1 from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'hello') s;
  perform pg_temp.t36_reset();
  scenario := 'server for A'; expected := 'claim ok with current consent'; observed := st; pass := (st = 'ok' and t1 is not null); return next;

  perform pg_temp.t36_as('service_role', null);
  begin perform * from public.planning_server_claim_ai_turn(b::uuid, ev, gen_random_uuid(), 'hijack'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'server for B'; expected := 'claim on A''s event DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('service_role', null);
  begin perform * from public.planning_server_claim_ai_turn(pend::uuid, ev, gen_random_uuid(), 'x'); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'server for pending'; expected := 'DENIED 42501'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('service_role', null);
  begin perform public.planning_server_finish_ai_turn(b::uuid, t1, 'completed', gen_random_uuid(), 'x', false, null); obs := 'NOT-DENIED'; ok := false;
  exception when insufficient_privilege then obs := 'DENIED 42501'; ok := true; when others then obs := sqlstate; ok := false; end;
  perform pg_temp.t36_reset();
  scenario := 'server for B'; expected := 'finish A''s turn DENIED'; observed := obs; pass := ok; return next;

  perform pg_temp.t36_as('service_role', null);
  perform public.planning_server_finish_ai_turn(a::uuid, t1, 'completed', gen_random_uuid(), 'Reply', false, null);
  select e.version into v from public.planning_events e where e.id = ev;
  select u.version into v from public.planning_server_apply_ai_update(a::uuid, t1, v, '{"audience":"Families"}', '[]') u;
  perform pg_temp.t36_reset();
  select count(*) into n from public.planning_events where id = ev and audience = 'Families';
  scenario := 'server for A'; expected := 'finish + apply work'; observed := 'applied=' || (n = 1)::text; pass := (n = 1); return next;

  -- 5. Quota comes from the policy, not the caller.
  update public.planning_ai_policy set per_minute = 1 where id;
  perform pg_temp.t36_as('service_role', null);
  select s.status into st from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'again') s;
  perform pg_temp.t36_reset();
  scenario := 'policy'; expected := 'rate_limited_minute at policy limit 1'; observed := st; pass := (st = 'rate_limited_minute'); return next;

  update public.planning_ai_policy set per_minute = pol0.per_minute, project_daily_cap = 0 where id;
  perform pg_temp.t36_as('service_role', null);
  select s.status into st from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'cap') s;
  perform pg_temp.t36_reset();
  scenario := 'policy'; expected := 'project_cap when the project cap is reached'; observed := st; pass := (st = 'project_cap'); return next;

  update public.planning_ai_policy
     set project_daily_cap = pol0.project_daily_cap, consent_version = '__t36_newer__' where id;
  perform pg_temp.t36_as('service_role', null);
  select s.status into st from public.planning_server_claim_ai_turn(a::uuid, ev, gen_random_uuid(), 'v') s;
  perform pg_temp.t36_reset();
  scenario := 'policy'; expected := 'consent_required after the policy version changes'; observed := st; pass := (st = 'consent_required'); return next;

  -- Cleanup: restore the policy exactly, remove fixtures.
  update public.planning_ai_policy
     set consent_version = pol0.consent_version, per_minute = pol0.per_minute,
         per_day = pol0.per_day, project_daily_cap = pol0.project_daily_cap where id;
  delete from public.planning_events where title like '\_\_t36\_seed\_\_%';
  delete from public.planning_ai_turns where user_id in (a::uuid, b::uuid, pend::uuid) and created_at >= t0;
  delete from public.planning_user_settings where user_id = a::uuid and ai_consent_version = pol0.consent_version
     and ai_consent_at >= t0;

  select count(*) into n from public.planning_ai_policy
   where id and consent_version = pol0.consent_version and per_minute = pol0.per_minute
     and per_day = pol0.per_day and project_daily_cap = pol0.project_daily_cap;
  scenario := 'cleanup'; expected := 'policy restored'; observed := 'restored=' || (n = 1)::text; pass := (n = 1); return next;
  select count(*) into n from public.planning_events where title like '\_\_t36\_seed\_\_%';
  scenario := 'cleanup'; expected := '0 leftover seed events'; observed := 'leftover=' || n; pass := (n = 0); return next;
end;
$fn$;

select row_number() over () as n, * from pg_temp.t36();
