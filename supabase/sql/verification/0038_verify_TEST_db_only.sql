-- 0038_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-21
--
-- SUPERSEDED BY 0039_verify_TEST_db_only.sql once 0039 is applied (0039
-- restates the reserved-path read behind the approved-admin gate and drops
-- admin_finish, which this probe calls). Run it only between 0038 and 0039,
-- or after 0039's down.
--
-- TEST ONLY. Role probes for 0038 in the 0037 style: one DO block that ends
-- with RAISE EXCEPTION, so the draft and reservation it makes are rolled back
-- and nothing persists. Run in the SQL Editor of the NON-PRODUCTION project,
-- after 0037 and 0038.
--
-- Needs one row in public.admins and one approved profile that is not an
-- admin (the robot accounts provide both).
--
-- Expected message:
--   admin reads own reservation=true | unknown id rows=0
--   | approved read refused 42501 | anon exec=false | auth exec=true

do $probe$
declare
  v_admin uuid; v_approved uuid; v_entry uuid; v_upload uuid; v_path text;
  n int; r text := ''; v_ok boolean; v_err text;
begin
  select a.user_id into v_admin from public.admins a limit 1;
  select p.id into v_approved from public.profiles p
   where p.is_approved and not exists (select 1 from public.admins a where a.user_id = p.id) limit 1;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_entry from public.admin_save_program_library_entry(null, 'artists',
    '{"title":"Probe 0038"}'::jsonb, 'draft', null) s;
  select b.upload_id, b.storage_path into v_upload, v_path
    from public.admin_begin_program_library_upload(v_entry, 'cover', 'probe.png', 'png', 100) b;

  select count(*) into n from public.admin_get_program_library_upload(v_upload) g
   where g.storage_path = v_path and g.role = 'cover' and g.file_ext = 'png';
  r := r || ' admin reads own reservation=' || (n = 1);
  select count(*) into n from public.admin_get_program_library_upload(gen_random_uuid());
  r := r || ' | unknown id rows=' || n;

  perform set_config('request.jwt.claims', json_build_object('sub', v_approved, 'role', 'authenticated')::text, true);
  begin
    perform * from public.admin_get_program_library_upload(v_upload);
    r := r || ' | approved read: ALLOWED (BAD)';
  exception when others then
    get stacked diagnostics v_err = returned_sqlstate;
    r := r || ' | approved read refused ' || v_err;
  end;

  set local role postgres;
  select has_function_privilege('anon', 'public.admin_get_program_library_upload(uuid)', 'EXECUTE') into v_ok;
  r := r || ' | anon exec=' || v_ok;
  select has_function_privilege('authenticated', 'public.admin_get_program_library_upload(uuid)', 'EXECUTE') into v_ok;
  r := r || ' | auth exec=' || v_ok;

  raise exception 'PROBE (aborted, nothing written):%', r;
end
$probe$;
