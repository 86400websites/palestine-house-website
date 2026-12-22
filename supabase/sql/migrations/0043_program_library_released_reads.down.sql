-- 0043_program_library_released_reads.down.sql
-- PL1 (Program Library) · 2026-12-22
--
-- Reverses 0043: puts back 0041's read helper EXACTLY (the block between the
-- "verbatim" markers is copied from 0041_program_library_review_r4.up.sql
-- lines 158-178, not retyped). The select policy is 0041's and stays; it
-- calls this helper.
--
-- ⚠️ With 0041's helper, an approved admin session can again read, download
-- and sign the bytes of any object no file row names, including a removed
-- quarantined or superseded file whose delete failed (review round 5,
-- finding 1). Only roll back to unwind a bad deploy.
--
-- Rollback order: 0043 down, then 0042 down (optional), then 0041 down, and
-- so on (docs/program-library/DEPLOYMENT.md). 0041's down drops this helper
-- whichever version is in place, so running this file first is optional;
-- after 0041's down, this file refuses (nothing to undo).
--
-- Data: nothing is touched.

begin;

-- Refuse when 0043 is not what is in place: after 0041's down there is no
-- helper and nothing to undo, and putting 0041's back would make 0040's
-- down think 0041 is still applied.
do $$
begin
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')
                   and p.prosrc ~ 'allow_any_operation') then
    raise exception '0043 down: 0043 is not applied (if 0041''s down already ran, there is nothing to undo)';
  end if;
end;
$$;

-- ===================== verbatim from 0041 (begins) ===========================
create or replace function public.program_library_object_readable(p_name text, p_id uuid, p_version text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.program_library_is_admin()
     and (
       not exists (select 1 from public.program_library_files f where f.storage_path = p_name)
       or exists (
         select 1 from public.program_library_files f
         where f.storage_path = p_name
           and f.attested_at is not null
           and f.object_id = p_id
           and f.object_version = p_version
       )
     );
$$;
revoke execute on function public.program_library_object_readable(text, uuid, text) from public, anon;
grant execute on function public.program_library_object_readable(text, uuid, text) to authenticated;
-- ===================== verbatim from 0041 (ends) =============================

do $$
begin
  if exists (select 1 from pg_proc p
             where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')
               and p.prosrc ~ 'allow_any_operation') then
    raise exception '0043 down post-check: helper still 0043''s';
  end if;
  if not exists (select 1 from pg_proc p
                 where p.oid = to_regprocedure('public.program_library_object_readable(text,uuid,text)')
                   and p.prosecdef and 'search_path=""' = any (p.proconfig)
                   and p.prosrc ~ 'attested_at is not null') then
    raise exception '0043 down post-check: 0041 helper not restored';
  end if;
end;
$$;

commit;
