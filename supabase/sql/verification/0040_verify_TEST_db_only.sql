-- 0040_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 3
--
-- TEST ONLY. Role-simulation probes for 0040, in the PP8 style: ONE DO block
-- that ends with RAISE EXCEPTION, so every write it makes is rolled back and
-- nothing persists (the admin roster it rearranges included). The result is
-- the exception message. Run it in the SQL Editor of the NON-PRODUCTION
-- project, after 0040 is applied, AND run 0039_verify_TEST_db_only.sql again:
-- 0040 must leave every 0039 check passing.
--
-- WHO PLAYS WHOM, chosen by state as in 0039's probe: A = an APPROVED admin,
-- B = an APPROVED member who is not an admin, C = a PENDING account that is
-- not an admin. The last section rearranges the roster (A and C, then B
-- added) to reach the last-admin cases. "The key" is the service_role.
--
-- Storage objects are simulated as rows in storage.objects, inserted by the
-- SQL owner; storage.allow_delete_query is set for the block so delete RLS
-- can be probed past Storage's own guard.
--
-- Checks labelled "(regression)" also pass under 0039 (0039's update
-- check already required an open reservation; is_admin() already required
-- approval and 0024 refused self-removal): they guard against a regression,
-- they do not prove 0040. What 0040 changes in admin_remove_admin is the
-- caller re-check after the lock, which one session cannot race; it is
-- covered by inspection. Its approved-count guard cannot be reached by a
-- caller who passed that re-check (another approved admin then exists): it
-- is defence in depth.
--
-- With 0043 applied, every admin delete runs under Storage's delete
-- operation, as Storage's remove() does (0043 reads it; before, nothing does).
--
-- Expected message: "PROBE 0040 bad=0 (aborted, nothing written): | ... ok"
-- with every check marked ok. Any BAD(...) shows what came back instead.

do $probe$
declare
  v_admin uuid; v_member uuid; v_pending uuid;
  app_a uuid; app_b uuid; app_c uuid;
  v_e uuid;
  v_fields jsonb := '{"title":"Probe 0040 film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}';
  u_r uuid; u_o uuid; p_r text; p_o text; p_l text; p_orphan text;
  o_r uuid; o_l uuid;
  v_checks text[]; chk text[];
  got text; st text; msg text; r text := ''; bad int := 0;
