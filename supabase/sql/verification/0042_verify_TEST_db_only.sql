-- 0042_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-22 · review round 4, build-side check
--
-- TEST ONLY. ONE DO block that ends with RAISE EXCEPTION, so everything it
-- writes is rolled back. Run it on the NON-PRODUCTION project after 0042, and
-- run 0041_verify_TEST_db_only.sql again (every check of it still holds).
--
-- "postgres" plays Storage writing the row (past every policy). A registered
-- object is made the short way: an object row and a file row written straight
-- into their tables (the guard covers any object a file row names, stamped or
-- not). An approved admin's save makes the entry, as in the other probes.
--
-- Expected message: "PROBE 0042 bad=0 (aborted, nothing written): | ... ok".

do $probe$
declare
  v_admin uuid; v_e uuid; p_r text; o_r uuid;
  v_fields jsonb := '{"title":"Probe 0042 film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}';
  v_checks text[]; chk text[];
  got text; st text; msg text; r text := ''; bad int := 0;
  refused constant text := '42501 program library: this file is in use';
begin
  select a.user_id into v_admin from public.admins a join public.profiles p on p.id = a.user_id
   where p.is_approved order by (p.full_name = 'ROBOT TEST HQ Admin') desc, a.created_at limit 1;
  if v_admin is null then raise exception 'PROBE 0042 setup: TEST needs an approved admin'; end if;
  if to_regprocedure('public._program_library_object_guard()') is null
     or not exists (select 1 from pg_proc where oid = to_regprocedure('public._program_library_object_guard()')
                    and prosrc ~ 'jsonb_build_array') then
    raise exception 'PROBE 0042 setup: 0042 is not applied';
  end if;
  perform set_config('storage.allow_delete_query', 'true', true);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_e from public.admin_save_program_library_entry(null, 'films', v_fields, 'draft', null, null) s;

  set local role postgres;
  p_r := 'entries/' || v_e || '/cover/' || gen_random_uuid() || '.png';
  insert into storage.objects (bucket_id, name, metadata, version, user_metadata)
  values ('program-library', p_r, '{"size":70,"mimetype":"image/png"}', 'probe-vr', '{}') returning id into o_r;
  insert into public.program_library_files
    (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, object_id, object_version)
  values (v_e, 'cover', p_r, 'r.png', 'png', 'image/png', 70, o_r, 'probe-vr');

  v_checks := array[
    -- Changes that say nothing about the bytes: allowed now.
    array['postgres', 'user_metadata changed',
      format('with x as (update storage.objects set user_metadata = ''{"probe":1}'' where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    array['postgres', 'owner_id changed',
      format('with x as (update storage.objects set owner_id = ''probe-owner'' where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    array['postgres', 'a metadata key other than size changed',
      format('with x as (update storage.objects set metadata = metadata || ''{"mimetype":"image/x-probe"}'' where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    array['postgres', 'is_versioned backfilled',
      format('with x as (update storage.objects set is_versioned = not coalesce(is_versioned, false) where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    array['postgres', 'timestamps touched',
      format('with x as (update storage.objects set updated_at = now(), last_accessed_at = now() where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1'],
    -- What identifies the object and its bytes: still refused.
    array['postgres', 'new version (an overwrite)',
      format('with x as (update storage.objects set version = ''probe-vr2'' where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'size changed',
      format('with x as (update storage.objects set metadata = metadata || ''{"size":71}'' where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'new id',
      format('with x as (update storage.objects set id = gen_random_uuid() where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'moved',
      format('with x as (update storage.objects set name = name || ''.moved'' where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'moved to another bucket',
      format('with x as (update storage.objects set bucket_id = ''resources'' where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'archived',
      format('with x as (update storage.objects set archived_at = now() where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'made a delete marker',
      format('with x as (update storage.objects set is_delete_marker = true where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'deleted',
      format('with x as (delete from storage.objects where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['service_role', 'the key: new version',
      format('with x as (update storage.objects set version = ''probe-vr2'' where id = %L returning 1) select count(*)::text from x', o_r), refused],
    array['postgres', 'the object is still the registered one',
      format('select (count(*) = 1 and bool_and(name = %L and version = ''probe-vr'' and metadata ->> ''size'' = ''70''))::text from storage.objects where id = %L', p_r, o_r), 'ok:true'],
    -- Released (file row gone): anything goes again, as cleanup needs.
    array['postgres', 'file row released',
      format('with x as (delete from public.program_library_files where entry_id = %L returning 1) select count(*)::text from x', v_e), 'ok:1'],
    array['postgres', 'then the object can be deleted',
      format('with x as (delete from storage.objects where id = %L returning 1) select count(*)::text from x', o_r), 'ok:1']
  ];

  foreach chk slice 1 in array v_checks loop
    execute format('set local role %I', chk[1]);
    perform set_config('request.jwt.claims',
      case chk[1] when 'service_role' then '{"role":"service_role"}' else '{}' end, true);
    begin
      execute chk[3] into got;
      got := 'ok:' || coalesce(got, 'null');
    exception when others then
      get stacked diagnostics st = returned_sqlstate, msg = message_text;
      got := st || ' ' || msg;
    end;
    if left(got, length(chk[4])) = chk[4] then
      r := r || ' | ' || chk[2] || ' ok';
    else
      bad := bad + 1;
      r := r || ' | ' || chk[2] || ' BAD(' || got || ')';
    end if;
  end loop;

  set local role postgres;
  raise exception 'PROBE 0042 bad=% (aborted, nothing written):%', bad, r;
end
$probe$;
