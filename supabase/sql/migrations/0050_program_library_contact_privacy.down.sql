-- Rollback of 0050: restores the 0037 member RPC exactly, which makes contact
-- fields readable by any approved session again. Roll back the application
-- together with it only if needed; the current code works either way.
begin;
drop function if exists public.program_library_contacts_for_user(uuid);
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
    e.email, e.mobile, e.instagram_url, e.facebook_url, e.youtube_url,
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
commit;
