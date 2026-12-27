-- TEST-only proposal. Do not apply without owner approval. A curator supplies
-- reviewed metadata independently; publication alone never enables AI use.
begin;
create table public.darb_ai_catalogue (
  entry_id uuid primary key references public.program_library_entries(id) on delete cascade,
  approved boolean not null default false,
  source_updated_at timestamptz not null,
  expires_at timestamptz not null,
  title text not null check (length(title) between 1 and 120),
  category text not null default '' check (length(category) <= 80),
  languages text not null default '' check (length(languages) <= 100),
  city text not null default '' check (length(city) <= 80),
  duration_minutes integer check (duration_minutes between 1 and 1440),
  keywords text not null default '' check (length(keywords) <= 300)
);
alter table public.darb_ai_catalogue enable row level security;
revoke all on public.darb_ai_catalogue from public, anon, authenticated;

-- Only the TEST server role may call this, after the application checks its
-- session, approval, roster, event ownership, consent and turn quota.
create function public.darb_ai_catalogue_read()
returns table(id uuid, collection text, title text, category text, languages text, city text, duration_minutes integer, keywords text)
language sql security definer set search_path = '' stable as $$
  select c.entry_id, e.collection, c.title, c.category, c.languages, c.city, c.duration_minutes, c.keywords
  from public.darb_ai_catalogue c
  join public.program_library_entries e on e.id = c.entry_id
  where c.approved and c.expires_at > now() and e.updated_at = c.source_updated_at
    and public._program_library_visible(e.id)
  order by c.entry_id limit 200;
$$;
revoke all on function public.darb_ai_catalogue_read() from public, anon, authenticated;
grant execute on function public.darb_ai_catalogue_read() to service_role;
commit;
