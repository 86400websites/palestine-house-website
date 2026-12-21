-- 0037_verify_TEST_db_only.sql
-- PL1 (Program Library) · 2026-12-21
--
-- SUPERSEDED BY 0039_verify_TEST_db_only.sql once 0039 is applied. This probe
-- describes the 0037 shape (member storage policy, get_program_library_file,
-- admin_finish), which 0039 removes; on a database with 0039 it reports BAD
-- rows by design. Run it only between 0037 and 0039, or after 0039's down.
--
-- TEST ONLY. Role-simulation probes for 0037, written in the PP8 style: the
-- whole block runs inside one DO statement that ends with RAISE EXCEPTION, so
-- every write it makes is rolled back and nothing persists. The result is the
-- exception message. Run in the SQL Editor of the NON-PRODUCTION project.
--
-- It needs, on TEST: one row in public.admins, one approved profile that is
-- not an admin (the admin storage/RPC paths would mask results), and one
-- pending profile. The robot accounts provide all three.
--
-- Expected message (recorded 2026-12-21 on TEST, first run):
--   publish-without-contact refused: not ready: contact | singer categories=1
--   | admin list=2 | approved sees=1 (draft visible=0) | approved admin_list=0
--   | approved publish refused 42501 | direct table read refused 42501
--   | pending sees=0 | pending file=0 | approved after unpublish=0
--   | anon exec entries=false | auth exec _visible=false
-- ("admin list" and "approved sees" count the probe's own rows on an empty
-- library; add the real row counts if the library already holds entries.)

do $probe$
declare
  v_admin uuid; v_approved uuid; v_pending uuid; n int; r text := '';
  v_film uuid; v_draft uuid; v_ok boolean; v_err text;
begin
  select a.user_id into v_admin from public.admins a limit 1;
  select p.id into v_approved from public.profiles p
   where p.is_approved and not exists (select 1 from public.admins a where a.user_id = p.id) limit 1;
  select p.id into v_pending from public.profiles p
   where not p.is_approved and not exists (select 1 from public.admins a where a.user_id = p.id) limit 1;

  -- Admin: a published link film, a contact draft, a refused publish.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select s.id into v_film from public.admin_save_program_library_entry(null, 'films',
    '{"title":"Probe film","category":"Documentary","creator":"Probe","source":"link","external_url":"https://example.org/film"}'::jsonb,
    'published', null) s;
  select s.id into v_draft from public.admin_save_program_library_entry(null, 'artists',
    '{"title":"Probe draft"}'::jsonb, 'draft', null) s;
  begin
    perform * from public.admin_save_program_library_entry(v_draft, null,
      '{"title":"Probe draft","category":"Singer"}'::jsonb, 'published', null);
    r := r || ' | publish-without-contact: ALLOWED (BAD)';
  exception when others then
    get stacked diagnostics v_err = message_text;
    r := r || ' | publish-without-contact refused: ' || v_err;
  end;
  -- A custom category typed in another case snaps to the preset.
  perform * from public.admin_save_program_library_entry(v_draft, null,
    '{"title":"Probe draft","category":"  singer "}'::jsonb, 'draft', null);
  select count(*) into n from public.admin_list_program_library_categories() c
   where c.collection = 'artists' and lower(c.name) = 'singer';
  r := r || ' | singer categories=' || n;
  select count(*) into n from public.admin_list_program_library();
  r := r || ' | admin list=' || n;

  -- Approved member (not an admin).
  perform set_config('request.jwt.claims', json_build_object('sub', v_approved, 'role', 'authenticated')::text, true);
  select count(*) into n from public.get_program_library_entries();
  r := r || ' | approved sees=' || n;
  select count(*) into n from public.get_program_library_entries() e where e.title = 'Probe draft';
  r := r || ' (draft visible=' || n || ')';
  select count(*) into n from public.admin_list_program_library();
  r := r || ' | approved admin_list=' || n;
  begin
    perform public.admin_set_program_library_published(v_draft, true);
    r := r || ' | approved publish: ALLOWED (BAD)';
  exception when others then
    get stacked diagnostics v_err = returned_sqlstate;
    r := r || ' | approved publish refused ' || v_err;
  end;
  begin
    select count(*) into n from public.program_library_entries;
    r := r || ' | approved direct table read: ALLOWED (BAD)';
  exception when others then
    get stacked diagnostics v_err = returned_sqlstate;
    r := r || ' | direct table read refused ' || v_err;
  end;

  -- Pending account.
  perform set_config('request.jwt.claims', json_build_object('sub', v_pending, 'role', 'authenticated')::text, true);
  select count(*) into n from public.get_program_library_entries();
  r := r || ' | pending sees=' || n;
  select count(*) into n from public.get_program_library_file(v_film, 'cover');
  r := r || ' | pending file=' || n;

  -- Unpublish, then the approved member again.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.admin_set_program_library_published(v_film, false);
  perform set_config('request.jwt.claims', json_build_object('sub', v_approved, 'role', 'authenticated')::text, true);
  select count(*) into n from public.get_program_library_entries();
  r := r || ' | approved after unpublish=' || n;

  set local role postgres;
  select has_function_privilege('anon', 'public.get_program_library_entries()', 'EXECUTE') into v_ok;
  r := r || ' | anon exec entries=' || v_ok;
  select has_function_privilege('authenticated', 'public._program_library_visible(uuid)', 'EXECUTE') into v_ok;
  r := r || ' | auth exec _visible=' || v_ok;

  raise exception 'PROBE (aborted, nothing written):%', r;
end
$probe$;
