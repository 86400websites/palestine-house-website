-- 0042_program_library_guard_scope.down.sql
-- PL1 (Program Library) · 2026-12-22
--
-- Reverses 0042: puts back 0041's guard function EXACTLY (the block between
-- the "verbatim" markers is copied from 0041_program_library_review_r4.up.sql
-- lines 60-88, not retyped). The trigger itself is 0041's and stays.
--
-- ⚠️ 0041's guard refuses any change to a registered object's row except
-- Storage's timestamps, which can abort a Storage platform upgrade that
-- backfills a column (the reason for 0042). Only roll back to unwind a bad
-- deploy. To remove the guard entirely, run 0041's down (it drops the
-- function whichever version is in place); running this first is optional.
--
-- Data: nothing is touched.

begin;

-- ===================== verbatim from 0041 (begins) ===========================
create or replace function public._program_library_object_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One statement, so one snapshot: a save that commits between two reads
  -- cannot slip past (before its commit the object is staged and §2 locks
  -- it; after, the file row is visible here).
  if exists (select 1 from public.program_library_files f where f.storage_path = old.name)
     and (
       tg_op = 'DELETE'
       -- Anything but Storage's own timestamps: name, bucket, id, version,
       -- size, owner, and on a versioned bucket archived_at too. path_tokens
       -- is generated from name, so it is left out of the comparison.
       or (to_jsonb(new) - array['updated_at', 'last_accessed_at', 'path_tokens'])
          is distinct from
          (to_jsonb(old) - array['updated_at', 'last_accessed_at', 'path_tokens'])
     ) then
    raise exception 'program library: this file is in use' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke execute on function public._program_library_object_guard() from public, anon, authenticated, service_role;
-- ===================== verbatim from 0041 (ends) =============================

do $check$
begin
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public._program_library_object_guard()')
                   and p.prosrc ~ 'to_jsonb\(new\) - array' and p.prosrc !~ 'jsonb_build_array') then
    raise exception '0042 down: the 0041 guard function is not back';
  end if;
  if has_function_privilege('authenticated', 'public._program_library_object_guard()', 'EXECUTE') then
    raise exception '0042 down: guard granted to a client role';
  end if;
  raise notice '0042 down OK — the 0041 guard function is back';
end
$check$;

commit;
