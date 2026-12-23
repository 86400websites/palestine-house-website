-- 0042_program_library_guard_scope.up.sql
-- PL1 (Program Library) · 2026-12-22 · review round 4, build-side check
--
-- Needs 0041. Applied in the same sitting as 0037-0041 on production
-- (docs/program-library/DEPLOYMENT.md). 0041 is applied on TEST and is not
-- edited, so this file narrows its guard.
--
-- 0041's guard refused ANY change to a registered object's row except
-- Storage's two timestamps. That also refused changes that say nothing about
-- which bytes are stored (owner, user metadata, a column Storage adds or
-- backfills in one of its own upgrades), so a platform Storage migration that
-- updated every row could have been aborted by it. The guard now compares
-- only what identifies the object and its bytes: bucket, name, id, version,
-- archived_at, is_delete_marker and the recorded size. Every overwrite gives
-- the row a new version, a move changes its name or bucket, a versioned
-- upload archives it, so the protection is unchanged. Columns are read
-- through to_jsonb, so a column Storage renames or drops later reads as
-- absent on both sides instead of breaking the trigger. Deletes are still
-- refused outright.
--
-- Rollback: 0042_program_library_guard_scope.down.sql restores 0041's
-- function exactly.

begin;

do $$
begin
  if to_regprocedure('public._program_library_object_guard()') is null then
    raise exception '0042 needs 0041 applied first';
  end if;
end;
$$;

create or replace function public._program_library_object_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o jsonb;
  n jsonb;
begin
  -- One statement, so one snapshot (as in 0041).
  if exists (select 1 from public.program_library_files f where f.storage_path = old.name) then
    if tg_op = 'DELETE' then
      raise exception 'program library: this file is in use' using errcode = '42501';
    end if;
    o := to_jsonb(old);
    n := to_jsonb(new);
    if jsonb_build_array(n -> 'bucket_id', n -> 'name', n -> 'id', n -> 'version',
                         n -> 'archived_at', n -> 'is_delete_marker', n -> 'metadata' -> 'size')
       is distinct from
       jsonb_build_array(o -> 'bucket_id', o -> 'name', o -> 'id', o -> 'version',
                         o -> 'archived_at', o -> 'is_delete_marker', o -> 'metadata' -> 'size') then
      raise exception 'program library: this file is in use' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke execute on function public._program_library_object_guard() from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public._program_library_object_guard()')
                   and p.prosecdef and 'search_path=""' = any (p.proconfig)
                   and p.prosrc ~ 'jsonb_build_array' and p.prosrc ~ '''version''') then
    raise exception '0042 post-check: guard function';
  end if;
  if not exists (select 1 from pg_trigger
                 where tgname = 'program_library_objects_guard'
                   and tgrelid = 'storage.objects'::regclass and tgenabled = 'O'
                   and tgfoid = to_regprocedure('public._program_library_object_guard()')) then
    raise exception '0042 post-check: guard trigger';
  end if;
  if has_function_privilege('authenticated', 'public._program_library_object_guard()', 'EXECUTE')
     or has_function_privilege('anon', 'public._program_library_object_guard()', 'EXECUTE') then
    raise exception '0042 post-check: guard granted to a client role';
  end if;
end;
$$;

commit;