begin
  -- ---------------------------------------------------------------- setup --
  select a.user_id into v_admin from public.admins a join public.profiles p on p.id = a.user_id
   where p.is_approved order by (p.full_name = 'ROBOT TEST HQ Admin') desc, a.created_at limit 1;
  select p.id into v_member from public.profiles p
   where p.is_approved and not exists (select 1 from public.admins a where a.user_id = p.id)
   order by (p.full_name = 'ROBOT TEST Approved Partner') desc, p.id limit 1;
  select p.id into v_pending from public.profiles p
   where not p.is_approved and not exists (select 1 from public.admins a where a.user_id = p.id)
   order by (p.full_name = 'ROBOT TEST Pending Partner') desc, p.id limit 1;
  if v_admin is null or v_member is null or v_pending is null then
    raise exception 'PROBE 0040 setup: TEST needs an approved admin, an approved member and a pending account';
  end if;

  -- One application each (made here when an account has none; rolled back).
  select a.id into app_a from public.applications a where a.user_id = v_admin order by a.created_at desc limit 1;
  if app_a is null then
    insert into public.applications (user_id, name, email, city, why, status)
    values (v_admin, 'Probe', 'probe-a@example.invalid', 'Probe', 'Probe', 'approved') returning id into app_a;
  end if;
  select a.id into app_b from public.applications a where a.user_id = v_member order by a.created_at desc limit 1;
  if app_b is null then
    insert into public.applications (user_id, name, email, city, why, status)
    values (v_member, 'Probe', 'probe-b@example.invalid', 'Probe', 'Probe', 'approved') returning id into app_b;
  end if;
  select a.id into app_c from public.applications a where a.user_id = v_pending order by a.created_at desc limit 1;
  if app_c is null then
    insert into public.applications (user_id, name, email, city, why)
    values (v_pending, 'Probe', 'probe-c@example.invalid', 'Probe', 'Probe') returning id into app_c;
  end if;
  perform set_config('storage.allow_delete_query', 'true', true);

  -- A film and two reservations, made by A.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_e from public.admin_save_program_library_entry(null, 'films', v_fields, 'draft', null, null) s;
  select b.upload_id, b.storage_path into u_r, p_r from public.admin_begin_program_library_upload(v_e, 'cover', 'r.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_o, p_o from public.admin_begin_program_library_upload(v_e, 'cover', 'o.png', 'png', 70) b;

  -- The bytes "arrive" at both reserved paths; an orphan with no row; and a
  -- LEGACY object whose file row is written straight into the table, as a
  -- 0037-era registration would have been (never checked by the server).
  set local role postgres;
  p_l      := 'entries/' || v_e || '/promo/' || gen_random_uuid() || '.pdf';
  p_orphan := 'entries/' || v_e || '/promo/' || gen_random_uuid() || '.pdf';
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_r, '{"size":70}', 'probe-vr') returning id into o_r;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_o, '{"size":70}', 'probe-vo');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_orphan, '{"size":5}', 'probe-vx');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_l, '{"size":100}', 'probe-vl') returning id into o_l;
  insert into public.program_library_files
    (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version, attested_at)
  values (v_e, 'promo', p_l, 'legacy.pdf', 'pdf', 'application/pdf', 100, o_l, 'probe-vl', now());

  -- The key seals and accepts R; A registers it and publishes, in one save.
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.program_library_seal_upload(u_r, v_admin);
  perform public.program_library_accept_upload(u_r, v_admin);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform * from public.admin_save_program_library_entry(v_e, null, v_fields, 'published', null, array[u_r]);

  -- --------------------------------------------------------------- checks --
  v_checks := array[
    -- 1. Finding 3: only a save of a checked upload stamps a file row.
    array['postgres', '', 'registered cover is stamped',
      format('select (attested_at is not null)::text from public.program_library_files where entry_id = %L and role = ''cover''', v_e), 'ok:true'],
    array['postgres', '', 'legacy row is quarantined (its own stamp ignored)',
      format('select (attested_at is null)::text from public.program_library_files where entry_id = %L and role = ''promo''', v_e), 'ok:true'],
    array['authenticated', v_member::text, 'member: stamped cover allowed',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_e), 'ok:true'],
    array['authenticated', v_member::text, 'member: quarantined promo refused',
      format('select public.program_library_file_allowed(%L, ''promo'')::text', v_e), 'ok:false'],
    array['authenticated', v_admin::text, 'admin: quarantined promo refused',
      format('select public.program_library_file_allowed(%L, ''promo'')::text', v_e), 'ok:false'],
    array['service_role', '', 'key: member gets the stamped cover',
      format('select (count(*) = 1 and bool_and(storage_path = %L and object_version = ''probe-vr''))::text from public.program_library_file_for_user(%L, %L, ''cover'')', p_r, v_member, v_e), 'ok:true'],
    array['service_role', '', 'key: nobody gets the quarantined promo',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''promo'')', v_admin, v_e), 'ok:0'],
    array['postgres', '', 'a rename keeps the stamp',
      format('with x as (update public.program_library_files set file_name = ''renamed.png'' where entry_id = %L and role = ''cover'' returning attested_at) select (attested_at is not null)::text from x', v_e), 'ok:true'],
    array['postgres', '', 'a quarantined row cannot stamp itself',
      format('with x as (update public.program_library_files set attested_at = now(), file_name = ''x.pdf'' where entry_id = %L and role = ''promo'' returning attested_at) select (attested_at is null)::text from x', v_e), 'ok:true'],
    array['postgres', '', 'repointing to an unchecked object drops the stamp',
      format('with x as (update public.program_library_files set object_version = ''probe-forged'' where entry_id = %L and role = ''cover'' returning attested_at) select (attested_at is null)::text from x', v_e), 'ok:true'],
    array['postgres', '', 'restore the cover row''s object (re-stamps only from an accepted upload)',
      format('with x as (update public.program_library_files set object_version = ''probe-vr'' where entry_id = %L and role = ''cover'' returning attested_at) select (attested_at is null)::text from x', v_e), 'ok:true'],
    array['service_role', '', 'key: unstamped cover now refused',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_e), 'ok:0'],

    -- 2. Finding 1: an admin session cannot touch a registered or reserved object.
    array['authenticated', v_admin::text, 'admin deletes the registered cover object',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:0'],
    array['authenticated', v_admin::text, 'admin deletes the legacy object',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_l), 'ok:0'],
    array['authenticated', v_admin::text, 'admin deletes a reserved object',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_o), 'ok:0'],
    array['authenticated', v_admin::text, 'admin updates the registered cover object',
      format('with x as (update storage.objects set metadata = metadata where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:0'],
    array['authenticated', v_admin::text, 'admin moves a reserved object onto the registered path (regression)',
      format('with x as (update storage.objects set name = %L where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r, p_o), '42501'],
    array['authenticated', v_admin::text, 'admin moves a reserved object elsewhere (regression)',
      format('with x as (update storage.objects set name = %L where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', 'entries/' || v_e || '/cover/' || gen_random_uuid() || '.png', p_o), '42501'],
    array['authenticated', v_admin::text, 'admin updates a reserved object in place (the upload itself)',
      format('with x as (update storage.objects set metadata = metadata where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_o), 'ok:1'],
    array['authenticated', v_member::text, 'member deletes the orphan',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_orphan), 'ok:0'],
    array['authenticated', v_member::text, 'member: releasable says no',
      format('select public.program_library_object_releasable(%L)::text', p_orphan), 'ok:false'],
    array['authenticated', v_admin::text, 'admin deletes the orphan (no row names it)',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_orphan), 'ok:1'],
    array['authenticated', v_admin::text, 'cancel releases the reservation',
      format('select (public.admin_cancel_program_library_upload(%L) = %L)::text', u_o, p_o), 'ok:true'],
    array['authenticated', v_admin::text, 'then the cancelled object can be deleted',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_o), 'ok:1'],
    array['postgres', '', 'the registered cover object is still there',
      format('select count(*)::text from storage.objects where id = %L', o_r), 'ok:1'],
    array['authenticated', v_admin::text, 'save removing the cover returns its path',
      format('select array_to_string(s.removed_paths, '','') from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', array[''cover''], null) s', v_e, v_fields), 'ok:' || p_r],
    array['authenticated', v_admin::text, 'then the old cover object can be deleted',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:1'],

    -- 3. Finding 2: the roster is rearranged to A (approved) and C (pending).
    array['postgres', '', 'roster: A and C only',
      format('with d as (delete from public.admins where user_id <> %L returning 1), i as (insert into public.admins (user_id) values (%L) returning 1) select (select count(*) from d) >= 0 and (select count(*) from i) = 1', v_admin, v_pending), 'ok:true'],
    array['authenticated', v_admin::text, 'A declines own application (last approved admin)',
      format('select public.admin_set_application_status(%L, ''declined'')::text', app_a), '22023 cannot decline the last admin'],
    array['authenticated', v_admin::text, 'A removes A (regression)',
      format('select public.admin_remove_admin(%L)::text', v_admin), '22023 cannot remove yourself'],
    array['authenticated', v_pending::text, 'C (unapproved, on the roster) removes A (regression)',
      format('select public.admin_remove_admin(%L)::text', v_admin), '42501'],
    array['authenticated', v_admin::text, 'A declines C (unapproved roster account): allowed',
      format('select public.admin_set_application_status(%L, ''declined'')::text', app_c), 'ok:false'],
    array['postgres', '', 'roster: B added',
      format('with i as (insert into public.admins (user_id) values (%L) returning 1) select count(*)::text from i', v_member), 'ok:1'],
    array['authenticated', v_admin::text, 'A approves own application: still works',
      format('select public.admin_set_application_status(%L, ''approved'')::text', app_a), 'ok:true'],
    array['authenticated', v_member::text, 'B declines A (B remains): allowed',
      format('select public.admin_set_application_status(%L, ''declined'')::text', app_a), 'ok:false'],
    array['authenticated', v_admin::text, 'declined A is no longer an admin',
      'select public.is_admin()::text', 'ok:false'],
    array['authenticated', v_admin::text, 'declined A removes B (regression)',
      format('select public.admin_remove_admin(%L)::text', v_member), '42501'],
    array['authenticated', v_member::text, 'B declines own application (now the last)',
      format('select public.admin_set_application_status(%L, ''declined'')::text', app_b), '22023 cannot decline the last admin'],
    array['authenticated', v_member::text, 'B approves A again',
      format('select public.admin_set_application_status(%L, ''approved'')::text', app_a), 'ok:true'],
    array['authenticated', v_admin::text, 'A removes B (A remains): allowed (regression)',
      format('select public.admin_remove_admin(%L)::text', v_member), 'ok:true'],
    array['authenticated', v_member::text, 'removed B removes A (regression)',
      format('select public.admin_remove_admin(%L)::text', v_admin), '42501'],
    array['postgres', '', 'approved accounts on the roster',
      'select count(*)::text from public.admins a join public.profiles p on p.id = a.user_id where p.is_approved', 'ok:1'],

    -- 4. Grants.
    array['postgres', '', 'grant: releasable not for anon',
      'select has_function_privilege(''anon'', ''public.program_library_object_releasable(text)'', ''EXECUTE'')::text', 'ok:false'],
    array['postgres', '', 'grant: stamp trigger function for no client role',
      'select (has_function_privilege(''authenticated'', ''public._program_library_file_attest()'', ''EXECUTE'') or has_function_privilege(''anon'', ''public._program_library_file_attest()'', ''EXECUTE''))::text', 'ok:false'],
    array['postgres', '', 'grant: path read still service-only',
      'select has_function_privilege(''authenticated'', ''public.program_library_file_for_user(uuid,uuid,text)'', ''EXECUTE'')::text || ''/'' || has_function_privilege(''service_role'', ''public.program_library_file_for_user(uuid,uuid,text)'', ''EXECUTE'')::text', 'ok:false/true']
  ];

  foreach chk slice 1 in array v_checks loop
    execute format('set local role %I', chk[1]);
    perform set_config('request.jwt.claims',
      case chk[1]
        when 'authenticated' then json_build_object('sub', chk[2], 'role', 'authenticated')::text
        when 'service_role' then '{"role":"service_role"}'
        else '{}'
      end, true);
    -- Storage authorizes remove() under its delete operation, which 0043 reads
    -- (before 0043 nothing does); every other check runs with none set.
    perform set_config('storage.operation',
      case when chk[4] ~ '^with x as \(delete from storage\.objects' then 'storage.object.delete_many' else '' end, true);
    begin
      execute chk[4] into got;
      got := 'ok:' || coalesce(got, 'null');
    exception when others then
      get stacked diagnostics st = returned_sqlstate, msg = message_text;
      got := st || ' ' || msg;
    end;
    if left(got, length(chk[5])) = chk[5] then
      r := r || ' | ' || chk[3] || case when chk[5] = 'ok:' then ' = ' || substr(got, 4) else ' ok' end;
    else
      bad := bad + 1;
      r := r || ' | ' || chk[3] || ' BAD(' || got || ')';
    end if;
  end loop;

  set local role postgres;
  raise exception 'PROBE 0040 bad=% (aborted, nothing written):%', bad, r;
end
$probe$;
