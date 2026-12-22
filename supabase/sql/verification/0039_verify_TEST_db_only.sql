-- 0039_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-21 · independent review round 2
--
-- TEST ONLY. Role-simulation probes for 0039, in the PP8 style: ONE DO block
-- that ends with RAISE EXCEPTION, so every write it makes is rolled back and
-- nothing persists. The result is the exception message. Run it in the SQL
-- Editor of the NON-PRODUCTION project, after 0039 is applied. It supersedes
-- 0037_verify_TEST_db_only.sql and 0038_verify_TEST_db_only.sql.
--
-- WHO PLAYS WHOM. Chosen by state, never "the first admin" (TEST's roster
-- holds an unapproved account, and `admins limit 1` returned it): an APPROVED
-- admin, an APPROVED member who is not an admin, and a PENDING account that
-- is not an admin. Part-way through, the pending account is put on the admin
-- roster to play the UNAPPROVED ADMIN of finding 1 (rolled back with
-- everything else). "The key" is the service_role, as the server's secret
-- key calls the service-only functions.
--
-- Storage objects are simulated as rows in storage.objects, inserted by the
-- SQL owner: every check 0039 makes reads that table (object id, version,
-- size), so the rows are what is under test. storage.allow_delete_query is
-- set for the block so delete RLS can be probed past Storage's own guard.
--
-- Each check runs under its role, and must produce the expected value
-- ("ok:<value>") or the expected error ("<sqlstate> <message prefix>").
-- Expected message: "PROBE 0039 bad=0 (aborted, nothing written): | ... ok"
-- with every check marked ok. Any BAD(...) shows what came back instead.

