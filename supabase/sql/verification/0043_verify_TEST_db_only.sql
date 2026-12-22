-- 0043_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-22 · independent review round 5
--
-- TEST ONLY. Role-simulation probes for 0043, in the PP8 style: ONE DO block
-- that ends with RAISE EXCEPTION, so every write it makes is rolled back and
-- nothing persists. The result is the exception message. Run it in the SQL
-- Editor of the NON-PRODUCTION project, after 0043 is applied, AND run
-- 0039-0042's TEST probes again: 0043 must leave every check of theirs
-- passing (0040's and 0041's delete checks run under Storage's delete
-- operation when 0043 is there, as Storage's remove() does).
--
-- WHO PLAYS WHOM, chosen by state as in the earlier probes: A = an APPROVED
-- admin, B = an APPROVED member who is not an admin, C = a PENDING account.
-- "postgres" plays Storage writing past every policy.
--
-- HOW STORAGE IS SIMULATED. Storage runs each request's reads as the
-- caller's role with storage.operation set to the route's operation
-- (storage.object.get_authenticated for a download, storage.object.sign for
-- a signed URL, storage.object.list for a list, storage.object.delete_many
-- for remove(), and so on), and authorizes a delete with DELETE ... RETURNING
-- under the caller's policies. Each check below sets that operation (column
-- 6; '' = none) and runs the same SELECT or DELETE as the caller. Objects
-- are rows inserted by the SQL owner; storage.allow_delete_query is set for
-- the block, as Storage sets it, so delete RLS can be probed.
--
-- THE REGRESSION (round 5, finding 1). Three files are released by one save
-- while their objects survive (the server's delete "failed"): a QUARANTINED
-- film that the save removes (Q), a QUARANTINED promo that the save
-- replaces with S (Q2), and the stamped cover the save removes (R). After
-- the save, none of them is visible to A under any operation Storage names
-- for objects (src/http/routes/operations.ts at supabase/storage afb259d:
-- the REST, render, TUS and S3 object operations, copy and move, plus no
-- operation at all) except Storage's two deletes, remove() (delete_many)
-- and the single delete, which still delete them. Before the save, the
-- quarantined Q and the orphan X are hidden under every one of those too.
-- Members and pending accounts see Q under no operation, the deletes
-- included, and delete nothing.
--
-- What this does NOT cover (by design of 0043): a link an admin session
-- signed while an object was still readable keeps working for the lifetime
-- it chose, Storage serving it by name as its own role; the server's key
-- bypasses these policies. See docs/program-library/DEPLOYMENT.md.
--
-- Expected message: "PROBE 0043 bad=0 ok=320 (aborted, nothing written)",
-- followed by the named checks. Any BAD(...) shows what came back instead;
-- the operation loops report failures only.

do $probe$
declare
  v_admin uuid; v_member uuid; v_pending uuid;
  v_e uuid;
  v_fields jsonb := '{"title":"Probe 0043 film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}';
  u_r uuid; u_s uuid; u_s2 uuid; u_o uuid;
  p_r text; p_s text; p_s2 text; p_o text; p_q text; p_q2 text; p_x text;
  o_r uuid; o_s uuid; o_s2 uuid; o_q uuid; o_q2 uuid;
  -- Every object operation in Storage's operations.ts (afb259d), the CDN
  -- object purge included, except the two deletes, and no operation at all.
  reads text[] := array[
    'storage.object.copy', 'storage.object.upload', 'storage.object.get_public',
    'storage.object.get_authenticated', 'storage.object.info_authenticated',
    'storage.object.info_public', 'object.get_authenticated_info',
    'object.head_authenticated_info', 'storage.object.get_signed',
    'storage.object.sign_upload_url', 'storage.object.sign', 'storage.object.sign_many',
    'storage.object.list', 'storage.object.list_v2', 'storage.object.move',
    'storage.object.upload_update', 'storage.object.upload_signed',
    'storage.render.image_authenticated', 'storage.render.image_public',
    'storage.render.image_sign',
    'storage.tus.upload.create', 'storage.tus.upload.part', 'storage.tus.upload.get',
    'storage.tus.upload.delete',
    'storage.s3.upload', 'storage.s3.upload.part', 'storage.s3.upload.part_copy',
    'storage.s3.upload.abort_multipart', 'storage.s3.upload.complete_multipart',
    'storage.s3.upload.create_multipart', 'storage.s3.upload.list_multipart',
    'storage.s3.upload.list_parts', 'storage.cdn.purge_object_cache',
    'storage.s3.object.copy', 'storage.s3.object.get', 'storage.s3.object.get_attributes',
    'storage.s3.object.list', 'storage.s3.object.info', 'storage.s3.object.delete_many',
    'storage.s3.object.delete', 'storage.s3.object.get_tagging',
    ''];
  every_op text[];
  n_ok int := 0;
  v_checks text[] := array[]::text[];
  chk text[];
  op text; who text; obj text;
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
    raise exception 'PROBE 0043 setup: TEST needs an approved admin, an approved member and a pending account';
  end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')
                 and prosrc ~ 'allow_any_operation') then
    raise exception 'PROBE 0043 setup: 0043 is not applied';
  end if;
  perform set_config('storage.allow_delete_query', 'true', true);

  -- A film and four reservations, made by A: R (cover, registered below),
  -- S (promo, staged; it replaces Q2 in the release save), S2 (promo, staged
  -- and then overwritten) and O (cover, open: bytes arriving).
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_e from public.admin_save_program_library_entry(null, 'films', v_fields, 'draft', null, null) s;
  select b.upload_id, b.storage_path into u_r, p_r from public.admin_begin_program_library_upload(v_e, 'cover', 'r.png', 'png', 70) b;
  select b.upload_id, b.storage_path into u_s, p_s from public.admin_begin_program_library_upload(v_e, 'promo', 's.pdf', 'pdf', 80) b;
  select b.upload_id, b.storage_path into u_s2, p_s2 from public.admin_begin_program_library_upload(v_e, 'promo', 's2.pdf', 'pdf', 90) b;
  select b.upload_id, b.storage_path into u_o, p_o from public.admin_begin_program_library_upload(v_e, 'cover', 'o.png', 'png', 70) b;

  set local role postgres;
  p_q  := 'entries/' || v_e || '/film/'  || gen_random_uuid() || '.mp4';
  p_q2 := 'entries/' || v_e || '/promo/' || gen_random_uuid() || '.pdf';
  p_x  := 'entries/' || v_e || '/promo/' || gen_random_uuid() || '.pdf';
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_r,  '{"size":70}',  'probe-vr')  returning id into o_r;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_s,  '{"size":80}',  'probe-vs')  returning id into o_s;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_s2, '{"size":90}',  'probe-vs2') returning id into o_s2;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_o,  '{"size":70}',  'probe-vo');
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_q,  '{"size":100}', 'probe-vq')  returning id into o_q;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_q2, '{"size":60}',  'probe-vq2') returning id into o_q2;
  insert into storage.objects (bucket_id, name, metadata, version) values ('program-library', p_x,  '{"size":5}',   'probe-vx');

  -- The key seals and accepts R, S and S2; A registers R and publishes.
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.program_library_seal_upload(u_r, v_admin);
  perform public.program_library_accept_upload(u_r, v_admin);
  perform public.program_library_seal_upload(u_s, v_admin);
  perform public.program_library_accept_upload(u_s, v_admin);
  perform public.program_library_seal_upload(u_s2, v_admin);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform * from public.admin_save_program_library_entry(v_e, null, v_fields, 'published', null, array[u_r]);

  -- Two LEGACY file rows written straight into the table after that save
  -- (as after a rollback and re-apply): quarantined, no accepted upload
  -- stamps them.
  set local role postgres;
  insert into public.program_library_files
    (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version)
  values (v_e, 'film',  p_q,  'legacy.mp4', 'mp4', 'video/mp4',       100, o_q,  'probe-vq'),
         (v_e, 'promo', p_q2, 'legacy.pdf', 'pdf', 'application/pdf', 60,  o_q2, 'probe-vq2');

  -- ------------------------------------------------------ checks: before --
  -- Columns: role, sub, name, sql, expected, storage.operation.
  v_checks := v_checks || array[
    array['postgres', '', 'Q and Q2 quarantined, R stamped',
      format('select string_agg(role || ''='' || (attested_at is not null)::text, '','' order by role) from public.program_library_files where entry_id = %L', v_e), 'ok:cover=true,film=false,promo=false', ''],
    array['authenticated', v_admin::text, 'A downloads R (stamped, same object)',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_r), 'ok:1', 'storage.object.get_authenticated'],
    array['authenticated', v_admin::text, 'A signs staged S (the server checks its bytes)',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_s), 'ok:1', 'storage.object.sign'],
    array['authenticated', v_admin::text, 'A mints an upsert upload link at open O (its probe reads the row back)',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_o), 'ok:1', 'storage.object.sign_upload_url'],
    array['postgres', '', 'Storage overwrites staged S2 after its seal',
      format('with x as (update storage.objects set version = ''probe-vs2b'' where id = %L returning 1) select count(*)::text from x', o_s2), 'ok:1', ''],
    array['authenticated', v_admin::text, 'A signs S2: no longer the sealed object',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_s2), 'ok:0', 'storage.object.sign'],
    array['authenticated', v_admin::text, 'A deletes registered R under remove() (regression)',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:0', 'storage.object.delete_many'],
    array['authenticated', v_admin::text, 'A reads quarantined Q under remove() (registered: never)',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_q), 'ok:0', 'storage.object.delete_many']
  ];
  foreach op in array reads loop
    v_checks := v_checks || array[
      array['authenticated', v_admin::text, format('A reads quarantined Q [%s]', coalesce(nullif(op, ''), 'no operation')),
        format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_q), 'ok:0', op],
      array['authenticated', v_admin::text, format('A reads orphan X [%s]', coalesce(nullif(op, ''), 'no operation')),
        format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_x), 'ok:0', op]
    ];
  end loop;
  v_checks := v_checks || array[
    array['authenticated', v_admin::text, 'A deletes orphan X outside a delete operation',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_x), 'ok:0', 'storage.object.list'],
    array['authenticated', v_admin::text, 'A deletes orphan X under remove()',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_x), 'ok:1', 'storage.object.delete_many'],

    -- -------------------------------------------- the release, bytes survive
    array['authenticated', v_admin::text, 'save: remove the cover, replace Q2 with S (link film drops Q)',
      format('select (%L = any (s.removed_paths) and %L = any (s.removed_paths) and %L = any (s.removed_paths))::text from public.admin_save_program_library_entry(%L, null, %L::jsonb, ''draft'', array[''cover''], array[%L::uuid]) s',
             p_r, p_q, p_q2, v_e, v_fields, u_s), 'ok:true', ''],
    array['postgres', '', 'their objects survive (the delete "failed")',
      format('select count(*)::text from storage.objects where id in (%L, %L, %L)', o_r, o_q, o_q2), 'ok:3', ''],
    array['postgres', '', 'no row names them any more',
      format('select count(*)::text from (select storage_path from public.program_library_files union all select storage_path from public.program_library_uploads) t where storage_path in (%L, %L, %L)', p_r, p_q, p_q2), 'ok:0', ''],
    array['authenticated', v_admin::text, 'A signs S, now registered and stamped',
      format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_s), 'ok:1', 'storage.object.sign']
  ];
  foreach op in array reads loop
    foreach obj in array array[p_q, p_q2, p_r] loop
      v_checks := v_checks || array[
        array['authenticated', v_admin::text,
          format('A reads released %s [%s]',
                 case obj when p_q then 'quarantined Q (removed)' when p_q2 then 'quarantined Q2 (replaced)' else 'stamped R (removed)' end,
                 coalesce(nullif(op, ''), 'no operation')),
          format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', obj), 'ok:0', op]
      ];
    end loop;
  end loop;
  every_op := reads || array['storage.object.delete_many', 'storage.object.delete'];
  foreach who in array array[v_member::text, v_pending::text] loop
    foreach op in array every_op loop
      v_checks := v_checks || array[
        array['authenticated', who, format('%s reads released Q [%s]', case who when v_member::text then 'B (member)' else 'C (pending)' end, coalesce(nullif(op, ''), 'no operation')),
          format('select count(*)::text from storage.objects where bucket_id = ''program-library'' and name = %L', p_q), 'ok:0', op]
      ];
    end loop;
    v_checks := v_checks || array[
      array['authenticated', who, format('%s deletes released Q under remove()', case who when v_member::text then 'B (member)' else 'C (pending)' end),
        format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_q), 'ok:0', 'storage.object.delete_many']
    ];
  end loop;
  v_checks := v_checks || array[
    array['authenticated', v_admin::text, 'A deletes released Q under remove()',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_q), 'ok:1', 'storage.object.delete_many'],
    array['authenticated', v_admin::text, 'A deletes released Q2 under the single delete',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_q2), 'ok:1', 'storage.object.delete'],
    array['authenticated', v_admin::text, 'A deletes released R under remove() (unprefixed name)',
      format('with x as (delete from storage.objects where bucket_id = ''program-library'' and name = %L returning 1) select count(*)::text from x', p_r), 'ok:1', 'object.delete_many'],
    array['postgres', '', 'all three gone',
      format('select count(*)::text from storage.objects where id in (%L, %L, %L)', o_r, o_q, o_q2), 'ok:0', ''],

    -- --------------------------------------------------------------- grants
    array['postgres', '', 'grant: readable not for anon',
      'select has_function_privilege(''anon'', ''public.program_library_object_readable(text,uuid,text)'', ''EXECUTE'')::text', 'ok:false', ''],
    array['postgres', '', 'all four library storage policies name the admin gate',
      'select count(*)::text from pg_policies where schemaname = ''storage'' and tablename = ''objects'' and policyname like ''program\_library\_%'' and coalesce(qual, '''') || coalesce(with_check, '''') ~ ''program_library_is_admin''', 'ok:4', '']
  ];

  foreach chk slice 1 in array v_checks loop
    execute format('set local role %I', chk[1]);
    perform set_config('request.jwt.claims',
      case chk[1]
        when 'authenticated' then json_build_object('sub', chk[2], 'role', 'authenticated')::text
        when 'service_role' then '{"role":"service_role"}'
        else '{}'
      end, true);
    perform set_config('storage.operation', chk[6], true);
    begin
      execute chk[4] into got;
      got := 'ok:' || coalesce(got, 'null');
    exception when others then
      get stacked diagnostics st = returned_sqlstate, msg = message_text;
      got := st || ' ' || msg;
    end;
    -- A value must match exactly; an error by its leading code and text.
    if got = chk[5] or (chk[5] not like 'ok:%' and left(got, length(chk[5])) = chk[5]) then
      n_ok := n_ok + 1;
      -- Named checks are listed; the operation loops (a [...] in the name)
      -- report failures only.
      if chk[3] !~ '\[' then r := r || ' | ' || chk[3] || ' ok'; end if;
    else
      bad := bad + 1;
      r := r || ' | ' || chk[3] || ' BAD(' || got || ')';
    end if;
  end loop;

  set local role postgres;
  perform set_config('storage.operation', '', true);
  raise exception 'PROBE 0043 bad=% ok=% (aborted, nothing written):%', bad, n_ok, r;
end
$probe$;
