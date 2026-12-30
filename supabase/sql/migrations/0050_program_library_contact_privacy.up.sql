-- 0050_program_library_contact_privacy.up.sql
-- Closes the known contact-field exposure of the Program Library member RPC.
-- PROPOSAL. Apply to TEST only, by hand, after the owner's approval. Needs
-- 0037 to 0043. Independent of the planning migrations 0044 to 0049.
--
-- WHY. get_program_library_entries() (0037) returns every visible entry's
-- email address and mobile number to any approved session. The library page
-- needs them, but a session can also call the RPC directly and take the whole
-- contact list in one request. Hiding them in the page would not change that.
--
-- WHAT CHANGES.
--   1. get_program_library_entries() keeps its name, arguments and columns, so
--      no caller breaks, but email and mobile are always NULL.
--   2. program_library_contacts_for_user(p_user) returns the contact fields of
--      visible entries for one approved user, to the service role ONLY. The
--      application calls it after checking the caller's own session
--      (src/lib/program-library/privileged.ts) and only on a library page.
-- Admin reads are unchanged: they already require an administrator.
-- Rollback: 0050_program_library_contact_privacy.down.sql.
begin;

do $$
begin
  if to_regprocedure('public.get_program_library_entries()') is null
     or to_regprocedure('public._program_library_user_is_approved(uuid)') is null then
    raise exception '0050 needs 0037 to 0039 applied first';
  end if;
end;
$$;

create or replace function public.get_program_library_entries()
returns table (
  id uuid,
  collection text,
  title text,
  category text,
  creator text,
  description text,
  notes text,
  languages text,
  city text,
  duration_minutes integer,
  panels integer,
  space_needed text,
  email text,
  mobile text,
  instagram_url text,
  facebook_url text,
  youtube_url text,
  website_url text,
  source text,
  external_url text,
  file_ext text,       -- the uploaded film/exhibition's format, when source = 'upload'
  cover_file_id uuid,  -- changes when the cover is replaced; NULL when none
  promo_ext text       -- 'docx' | 'pdf' when a promo guide is attached
)
language sql
security definer
set search_path = ''
stable
as $$
  select
    e.id, e.collection, e.title, c.name, e.creator, e.description, e.notes,
    e.languages, e.city, e.duration_minutes, e.panels, e.space_needed,
    null::text, null::text, e.instagram_url, e.facebook_url, e.youtube_url,
    e.website_url, e.source, e.external_url,
    case when e.source = 'upload' then pf.file_ext end,
    cf.id,
    case when e.collection in ('films', 'exhibitions') then gf.file_ext end
  from public.program_library_entries e
  left join public.program_library_categories c on c.id = e.category_id
  left join public.program_library_files pf
    on pf.entry_id = e.id
   and pf.role = case e.collection when 'films' then 'film' when 'exhibitions' then 'exhibition' end
  left join public.program_library_files cf on cf.entry_id = e.id and cf.role = 'cover'
  left join public.program_library_files gf on gf.entry_id = e.id and gf.role = 'promo'
  where public.is_approved()
    and public._program_library_visible(e.id)
  order by e.collection, e.created_at, e.id;
$$;
revoke execute on function public.get_program_library_entries() from public, anon;
grant execute on function public.get_program_library_entries() to authenticated;

create or replace function public.program_library_contacts_for_user(p_user uuid)
returns table (id uuid, email text, mobile text)
language sql
security definer
set search_path = ''
stable
as $$
  select e.id, e.email, e.mobile
  from public.program_library_entries e
  where public._program_library_user_is_approved(p_user)
    and public._program_library_visible(e.id)
    and (e.email is not null or e.mobile is not null);
$$;
revoke execute on function public.program_library_contacts_for_user(uuid) from public, anon, authenticated;
grant execute on function public.program_library_contacts_for_user(uuid) to service_role;

-- Refuse to commit a half-applied state.
do $$
begin
  if has_function_privilege('authenticated', 'public.program_library_contacts_for_user(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.program_library_contacts_for_user(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_program_library_entries()', 'EXECUTE') then
    raise exception '0050 post-check: grants';
  end if;
  if exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.get_program_library_entries()')
             and p.prosrc ~ 'e\.(email|mobile)') then
    raise exception '0050 post-check: contact fields still returned';
  end if;
end;
$$;
commit;
