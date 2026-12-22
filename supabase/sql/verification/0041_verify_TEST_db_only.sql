-- 0041_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 4
--
-- TEST ONLY. Role-simulation probes for 0041, in the PP8 style: ONE DO block
-- that ends with RAISE EXCEPTION, so every write it makes is rolled back and
-- nothing persists. The result is the exception message. Run it in the SQL
-- Editor of the NON-PRODUCTION project, after 0041 is applied, AND run
-- 0039_verify_TEST_db_only.sql and 0040_verify_TEST_db_only.sql again: 0041
-- must leave every check of theirs passing (0039's four tamper checks switch
-- to expecting the guard's refusal when the guard is there).
--
-- WHO PLAYS WHOM, chosen by state as in the earlier probes: A = an APPROVED
-- admin, B = an APPROVED member who is not an admin, C = a PENDING account.
-- "The key" is the service_role. "postgres" plays Storage itself: Storage
-- writes storage.objects as its own privileged role, past every policy, and
-- an upload token is honoured that way. A trigger is the one thing that
-- still applies to it, which is why finding 1 is fixed with one.
--
-- Storage objects are simulated as rows in storage.objects, inserted by the
-- SQL owner; storage.allow_delete_query is set for the block so delete RLS
-- can be probed past Storage's own guard.
--
-- Not reachable from one session, so covered by inspection only: the FOR
-- SHARE lock the stamp now takes, which makes an overwrite racing the save
-- wait for it and then meet the guard. The sequential case is here ("registering
-- S's accepted identity now refused by the stamp"). The hosted journey PL-017
-- (J14) attacks only after the save has committed: it proves §1 (the guard on
-- a registered object) on real Storage, not the race.
--
-- With 0043 applied, two read checks switch (the orphan and the overwritten
-- staged S are hidden outside a delete) and every admin delete runs under
-- Storage's delete operation, as Storage's remove() does. 0043's own probe
-- covers the reads in full.
--
-- Expected message: "PROBE 0041 bad=0 (aborted, nothing written): | ... ok"
-- with every check marked ok. Any BAD(...) shows what came back instead.

do $probe$
declare
  v_admin uuid; v_member uuid; v_pending uuid;
  v_e uuid;
  v_fields jsonb := '{"title":"Probe 0041 film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}';
  u_r uuid; u_s uuid; u_o uuid;
  p_r text; p_s text; p_o text; p_l text; p_x text;
  o_r uuid; o_s uuid; o_l uuid;
  v_checks text[]; chk text[];
  got text; st text; msg text; r text := ''; bad int := 0;
  -- 0043 hides released objects outside a Storage delete, and a sealed
  -- upload unless it is still the sealed object.
  v_ops boolean := coalesce((select prosrc ~ 'allow_any_operation' from pg_proc
                             where oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')), false);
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
    raise exception 'PROBE 0041 setup: TEST needs an approved admin, an approved member and a pending account';
  end if;
  if to_regprocedure('public._program_library_object_guard()') is null then
    raise exception 'PROBE 0041 setup: 0041 is not applied';
  end if;
  perform set_config('storage.allow_delete_query', 'true', true);

  -- A film and three reservations, made by A: R (registered below), S
  -- (staged: checked and accepted, not saved) and O (open, bytes arriving).
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_e from public.admin_save_program_library_entry(null, 'films', v_fields, 'draft', null, null) s;
  select b.upload_id, b.storage_path into u_r, p_r from public.admin_begin_program_library_upload(v_e, 'cover', 'r.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_s, p_s from public.admin_begin_program_library_upload(v_e, 'promo', 's.pdf', 'pdf', 80) b;
  select b.upload_id, b.storage_path into u_o, p_o from public.admin_begin_program_library_upload(v_e, 'cover', 'o.png', 'png', 70) b;

  -- The bytes "arrive" at the three reserved paths; an orphan with no row;
  -- and a LEGACY object, whose file row is written below.
  set local role postgres;
  p_l := 'entries/' || v_e || '/film/' || gen_random_uuid() || '.mp4';
  p_x := 'entries/' || v_e || '/promo/' || gen_random_uuid() || '.pdf';
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_r, '{"size":70}', 'probe-vr') returning id into o_r;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_s, '{"size":80}', 'probe-vs') returning id into o_s;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_o, '{"size":70}', 'probe-vo');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_x, '{"size":5}', 'probe-vx');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_l, '{"size":100}', 'probe-vl') returning id into o_l;

  -- The key seals and accepts R and S; A registers R and publishes.
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.program_library_seal_upload(u_r, v_admin);
  perform public.program_library_accept_upload(u_r, v_admin);
  perform public.program_library_seal_upload(u_s, v_admin);
  perform public.program_library_accept_upload(u_s, v_admin);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform * from public.admin_save_program_library_entry(v_e, null, v_fields, 'published', null, array[u_r]);

  -- The legacy file row, written straight into the table after the save (a
  -- save of this link-sourced film drops any film row): quarantined, as no
  -- accepted upload stamps it.
  set local role postgres;
  insert into public.program_library_files
    (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version)
  values (v_e, 'film', p_l, 'legacy.mp4', 'mp4', 'video/mp4', 100, o_l, 'probe-vl');

  -- --------------------------------------------------------------- checks --
  v_checks := array[
    array['postgres', '', 'R registered and stamped',
      format('select (attested_at is not null and object_id = %L and object_version = ''probe-vr'')::text from public.program_library_files where entry_id = %L and role = ''cover''', o_r, v_e), 'ok:true'],

    -- 1. Finding 1: nobody changes or deletes a registered object. "postgres"
    --    stands for Storage writing under an upload token.
    array['postgres', '', 'Storage overwrites R (new version)',
      format('with x as (update storage.objects set version = ''probe-vr2'', metadata = ''{"size":71}'' where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['postgres', '', 'Storage changes R''s size only',
      format('with x as (update storage.objects set metadata = ''{"size":71}'' where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['postgres', '', 'Storage gives R a new id',
      format('with x as (update storage.objects set id = gen_random_uuid() where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['postgres', '', 'Storage moves R',
      format('with x as (update storage.objects set name = name || ''.moved'' where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['postgres', '', 'Storage archives R (as a versioned bucket would)',
      format('with x as (update storage.objects set archived_at = now() where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['postgres', '', 'Storage deletes R',
      format('with x as (delete from storage.objects where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['service_role', '', 'the key overwrites R',
      format('with x as (update storage.objects set version = ''probe-vr2'' where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['service_role', '', 'the key deletes R',
      format('with x as (delete from storage.objects where id = %L returning 1) select count(*)::text from x', o_r), '42501 program library: this file is in use'],
    array['authenticated', v_admin::text, 'A overwrites R (regression: RLS hides it)',
      format('with x as (update storage.objects set version = ''probe-vr2'' where id = %L returning 1) select count(*)::text from x', o_r), 'ok:0'],
    array['postgres', '', 'Storage touches R''s timestamps only: allowed',
      format('with x as (update storage.objects set last_accessed_at = now(), updated_at = now() where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    array['postgres', '', 'Storage overwrites the quarantined legacy object',
      format('with x as (update storage.objects set version = ''probe-vl2'' where id = %L returning 1) select count(*)::text from x', o_l), '42501 program library: this file is in use'],
    array['postgres', '', 'R is untouched',
      format('select (count(*) = 1 and bool_and(name = %L and version = ''probe-vr'' and metadata ->> ''size'' = ''70'' and archived_at is null))::text from storage.objects where id = %L', p_r, o_r), 'ok:true'],
    array['service_role', '', 'key: member still gets R, version pinned',
      format('select (count(*) = 1 and bool_and(storage_path = %L and object_version = ''probe-vr''))::text from public.program_library_file_for_user(%L, %L, ''cover'')', p_r, v_member, v_e), 'ok:true'],
    array['postgres', '', 'Storage writes the open reservation O: allowed (the upload itself)',
      format('with x as (update storage.objects set version = ''probe-vo2'' where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_o), 'ok:1'],

    -- 2. Finding 1, the race: the stamp checks the object it registers.
    array['postgres', '', 'Storage overwrites staged S after its accept (not yet registered)',
      format('with x as (update storage.objects set version = ''probe-vs2'' where id = %L returning 1) select count(*)::text from x', o_s), 'ok:1'],
    array['postgres', '', 'registering S''s accepted identity now refused by the stamp',
      format('with x as (insert into public.program_library_files (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version) values (%L, ''promo'', %L, ''s.pdf'', ''pdf'', ''application/pdf'', 80, %L, ''probe-vs'') returning 1) select count(*)::text from x', v_e, p_s, o_s), '22023 upload not ready: object changed'],
    array['authenticated', v_admin::text, 'save of S refused (regression: the save checks first)',
      format('select count(*)::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''published'', null, array[%L::uuid])', v_e, v_fields, u_s), '22023 upload not ready: object changed'],
    array['postgres', '', 'an unchecked row gets no stamp and no lock check',
      format('with x as (insert into public.program_library_files (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version) values (%L, ''promo'', %L, ''x.pdf'', ''pdf'', ''application/pdf'', 5, gen_random_uuid(), ''probe-none'') returning attested_at) select (attested_at is null)::text from x', v_e, p_x), 'ok:true'],
    array['postgres', '', 'remove that row again',
      format('with x as (delete from public.program_library_files where entry_id = %L and role = ''promo'' returning 1) select count(*)::text from x', v_e), 'ok:1'],

    -- 3. Finding 2: what an admin SESSION can read directly.
    array['authenticated', v_admin::text, 'A reads R (stamped, same object)',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_r), 'ok:1'],
    array['authenticated', v_admin::text, 'A reads the quarantined legacy object',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_l), 'ok:0'],
    array['authenticated', v_admin::text,
      case when v_ops then 'A reads staged S: refused under 0043 (overwritten after its seal above)' else 'A reads staged S (the server checks its bytes)' end,
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_s),
      case when v_ops then 'ok:0' else 'ok:1' end],
    array['authenticated', v_admin::text, 'A reads open O',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_o), 'ok:1'],
    array['authenticated', v_admin::text,
      case when v_ops then 'A reads the orphan: hidden under 0043 outside a delete' else 'A reads the orphan (cleanup lists it)' end,
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_x),
      case when v_ops then 'ok:0' else 'ok:1' end],
    array['authenticated', v_member::text, 'B (member) reads nothing',
      'select count(*)::text from storage.objects where bucket_id = ''program-library''', 'ok:0'],
    array['authenticated', v_pending::text, 'C (pending) reads nothing',
      'select count(*)::text from storage.objects where bucket_id = ''program-library''', 'ok:0'],
    array['authenticated', v_member::text, 'B: readable says no',
      format('select public.program_library_object_readable(%L, %L, ''probe-vr'')::text', p_r, o_r), 'ok:false'],
    array['authenticated', v_admin::text, 'A: readable says no for another version of R',
      format('select public.program_library_object_readable(%L, %L, ''probe-other'')::text', p_r, o_r), 'ok:false'],
    array['authenticated', v_admin::text, 'A deletes the quarantined legacy object (regression)',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_l), 'ok:0'],

    -- 4. Cleanup is unchanged: release the row, then delete.
    array['authenticated', v_admin::text, 'cancel releases staged S',
      format('select (public.admin_cancel_program_library_upload(%L) = %L)::text', u_s, p_s), 'ok:true'],
    array['authenticated', v_admin::text, 'then A deletes S',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_s), 'ok:1'],
    array['authenticated', v_admin::text, 'A deletes the orphan',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_x), 'ok:1'],
    array['authenticated', v_admin::text, 'save removing the cover returns R''s path (and the legacy one)',
      format('select (%L = any (s.removed_paths) and %L = any (s.removed_paths))::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', array[''cover''], null) s', p_r, p_l, v_e, v_fields), 'ok:true'],
    array['authenticated', v_admin::text, 'then A deletes R',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:1'],

    -- 5. Finding 3 and grants.
    array['postgres', '', 'all four library storage policies name the admin gate',
      'select count(*)::text from pg_policies where schemaname = ''storage'' and tablename = ''objects'' and policyname like ''program\_library\_%'' and coalesce(qual, '''') || coalesce(with_check, '''') ~ ''program_library_is_admin''', 'ok:4'],
    array['postgres', '', 'grant: guard for no client role',
      'select (has_function_privilege(''authenticated'', ''public._program_library_object_guard()'', ''EXECUTE'') or has_function_privilege(''anon'', ''public._program_library_object_guard()'', ''EXECUTE''))::text', 'ok:false'],
    array['postgres', '', 'grant: readable not for anon',
      'select has_function_privilege(''anon'', ''public.program_library_object_readable(text,uuid,text)'', ''EXECUTE'')::text', 'ok:false']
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
  raise exception 'PROBE 0041 bad=% (aborted, nothing written):%', bad, r;
end
$probe$;
