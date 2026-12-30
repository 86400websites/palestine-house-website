-- 0051  Version conflicts answer the caller (Darb, 2026-12)
--
-- WHY. The planning functions report "someone saved first" as SQLSTATE 40001.
-- PostgREST treats 40001 as a serialization failure and runs the transaction
-- again. The version is still old, so it fails again, without end: the
-- request never answers, the page stays on "Saving…", and the database is
-- kept busy. Supabase documents this and advises another code:
-- supabase.com/docs/guides/troubleshooting (custom error codes in RPC
-- functions). PostgREST turns PT409 into a plain HTTP 409 response.
--
-- WHAT CHANGES. Only that code, inside every public.planning_* function that
-- raises it. Names, arguments, owners, grants, search_path and all other
-- behaviour stay as they are. No table or row is touched.
-- ORDER. After 0047, 0049 and 0050 where those are used, because 0047 brings
-- the old code back. It may also run on its own over 0046 and 0048, and again.
-- Rollback: 0051_darb_conflict_code.down.sql.
begin;

do $$
declare f record;
begin
  if to_regprocedure('public.planning_update_event(uuid,integer,jsonb)') is null then
    raise exception '0051 needs the event planning migrations (0035) applied first';
  end if;
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and p.proname like 'planning\_%' and p.prosrc like '%''40001''%'
  loop
    execute replace(f.def, '''40001''', '''PT409''');
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname like 'planning\_%' and p.prosrc like '%40001%') then
    raise exception '0051 post-check: a function still raises 40001';
  end if;
end;
$$;
commit;