do $probe$
declare
  v_admin uuid; v_member uuid; v_pending uuid; v_app uuid;
  v_live uuid; v_other uuid; v_draft uuid;
  v_fields jsonb := '{"title":"Probe 0039 film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}';
  u_a uuid; u_b uuid; u_c uuid; u_o uuid; u_s uuid; u_v uuid; u_m uuid; u_z uuid; u_n uuid; u_d uuid; u_q uuid;
  p_a text; p_b text; p_c text; p_o text; p_s text; p_v text; p_m text; p_z text; p_n text; p_d text; p_q text;
  o_a uuid; o_b uuid; o_c uuid; o_o uuid; o_s uuid; o_v uuid; o_d uuid;
  u_old_open uuid; u_new_open uuid; u_recent_staged uuid; u_old_staged uuid;
  p_old_open text; p_new_open text; p_recent_staged text; p_old_staged text; p_orphan_old text; p_orphan_new text;
  v_state_sql text; v_checks text[]; chk text[];
  got text; st text; msg text; r text := ''; bad int := 0;
  -- 0041 adds a guard that refuses any change to a registered object, so the
  -- tamper checks in §7 expect the guard's refusal once it is there (and the
  -- key then still serves the untouched object B). Before 0041 they expect
  -- the tamper to land and the key to refuse it.
  v_guard boolean := to_regprocedure('public._program_library_object_guard()') is not null;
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
    raise exception 'PROBE 0039 setup: TEST needs an approved admin, an approved member and a pending account';
  end if;
  select a.id into v_app from public.applications a where a.user_id = v_pending limit 1;
  v_app := coalesce(v_app, gen_random_uuid());
  perform set_config('storage.allow_delete_query', 'true', true);

  -- Three entries and eleven reservations, made by the approved admin.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_live from public.admin_save_program_library_entry(null, 'films', v_fields, 'draft', null, null) s;
  select s.id into v_other from public.admin_save_program_library_entry(null, 'films',
    v_fields || '{"title":"Probe 0039 other"}'::jsonb, 'draft', null, null) s;
  select s.id into v_draft from public.admin_save_program_library_entry(null, 'artists',
    '{"title":"Probe 0039 artist"}'::jsonb, 'draft', null, null) s;
  select b.upload_id, b.storage_path into u_a, p_a from public.admin_begin_program_library_upload(v_live, 'cover', 'a.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_b, p_b from public.admin_begin_program_library_upload(v_live, 'cover', 'b.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_c, p_c from public.admin_begin_program_library_upload(v_live, 'cover', 'c.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_o, p_o from public.admin_begin_program_library_upload(v_other, 'cover', 'o.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_s, p_s from public.admin_begin_program_library_upload(v_live, 'promo', 's.pdf', 'pdf', 100) b;
  select b.upload_id, b.storage_path into u_v, p_v from public.admin_begin_program_library_upload(v_live, 'promo', 'v.pdf', 'pdf', 100) b;
  select b.upload_id, b.storage_path into u_m, p_m from public.admin_begin_program_library_upload(v_live, 'cover', 'm.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_z, p_z from public.admin_begin_program_library_upload(v_live, 'cover', 'z.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_n, p_n from public.admin_begin_program_library_upload(v_live, 'cover', 'n.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_d, p_d from public.admin_begin_program_library_upload(v_draft, 'cover', 'd.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_q, p_q from public.admin_begin_program_library_upload(v_live, 'cover', 'q.png', 'png', 70) b;

  -- The bytes "arrive": object rows at the reserved paths (none for M; Z has
  -- the wrong size; N has no version).
  set local role postgres;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_a, '{"size":70}', 'probe-va') returning id into o_a;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_b, '{"size":70}', 'probe-vb') returning id into o_b;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_c, '{"size":70}', 'probe-vc') returning id into o_c;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_o, '{"size":70}', 'probe-vo') returning id into o_o;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_s, '{"size":100}', 'probe-vs') returning id into o_s;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_v, '{"size":100}', 'probe-vv') returning id into o_v;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_d, '{"size":70}', 'probe-vd') returning id into o_d;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_z, '{"size":71}', 'probe-vz');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_n, '{"size":70}', null);

  -- Housekeeping fixtures, back-dated: two open reservations (a day old, an
  -- hour old), two staged uploads (checked a day ago; checked an hour ago
  -- although reserved 30 hours ago, like a long film), two orphaned objects.
  p_old_open      := 'entries/' || v_other || '/cover/' || gen_random_uuid() || '.png';
  p_new_open      := 'entries/' || v_other || '/cover/' || gen_random_uuid() || '.png';
  p_recent_staged := 'entries/' || v_other || '/cover/' || gen_random_uuid() || '.png';
  p_old_staged    := 'entries/' || v_other || '/cover/' || gen_random_uuid() || '.png';
  p_orphan_old    := 'entries/' || v_other || '/promo/' || gen_random_uuid() || '.pdf';
  p_orphan_new    := 'entries/' || v_other || '/promo/' || gen_random_uuid() || '.pdf';
  insert into public.program_library_uploads (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_at)
  values (v_other, 'cover', p_old_open, 'old.png', 'png', 'image/png', 70, now() - interval '25 hours') returning id into u_old_open;
  insert into public.program_library_uploads (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_at)
  values (v_other, 'cover', p_new_open, 'new.png', 'png', 'image/png', 70, now() - interval '1 hour') returning id into u_new_open;
  insert into public.program_library_uploads (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_at,
                                              sealed_at, object_id, object_version, verified_at)
  values (v_other, 'cover', p_recent_staged, 'r.png', 'png', 'image/png', 70, now() - interval '30 hours',
          now() - interval '2 hours', gen_random_uuid(), 'probe-x', now() - interval '1 hour') returning id into u_recent_staged;
  insert into public.program_library_uploads (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_at,
                                              sealed_at, object_id, object_version, verified_at)
  values (v_other, 'cover', p_old_staged, 's.png', 'png', 'image/png', 70, now() - interval '50 hours',
          now() - interval '26 hours', gen_random_uuid(), 'probe-y', now() - interval '25 hours') returning id into u_old_staged;
  insert into storage.objects (bucket_id, name, metadata, version, created_at)
  values ('program-library', p_orphan_old, '{"size":5}', 'probe-oo', now() - interval '25 hours');
  insert into storage.objects (bucket_id, name, metadata, version)
  values ('program-library', p_orphan_new, '{"size":5}', 'probe-on');

  -- The server's attestation (the key): A B C O V D sealed and accepted;
  -- S sealed only.
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.program_library_seal_upload(u_a, v_admin); perform public.program_library_accept_upload(u_a, v_admin);
  perform public.program_library_seal_upload(u_b, v_admin); perform public.program_library_accept_upload(u_b, v_admin);
  perform public.program_library_seal_upload(u_c, v_admin); perform public.program_library_accept_upload(u_c, v_admin);
  perform public.program_library_seal_upload(u_o, v_admin); perform public.program_library_accept_upload(u_o, v_admin);
  perform public.program_library_seal_upload(u_v, v_admin); perform public.program_library_accept_upload(u_v, v_admin);
  perform public.program_library_seal_upload(u_d, v_admin); perform public.program_library_accept_upload(u_d, v_admin);
  perform public.program_library_seal_upload(u_s, v_admin);

  -- Cover A registered and the film published, in one save.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform * from public.admin_save_program_library_entry(v_live, null, v_fields, 'published', null, array[u_a]);

  v_state_sql := format(
    'select md5(coalesce((select string_agg(e.id || '':'' || e.is_published || '':'' || e.title, '','' order by e.id)'
    || ' from public.program_library_entries e where e.id in (%1$L, %2$L, %3$L)), '''')'
    || ' || ''|'' || coalesce((select string_agg(f.id || '':'' || f.role || '':'' || f.storage_path || '':'' || f.object_version, '','' order by f.id)'
    || ' from public.program_library_files f where f.entry_id in (%1$L, %2$L, %3$L)), '''')'
    || ' || ''|'' || coalesce((select string_agg(u.id || '':'' || coalesce(u.sealed_at::text, ''-'') || '':'' || coalesce(u.verified_at::text, ''-''), '','' order by u.id)'
    || ' from public.program_library_uploads u where u.entry_id in (%1$L, %2$L, %3$L)), ''''))',
    v_live, v_other, v_draft);

  -- --------------------------------------------------------------- checks --
  v_checks := array[
    -- 1. Positive control: the approved admin.
    array['authenticated', v_admin::text, 'admin gate',
      'select public.is_admin()::text || ''/'' || public.program_library_is_admin()::text', 'ok:true/true'],
    array['authenticated', v_admin::text, 'admin list',
      format('select count(*)::text from public.admin_list_program_library() l where l.id in (%L, %L, %L)', v_live, v_other, v_draft), 'ok:3'],
    array['authenticated', v_admin::text, 'admin file_allowed live cover',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:true'],
    array['authenticated', v_admin::text, 'live film published',
      format('select is_published::text from public.admin_get_program_library_entry(%L)', v_live), 'ok:true'],

    -- 2. An approved member: a yes/no for a published file, nothing in Storage.
    array['authenticated', v_member::text, 'member file_allowed live cover',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:true'],
    array['authenticated', v_member::text, 'member file_allowed live film (link source)',
      format('select public.program_library_file_allowed(%L, ''film'')::text', v_live), 'ok:false'],
    array['authenticated', v_member::text, 'member file_allowed draft entry',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_other), 'ok:false'],
    array['authenticated', v_member::text, 'member sees bucket rows',
      'select count(*)::text from storage.objects where bucket_id = ''program-library''', 'ok:0'],
    array['authenticated', v_member::text, 'member insert object',
      format('with x as (insert into storage.objects (bucket_id, name, metadata) values (''program-library'', %L, ''{"size":70}'') returning 1) select count(*)::text from x', p_q), '42501'],
    array['authenticated', v_member::text, 'member update objects',
      'with x as (update storage.objects set metadata = metadata where bucket_id = ''program-library'' returning 1) select count(*)::text from x', 'ok:0'],
    array['authenticated', v_member::text, 'member delete objects',
      'with x as (delete from storage.objects where bucket_id = ''program-library'' returning 1) select count(*)::text from x', 'ok:0'],
    array['authenticated', v_member::text, 'member calls the path read',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_live), '42501'],
    array['authenticated', v_member::text, 'member calls seal',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_q, v_member), '42501'],
    array['authenticated', v_member::text, 'member calls accept',
      format('select ''done'' from public.program_library_accept_upload(%L, %L)', u_q, v_member), '42501'],
    array['authenticated', v_member::text, 'member: 0037 path read is gone',
      format('select count(*)::text from public.get_program_library_file(%L, ''cover'')', v_live), '42883'],
    array['authenticated', v_member::text, 'member admin_get_entry',
      format('select count(*)::text from public.admin_get_program_library_entry(%L)', v_live), 'ok:0'],
    array['authenticated', v_member::text, 'member admin_remaining',
      'select count(*)::text from public.admin_remaining_program_library_uploads(array[]::uuid[])', '42501'],
    array['authenticated', v_member::text, 'member direct table read',
      'select count(*)::text from public.program_library_files', '42501'],

    -- 3. A pending account (not on the roster).
    array['authenticated', v_pending::text, 'pending file_allowed live cover',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:false'],
    array['service_role', '', 'key: pending account gets nothing',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_pending, v_live), 'ok:0'],
    array['service_role', '', 'key: member gets the live cover, version pinned',
      format('select (count(*) = 1 and bool_and(storage_path = %L and object_version = ''probe-va''))::text from public.program_library_file_for_user(%L, %L, ''cover'')', p_a, v_member, v_live), 'ok:true'],
    array['service_role', '', 'key: member gets no draft file',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_other), 'ok:0'],

    -- 4. An UNAPPROVED account on the admin roster (finding 1, D-PL1-d).
    array['postgres', '', 'roster: pending account added',
      format('with x as (insert into public.admins (user_id) values (%L) returning 1) select count(*)::text from x', v_pending), 'ok:1'],
    array['authenticated', v_pending::text, 'unapproved admin gate',
      'select public.is_admin()::text || ''/'' || public.program_library_is_admin()::text', 'ok:false/false'],
    array['authenticated', v_pending::text, 'ua admin list',
      'select count(*)::text from public.admin_list_program_library()', 'ok:0'],
    array['authenticated', v_pending::text, 'ua categories',
      'select count(*)::text from public.admin_list_program_library_categories()', 'ok:0'],
    array['authenticated', v_pending::text, 'ua get entry',
      format('select count(*)::text from public.admin_get_program_library_entry(%L)', v_live), 'ok:0'],
    array['authenticated', v_pending::text, 'ua get upload',
      format('select count(*)::text from public.admin_get_program_library_upload(%L)', u_q), '42501'],
    array['authenticated', v_pending::text, 'ua remaining uploads',
      format('select count(*)::text from public.admin_remaining_program_library_uploads(array[%L::uuid])', u_q), '42501'],
    array['authenticated', v_pending::text, 'ua save',
      'select count(*)::text from public.admin_save_program_library_entry(null, ''artists'', ''{"title":"x"}''::jsonb, ''draft'', null, null)', '42501'],
    array['authenticated', v_pending::text, 'ua unpublish',
      format('select ''done'' from public.admin_set_program_library_published(%L, false)', v_live), '42501'],
    array['authenticated', v_pending::text, 'ua begin upload',
      format('select count(*)::text from public.admin_begin_program_library_upload(%L, ''cover'', ''x.png'', ''png'', 10)', v_live), '42501'],
    array['authenticated', v_pending::text, 'ua cancel upload',
      format('select coalesce(public.admin_cancel_program_library_upload(%L), ''none'')', u_q), '42501'],
    array['authenticated', v_pending::text, 'ua claim stale',
      'select count(*)::text from public.admin_claim_stale_program_library_uploads()', '42501'],
    array['authenticated', v_pending::text, 'ua approves own application',
      format('select public.admin_set_application_status(%L, ''approved'')::text', v_app), '42501'],
    array['authenticated', v_pending::text, 'ua adds an admin',
      'select public.admin_add_admin_by_email(''probe-0039@example.invalid'')::text', '42501'],
    array['authenticated', v_pending::text, 'ua sees bucket rows',
      'select count(*)::text from storage.objects where bucket_id = ''program-library''', 'ok:0'],
    array['authenticated', v_pending::text, 'ua writes a reserved path',
      format('with x as (insert into storage.objects (bucket_id, name, metadata) values (''program-library'', %L, ''{"size":70}'') returning 1) select count(*)::text from x', p_q), '42501'],
    array['authenticated', v_pending::text, 'ua update objects',
      'with x as (update storage.objects set metadata = metadata where bucket_id = ''program-library'' returning 1) select count(*)::text from x', 'ok:0'],
    array['authenticated', v_pending::text, 'ua delete objects',
      'with x as (delete from storage.objects where bucket_id = ''program-library'' returning 1) select count(*)::text from x', 'ok:0'],
    array['authenticated', v_pending::text, 'ua file_allowed live cover',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:false'],
    array['service_role', '', 'key: ua gets nothing',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_pending, v_live), 'ok:0'],
    array['service_role', '', 'key: ua cannot seal',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_q, v_pending), '42501'],

    -- 5. Attestation refusals (the key, as the server calls it).
    array['service_role', '', 'seal: actor not an admin',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_m, v_member), '42501'],
    array['service_role', '', 'seal: unknown upload',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', gen_random_uuid(), v_admin), 'P0002'],
    array['service_role', '', 'seal: no object',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_m, v_admin), '22023 upload not found'],
    array['service_role', '', 'seal: size mismatch',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_z, v_admin), '22023 upload size mismatch'],
    array['service_role', '', 'seal: no version',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_n, v_admin), '22023 upload has no version'],
    array['service_role', '', 'accept before seal',
      format('select ''done'' from public.program_library_accept_upload(%L, %L)', u_m, v_admin), '22023 upload not sealed'],
    array['service_role', '', 'seal twice',
      format('select ''done'' from public.program_library_seal_upload(%L, %L)', u_b, v_admin), '22023 upload already sealed'],
    array['postgres', '', 'object S rewritten after its seal',
      format('with x as (update storage.objects set version = ''probe-vs2'' where id = %L returning 1) select count(*)::text from x', o_s), 'ok:1'],
    array['service_role', '', 'accept after a rewrite',
      format('select ''done'' from public.program_library_accept_upload(%L, %L)', u_s, v_admin), '22023 upload changed'],

    -- 6. Save refusals (the approved admin): each leaves everything as it was.
    array['postgres', '', 'state snapshot',
      format('select set_config(''probe.state'', (%s), true)', v_state_sql), 'ok:'],
    array['authenticated', v_admin::text, 'save: five uploads',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()])', v_live, v_fields), '22023 upload not ready: invalid list'],
    array['authenticated', v_admin::text, 'save: null in the list',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid, null])', v_live, v_fields, u_b), '22023 upload not ready: invalid list'],
    array['authenticated', v_admin::text, 'save: an upload twice',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid, %L::uuid])', v_live, v_fields, u_b, u_b), '22023 upload not ready: invalid list'],
    array['authenticated', v_admin::text, 'save: new entry with an upload',
      format('select count(*)::text from public.admin_save_program_library_entry(null, ''films'', %L::jsonb, ''draft'', null, array[%L::uuid])', v_fields, u_b), '22023 upload not ready: no entry'],
    array['authenticated', v_admin::text, 'save: another entry''s upload',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid])', v_live, v_fields, u_o), '22023 upload not ready: other entry'],
    array['authenticated', v_admin::text, 'save: sealed but not accepted',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid])', v_live, v_fields, u_s), '22023 upload not ready: not accepted'],
    array['authenticated', v_admin::text, 'save: upload for a removed role',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', array[''cover''], array[%L::uuid])', v_live, v_fields, u_b), '22023 upload not ready: role removed'],
    array['authenticated', v_admin::text, 'save: two covers',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid, %L::uuid])', v_live, v_fields, u_b, u_c), '22023 upload not ready: duplicate role'],
    array['postgres', '', 'object V rewritten after its accept',
      format('with x as (update storage.objects set version = ''probe-vv2'' where id = %L returning 1) select count(*)::text from x', o_v), 'ok:1'],
    array['authenticated', v_admin::text, 'save: object changed since accept',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''published'', null, array[%L::uuid])', v_live, v_fields, u_v), '22023 upload not ready: object changed'],
    array['authenticated', v_admin::text, 'save: unknown upload',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[gen_random_uuid()])', v_live, v_fields), '22023 upload not ready: unknown'],
    array['authenticated', v_admin::text, 'save: publish not ready, with a staged cover',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, ''{"title":"Probe 0039 artist"}''::jsonb, ''published'', null, array[%L::uuid])', v_draft, u_d), '22023 not ready: '],
    array['postgres', '', 'state unchanged by every refusal',
      format('select ((%s) = current_setting(''probe.state''))::text', v_state_sql), 'ok:true'],
    array['postgres', '', 'staged cover D still staged',
      format('select count(*)::text from public.program_library_uploads where id = %L and verified_at is not null', u_d), 'ok:1'],

    -- 7. The real thing: a LIVE entry moved to draft with a replacement cover.
    array['authenticated', v_admin::text, 'save: replace cover + move to draft',
      format('select array_to_string(s.removed_paths, '','') from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', null, array[%L::uuid]) s', v_live, v_fields, u_b), 'ok:' || p_a],
    array['postgres', '', 'cover row now B, with B''s identity',
      format('select (storage_path = %L and object_id = %L and object_version = ''probe-vb'')::text from public.program_library_files where entry_id = %L and role = ''cover''', p_b, o_b, v_live), 'ok:true'],
    array['postgres', '', 'upload B no longer staged',
      format('select count(*)::text from public.program_library_uploads where id = %L', u_b), 'ok:0'],
    array['postgres', '', 'entry is a draft',
      format('select is_published::text from public.program_library_entries where id = %L', v_live), 'ok:false'],
    array['authenticated', v_member::text, 'member: draft file refused',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:false'],
    array['authenticated', v_admin::text, 'admin: draft file allowed',
      format('select public.program_library_file_allowed(%L, ''cover'')::text', v_live), 'ok:true'],
    array['service_role', '', 'key: admin gets B, version pinned',
      format('select (count(*) = 1 and bool_and(storage_path = %L and object_version = ''probe-vb''))::text from public.program_library_file_for_user(%L, %L, ''cover'')', p_b, v_admin, v_live), 'ok:true'],
    array['service_role', '', 'key: member gets nothing (draft)',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_live), 'ok:0'],
    array['authenticated', v_admin::text, 'republish',
      format('select ''done'' from public.admin_set_program_library_published(%L, true)', v_live), 'ok:done'],
    array['service_role', '', 'key: member gets B',
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_live), 'ok:1'],
    array['postgres', '', case when v_guard then 'object B rewrite refused by the 0041 guard' else 'object B rewritten' end,
      format('with x as (update storage.objects set version = ''probe-vb2'' where id = %L returning 1) select count(*)::text from x', o_b),
      case when v_guard then '42501 program library: this file is in use' else 'ok:1' end],
    array['service_role', '', case when v_guard then 'key: object B still served' else 'key: rewritten object refused' end,
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_live),
      case when v_guard then 'ok:1' else 'ok:0' end],
    array['postgres', '', case when v_guard then 'object B removal refused by the 0041 guard' else 'object B removed' end,
      format('with x as (delete from storage.objects where id = %L returning 1) select count(*)::text from x', o_b),
      case when v_guard then '42501 program library: this file is in use' else 'ok:1' end],
    array['service_role', '', case when v_guard then 'key: object B still served' else 'key: missing object refused' end,
      format('select count(*)::text from public.program_library_file_for_user(%L, %L, ''cover'')', v_member, v_live),
      case when v_guard then 'ok:1' else 'ok:0' end],

    -- 8. Housekeeping: day-old open reservations, staged uploads a day after
    --    their check, day-old orphans; nothing younger.
    array['authenticated', v_admin::text, 'claim: exactly the old ones',
      format('select string_agg(k, '','' order by k) from (select case x when %L then ''old_open'' when %L then ''old_staged'' when %L then ''orphan_old'' when %L then ''new_open'' when %L then ''recent_staged'' when %L then ''orphan_new'' else ''other'' end as k from public.admin_claim_stale_program_library_uploads() x) t',
             p_old_open, p_old_staged, p_orphan_old, p_new_open, p_recent_staged, p_orphan_new), 'ok:old_open,old_staged,orphan_old'],
    array['postgres', '', 'claim kept the young ones',
      format('select count(*)::text from public.program_library_uploads where id in (%L, %L)', u_new_open, u_recent_staged), 'ok:2'],
    array['postgres', '', 'claim released the old ones',
      format('select count(*)::text from public.program_library_uploads where id in (%L, %L)', u_old_open, u_old_staged), 'ok:0'],

    -- 9. Grants.
    array['postgres', '', 'grant: path read not for sessions',
      'select has_function_privilege(''authenticated'', ''public.program_library_file_for_user(uuid,uuid,text)'', ''EXECUTE'')::text', 'ok:false'],
    array['postgres', '', 'grant: path read for the key',
      'select has_function_privilege(''service_role'', ''public.program_library_file_for_user(uuid,uuid,text)'', ''EXECUTE'')::text', 'ok:true'],
    array['postgres', '', 'grant: file_allowed is yes/no, not anon',
      'select pg_get_function_result(''public.program_library_file_allowed(uuid,text)''::regprocedure) || ''/'' || has_function_privilege(''anon'', ''public.program_library_file_allowed(uuid,text)'', ''EXECUTE'')::text', 'ok:boolean/false'],
    array['service_role', '', 'key: no direct table read',
      'select count(*)::text from public.program_library_entries', '42501'],
    array['postgres', '', 'info: other unapproved accounts on the roster',
      format('select count(*)::text from public.admins a join public.profiles p on p.id = a.user_id where not p.is_approved and a.user_id <> %L', v_pending), 'ok:']
  ];

  foreach chk slice 1 in array v_checks loop
    execute format('set local role %I', chk[1]);
    perform set_config('request.jwt.claims',
      case chk[1]
        when 'authenticated' then json_build_object('sub', chk[2], 'role', 'authenticated')::text
        when 'service_role' then '{"role":"service_role"}'
        else '{}'
      end, true);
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
  raise exception 'PROBE 0039 bad=% (aborted, nothing written):%', bad, r;
end
$probe$;
