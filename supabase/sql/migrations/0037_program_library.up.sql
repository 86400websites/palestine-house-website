-- 0037_program_library.up.sql
-- PL1 (Program Library) · 2026-12-21 · owner-requested
--
-- WHY THIS EXISTS
-- ---------------
-- The Program Library is a curated collection of films, exhibitions and
-- contacts that admins publish and approved members browse under
-- /program/library. It is deliberately INDEPENDENT of the toolkit:
--   - its own tables, so it never touches `resources`, the template predicate,
--     the guide records or the 4 · 22 · 83 proof numbers;
--   - its own private bucket `program-library`, so the existing `resources`
--     storage policies are untouched and a library object can never be signed
--     through the toolkit's published-object rule (or the other way round);
--   - its own RPCs, prefixed program_library, so nothing in 0001–0034 is
--     restated or replaced.
-- `programming_sessions` and `support_requests` are not read, reused or given a
-- caller (SECURITY-CHECKLIST §15 dormant tables).
--
-- NUMBERING (D-PL1-a): `main` ends at 0034, but the unmerged Darb branch holds
-- 0035/0036 and both are applied on TEST. 0037 keeps the TEST database free of
-- two different 0035s. The number carries no other meaning.
--
-- CLASSIFICATION: ADDITIVE. New tables, a new bucket, new functions, new
-- storage policies. Nothing existing is altered or dropped.
--
-- SECURITY MODEL (mirrors 0029; every rule is stated so a reviewer can check it)
-- ------------------------------------------------------------------------------
--  1. RLS on, ZERO policies, on all four tables: default-deny. Table privileges
--     are also revoked from anon and authenticated, so a direct PostgREST read
--     or write fails twice. Every read and write goes through a SECURITY
--     DEFINER function below, each with `set search_path = ''`, fully
--     qualified names, and `revoke ... from public, anon` before its grant
--     (0005/0034: revoking from one of the two alone leaves a grant).
--  2. Members: get_program_library_entries() returns rows only when
--     public.is_approved() AND the entry is VISIBLE (published and complete,
--     see _program_library_visible). A pending, declined or anonymous caller
--     gets zero rows, never an error. No storage path, bucket or uploader id
--     is ever returned to a member.
--  3. Files: get_program_library_file() hands a storage path to the SERVER
--     only (a route handler that mints a 60-second signed URL with the
--     caller's own session client). It re-checks approval and visibility on
--     every call, so unpublishing stops new URLs immediately.
--  4. Draft is a boundary at the BYTE layer too (SECURITY-CHECKLIST §15): the
--     storage SELECT policy for approved members goes through the SECURITY
--     DEFINER helper program_library_object_visible(name). An inline join in a
--     policy would run as the invoker against default-deny tables and grant
--     nothing (the 0029 §6b lesson). The helper self-gates on is_approved(),
--     so calling it directly through /rest/v1/rpc is not an oracle.
--  5. Admin writes: every admin_* function raises 42501 unless is_admin().
--     is_approved alone is never admin. The storage INSERT policy additionally
--     requires the object name to be a PENDING upload the server registered
--     (program_library_upload_expected), so even an admin session cannot drop
--     arbitrary objects into the bucket.
--  6. A published row is provably complete: the table CHECK
--     program_library_entries_published_shape enforces it for every column it
--     can see, and _program_library_publish_issue() adds the one rule a CHECK
--     cannot express (an uploaded film or exhibition needs its file row).
--
-- COMPENSATION CONTRACT (same as 0029 §6c, restated for this bucket)
--   UPLOAD   register a PENDING upload (path computed HERE, never by the
--            browser) → bytes go straight to Storage → finish: the server
--            checks the object and its first bytes, then the file row is
--            written or repointed and the OLD path is returned for deletion.
--            A failed finish cancels the pending row and the server removes
--            the object. A working published file is never removed before its
--            replacement is registered.
--   REMOVE   the row goes first (inside the save), then the object, using the
--            paths the save returns. An orphaned object is inert: nothing
--            signs it, because signing starts from a file row.
--   ABANDON  pending uploads older than 24 hours are claimed by
--            admin_claim_stale_program_library_uploads(), which returns their
--            paths for the server to remove.

begin;

-- =============================================================================
-- 1. Categories — one list per collection, presets seeded, custom ones added by
--    admins from the editor. Unique per collection, case-insensitively.
-- =============================================================================
create table if not exists public.program_library_categories (
  id          uuid primary key default gen_random_uuid(),
  collection  text not null,
  name        text not null,
  name_key    text generated always as (lower(name)) stored,
  sort_order  integer not null default 1000,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  constraint program_library_categories_collection_check
    check (collection in ('films', 'exhibitions', 'artists', 'speakers', 'others')),
  constraint program_library_categories_name_shape
    check (name = btrim(name) and char_length(name) between 1 and 60
           and name !~ '\s{2,}'),
  constraint program_library_categories_unique_name unique (collection, name_key),
  -- The composite key the entries' foreign key points at, so an entry can only
  -- carry a category from its OWN collection.
  constraint program_library_categories_id_collection unique (id, collection)
);
alter table public.program_library_categories enable row level security;

-- =============================================================================
-- 2. Entries — one shared, typed table for the five collections.
-- =============================================================================
create table if not exists public.program_library_entries (
  id               uuid primary key default gen_random_uuid(),
  collection       text not null,
  title            text not null,
  category_id      uuid,
  creator          text,            -- director (films) · curator or source (exhibitions)
  description      text,
  notes            text,            -- screening notes (films) · display notes (exhibitions)
  languages        text,
  city             text,            -- contacts
  duration_minutes integer,         -- films
  panels           integer,         -- uploaded exhibitions
  space_needed     text,            -- uploaded exhibitions
  email            text,            -- contacts
  mobile           text,            -- contacts
  instagram_url    text,
  facebook_url     text,
  youtube_url      text,
  website_url      text,
  source           text,            -- films/exhibitions: 'upload' | 'link'
  external_url     text,            -- the film link or the exhibition website
  is_published     boolean not null default false,
  published_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,

  constraint program_library_entries_collection_check
    check (collection in ('films', 'exhibitions', 'artists', 'speakers', 'others')),
  constraint program_library_entries_category_fk
    foreign key (category_id, collection)
    references public.program_library_categories (id, collection),

  -- Text bounds. Every free-text column is trimmed by the RPC; these are the
  -- backstop, and they keep a hand-written INSERT honest too.
  constraint program_library_entries_title_shape
    check (title = btrim(title) and char_length(title) between 1 and 200),
  constraint program_library_entries_text_bounds check (
        coalesce(char_length(creator), 0)      <= 200
    and coalesce(char_length(description), 0)  <= 2000
    and coalesce(char_length(notes), 0)        <= 2000
    and coalesce(char_length(languages), 0)    <= 200
    and coalesce(char_length(city), 0)         <= 200
    and coalesce(char_length(space_needed), 0) <= 200
    and coalesce(char_length(email), 0)        <= 254
    and coalesce(char_length(mobile), 0)       <= 40
  ),
  constraint program_library_entries_numbers check (
        (duration_minutes is null or duration_minutes between 1 and 9999)
    and (panels is null or panels between 1 and 9999)
  ),

  -- Links: HTTPS only, no credentials in the authority, no whitespace.
  constraint program_library_entries_urls check (
        (external_url  is null or (char_length(external_url)  <= 500 and external_url  ~ '^https://[^\s/?#@]+([/?#]\S*)?$'))
    and (instagram_url is null or (char_length(instagram_url) <= 500 and instagram_url ~ '^https://[^\s/?#@]+([/?#]\S*)?$'))
    and (facebook_url  is null or (char_length(facebook_url)  <= 500 and facebook_url  ~ '^https://[^\s/?#@]+([/?#]\S*)?$'))
    and (youtube_url   is null or (char_length(youtube_url)   <= 500 and youtube_url   ~ '^https://[^\s/?#@]+([/?#]\S*)?$'))
    and (website_url   is null or (char_length(website_url)   <= 500 and website_url   ~ '^https://[^\s/?#@]+([/?#]\S*)?$'))
  ),
  constraint program_library_entries_email_shape check (
    email is null or email ~ '^[^\s@<>?,;:#%&]+@[^\s@<>?,;:#%&]+\.[^\s@<>?,;:#%&]+$'
  ),
  constraint program_library_entries_mobile_shape check (
    mobile is null or (
      mobile ~ '^\+?[0-9 ().-]+$'
      and char_length(regexp_replace(mobile, '[^0-9]', '', 'g')) between 7 and 15
    )
  ),

  -- Which columns each kind may carry. The RPC nulls the others; this makes a
  -- mismatched row impossible however it was written.
  constraint program_library_entries_kind_shape check (
    case
      when collection in ('artists', 'speakers', 'others') then
            source is null and external_url is null and creator is null
        and notes is null and duration_minutes is null and panels is null
        and space_needed is null
      when collection = 'films' then
            city is null and email is null and mobile is null
        and instagram_url is null and facebook_url is null
        and youtube_url is null and website_url is null
        and panels is null and space_needed is null
        and (source is null or source in ('upload', 'link'))
        and (source = 'link' or external_url is null)
      when collection = 'exhibitions' then
            city is null and email is null and mobile is null
        and instagram_url is null and facebook_url is null
        and youtube_url is null and website_url is null
        and duration_minutes is null
        and (source is null or source in ('upload', 'link'))
        and (source = 'link' or external_url is null)
        and (source is distinct from 'link' or (panels is null and space_needed is null))
      else false
    end
  ),

  -- A published row is complete in every way a CHECK can see. The file rule
  -- (source = 'upload' needs its file row) lives in _program_library_visible
  -- and _program_library_publish_issue, because it spans two tables.
  constraint program_library_entries_published_shape check (
    not is_published or (
      category_id is not null
      and published_at is not null
      and case
        when collection in ('artists', 'speakers', 'others') then
          coalesce(email, mobile, instagram_url, facebook_url, youtube_url, website_url) is not null
        else
          creator is not null and source is not null
          and (source <> 'link' or external_url is not null)
      end
    )
  )
);
alter table public.program_library_entries enable row level security;

create index if not exists program_library_entries_listing
  on public.program_library_entries (collection, is_published, created_at);

-- =============================================================================
-- 3. Files — at most one per (entry, role). The path shape is fixed, so no row
--    can name a path outside the entry's own folder.
-- =============================================================================
create table if not exists public.program_library_files (
  id            uuid primary key default gen_random_uuid(),
  entry_id      uuid not null references public.program_library_entries (id) on delete cascade,
  role          text not null,
  storage_path  text not null,
  file_name     text not null,
  file_ext      text not null,
  content_type  text not null,
  byte_size     bigint not null,
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete set null,
  constraint program_library_files_role_check
    check (role in ('cover', 'promo', 'film', 'exhibition')),
  constraint program_library_files_ext_for_role check (
       (role = 'cover'      and file_ext in ('jpg', 'png', 'webp'))
    or (role = 'promo'      and file_ext in ('docx', 'pdf'))
    or (role = 'film'       and file_ext in ('mp4', 'webm', 'mov'))
    or (role = 'exhibition' and file_ext in ('pdf', 'zip'))
  ),
  constraint program_library_files_path_shape check (
    storage_path ~ ('^entries/' || entry_id::text || '/' || role
                    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || file_ext || '$')
  ),
  constraint program_library_files_name_shape
    check (char_length(file_name) between 1 and 200),
  constraint program_library_files_size check (byte_size > 0),
  constraint program_library_files_one_per_role unique (entry_id, role),
  constraint program_library_files_path_unique unique (storage_path)
);
alter table public.program_library_files enable row level security;

-- =============================================================================
-- 4. Pending uploads — a path the server reserved before any byte was sent.
-- =============================================================================
create table if not exists public.program_library_uploads (
  id            uuid primary key default gen_random_uuid(),
  entry_id      uuid not null references public.program_library_entries (id) on delete cascade,
  role          text not null,
  storage_path  text not null,
  file_name     text not null,
  file_ext      text not null,
  content_type  text not null,
  byte_size     bigint not null,
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete set null,
  constraint program_library_uploads_role_check
    check (role in ('cover', 'promo', 'film', 'exhibition')),
  constraint program_library_uploads_path_shape check (
    storage_path ~ ('^entries/' || entry_id::text || '/' || role
                    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || file_ext || '$')
  ),
  constraint program_library_uploads_size check (byte_size > 0),
  constraint program_library_uploads_path_unique unique (storage_path)
);
alter table public.program_library_uploads enable row level security;

-- Belt to the RLS braces: no client role holds a table privilege at all.
revoke all on table public.program_library_categories from anon, authenticated;
revoke all on table public.program_library_entries    from anon, authenticated;
revoke all on table public.program_library_files      from anon, authenticated;
revoke all on table public.program_library_uploads    from anon, authenticated;

-- =============================================================================
-- 5. Preset categories (owner-approved lists, in the approved order).
-- =============================================================================
insert into public.program_library_categories (collection, name, sort_order)
select v.collection, v.name, v.sort_order
from (values
  ('films', 'Animation', 10), ('films', 'Documentary', 20), ('films', 'Drama', 30),
  ('films', 'Short film', 40), ('films', 'Comedy', 50), ('films', 'Family', 60),
  ('exhibitions', 'Heritage', 10), ('exhibitions', 'Food', 20), ('exhibitions', 'Music', 30),
  ('exhibitions', 'Embroidery', 40), ('exhibitions', 'Photography', 50),
  ('exhibitions', 'History', 60), ('exhibitions', 'Architecture', 70),
  ('artists', 'Musician', 10), ('artists', 'Singer', 20), ('artists', 'Band', 30),
  ('artists', 'Visual artist', 40), ('artists', 'Photographer', 50), ('artists', 'Dancer', 60),
  ('artists', 'Actor', 70), ('artists', 'Filmmaker', 80), ('artists', 'Embroiderer', 90),
  ('artists', 'Calligrapher', 100),
  ('speakers', 'Book author', 10), ('speakers', 'Poet', 20), ('speakers', 'Oral history', 30),
  ('speakers', 'Researcher', 40), ('speakers', 'Journalist', 50), ('speakers', 'Educator', 60),
  ('speakers', 'Historian', 70), ('speakers', 'Moderator', 80),
  ('others', 'Organisation', 10), ('others', 'Community arts', 20), ('others', 'Food', 30),
  ('others', 'Embroidery', 40), ('others', 'Venue', 50), ('others', 'Catering', 60),
  ('others', 'Printing', 70), ('others', 'Translation', 80), ('others', 'Technical support', 90)
) as v (collection, name, sort_order)
on conflict (collection, name_key) do nothing;

-- =============================================================================
-- 6. The private bucket.
--    file_size_limit stays NULL: the project's global Storage limit applies
--    (Free plan 50 MB; Pro up to 500 GB, set in Dashboard → Storage →
--    Settings), and a bucket limit above it is rejected. The application
--    enforces its own per-role ceilings (src/lib/program-library/files.ts) and
--    begin_upload re-checks them below.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'program-library', 'program-library', false, null,
  array[
    'image/jpeg', 'image/png', 'image/webp',
    'application/pdf', 'application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'video/mp4', 'video/webm', 'video/quicktime'
  ]
)
on conflict (id) do nothing;

-- Defensive: if a bucket of this name pre-existed, force it private.
update storage.buckets set public = false
where id = 'program-library' and public is distinct from false;

-- =============================================================================
-- 7. Internal helpers (NOT granted to any client role).
-- =============================================================================

-- The member visibility rule, written once. Published, and for an uploaded
-- film or exhibition, its file row exists.
create or replace function public._program_library_visible(p_entry_id uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.program_library_entries e
    where e.id = p_entry_id
      and e.is_published
      and (
        e.collection in ('artists', 'speakers', 'others')
        or e.source = 'link'
        or exists (
          select 1 from public.program_library_files f
          where f.entry_id = e.id
            and f.role = case e.collection when 'films' then 'film' else 'exhibition' end
        )
      )
  );
$$;
revoke execute on function public._program_library_visible(uuid) from public, anon, authenticated;

-- Why an entry cannot be published, or NULL when it can. Stable codes the
-- application maps to sentences.
create or replace function public._program_library_publish_issue(p_entry_id uuid)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select case
    when e.id is null then 'missing'
    when e.category_id is null then 'category'
    when e.collection in ('artists', 'speakers', 'others') then
      case when coalesce(e.email, e.mobile, e.instagram_url, e.facebook_url,
                         e.youtube_url, e.website_url) is null
           then 'contact' end
    when e.creator is null then 'creator'
    when e.source is null then 'source'
    when e.source = 'link' and e.external_url is null then 'link'
    when e.source = 'upload' and not exists (
      select 1 from public.program_library_files f
      where f.entry_id = e.id
        and f.role = case e.collection when 'films' then 'film' else 'exhibition' end
    ) then 'file'
    else null
  end
  from (select p_entry_id as id) k
  left join public.program_library_entries e on e.id = k.id;
$$;
revoke execute on function public._program_library_publish_issue(uuid) from public, anon, authenticated;

-- Normalise one optional text field from the JSON payload: trimmed, inner
-- whitespace runs kept (descriptions have line breaks), empty → NULL.
create or replace function public._program_library_text(p_fields jsonb, p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(coalesce(p_fields ->> p_key, '')), '');
$$;
revoke execute on function public._program_library_text(jsonb, text) from public, anon, authenticated;

-- =============================================================================
-- 8. Storage helpers + policies (bucket 'program-library' only).
-- =============================================================================

-- Approved members may read an object only when it is the CURRENT file of a
-- VISIBLE entry. Self-gated, so calling it directly reveals nothing to a
-- caller who is not approved.
create or replace function public.program_library_object_visible(p_name text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.is_approved() and exists (
    select 1
    from public.program_library_files f
    join public.program_library_entries e on e.id = f.entry_id
    where f.storage_path = p_name
      and public._program_library_visible(e.id)
      and (f.role not in ('film', 'exhibition') or e.source = 'upload')
  );
$$;
revoke execute on function public.program_library_object_visible(text) from public, anon;
grant execute on function public.program_library_object_visible(text) to authenticated;

-- Admins may only write objects at a path the server registered as pending.
create or replace function public.program_library_upload_expected(p_name text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.is_admin() and exists (
    select 1 from public.program_library_uploads u where u.storage_path = p_name
  );
$$;
revoke execute on function public.program_library_upload_expected(text) from public, anon;
grant execute on function public.program_library_upload_expected(text) to authenticated;

drop policy if exists "program_library_select_approved" on storage.objects;
create policy "program_library_select_approved"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'program-library'
    and public.is_approved()
    and public.program_library_object_visible(name)
  );

drop policy if exists "program_library_select_admin" on storage.objects;
create policy "program_library_select_admin"
  on storage.objects for select to authenticated
  using (bucket_id = 'program-library' and public.is_admin());

drop policy if exists "program_library_insert_admin" on storage.objects;
create policy "program_library_insert_admin"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'program-library'
    and public.is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_update_admin" on storage.objects;
create policy "program_library_update_admin"
  on storage.objects for update to authenticated
  using (bucket_id = 'program-library' and public.is_admin())
  with check (
    bucket_id = 'program-library'
    and public.is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'program-library' and public.is_admin());

-- =============================================================================
-- 9. Member reads (approval-gated, published-only, no paths).
-- =============================================================================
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

-- The storage path of ONE file, for the server's signed-URL route only.
-- Approved members: the current file of a visible entry (and an uploaded
-- film/exhibition only while the entry's source is 'upload'). Admins: any file,
-- so drafts can be checked before publishing.
create or replace function public.get_program_library_file(p_entry_id uuid, p_role text)
returns table (storage_path text, file_name text, file_ext text, content_type text, byte_size bigint)
language sql
security definer
set search_path = ''
stable
as $$
  select f.storage_path, f.file_name, f.file_ext, f.content_type, f.byte_size
  from public.program_library_files f
  join public.program_library_entries e on e.id = f.entry_id
  where f.entry_id = p_entry_id
    and f.role = p_role
    and (
      public.is_admin()
      or (
        public.is_approved()
        and public._program_library_visible(e.id)
        and (f.role not in ('film', 'exhibition') or e.source = 'upload')
        and (f.role <> 'promo' or e.collection in ('films', 'exhibitions'))
      )
    );
$$;
revoke execute on function public.get_program_library_file(uuid, text) from public, anon;
grant execute on function public.get_program_library_file(uuid, text) to authenticated;

-- =============================================================================
-- 10. Admin reads.
-- =============================================================================
create or replace function public.admin_list_program_library()
returns table (
  id uuid,
  collection text,
  title text,
  category text,
  creator text,
  city text,
  duration_minutes integer,
  panels integer,
  source text,
  is_published boolean,
  publish_issue text,
  cover_file_id uuid,
  updated_at timestamptz
)
language sql
security definer
set search_path = ''
stable
as $$
  select
    e.id, e.collection, e.title, c.name, e.creator, e.city,
    e.duration_minutes, e.panels, e.source, e.is_published,
    public._program_library_publish_issue(e.id),
    cf.id, e.updated_at
  from public.program_library_entries e
  left join public.program_library_categories c on c.id = e.category_id
  left join public.program_library_files cf on cf.entry_id = e.id and cf.role = 'cover'
  where public.is_admin()
  order by e.collection, e.created_at, e.id;
$$;
revoke execute on function public.admin_list_program_library() from public, anon;
grant execute on function public.admin_list_program_library() to authenticated;

create or replace function public.admin_list_program_library_categories()
returns table (id uuid, collection text, name text, sort_order integer)
language sql
security definer
set search_path = ''
stable
as $$
  select c.id, c.collection, c.name, c.sort_order
  from public.program_library_categories c
  where public.is_admin()
  order by c.collection, c.sort_order, c.name_key;
$$;
revoke execute on function public.admin_list_program_library_categories() from public, anon;
grant execute on function public.admin_list_program_library_categories() to authenticated;

-- One entry with its files' display metadata (never a path).
create or replace function public.admin_get_program_library_entry(p_id uuid)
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
  is_published boolean,
  updated_at timestamptz,
  files jsonb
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
    e.website_url, e.source, e.external_url, e.is_published, e.updated_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'role', f.role, 'name', f.file_name,
        'ext', f.file_ext, 'size', f.byte_size
      ) order by f.role)
      from public.program_library_files f
      where f.entry_id = e.id
    ), '[]'::jsonb)
  from public.program_library_entries e
  left join public.program_library_categories c on c.id = e.category_id
  where public.is_admin() and e.id = p_id;
$$;
revoke execute on function public.admin_get_program_library_entry(uuid) from public, anon;
grant execute on function public.admin_get_program_library_entry(uuid) to authenticated;

-- =============================================================================
-- 11. Admin writes.
-- =============================================================================

-- Create or update an entry, set its status, and drop the files it no longer
-- needs — in ONE transaction, so a refused publish leaves nothing half done.
--
--   p_id          NULL to create (the entry is born a draft)
--   p_collection  required on create; on update it must match (immutable)
--   p_fields      the editor's values (the server action zod-validates them
--                 first; the CHECKs above are the backstop)
--   p_status      'draft' | 'published'
--   p_remove      file roles the admin removed ('cover', 'promo', 'film',
--                 'exhibition'); a switch to a link source removes the
--                 uploaded film/exhibition file automatically
--
-- Returns the entry id and the storage paths whose rows were deleted, for the
-- server to remove AFTER this commits.
create or replace function public.admin_save_program_library_entry(
  p_id uuid,
  p_collection text,
  p_fields jsonb,
  p_status text,
  p_remove text[]
)
returns table (id uuid, removed_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid        uuid := auth.uid();
  v_id         uuid := p_id;
  v_collection text;
  v_contact    boolean;
  v_title      text := public._program_library_text(p_fields, 'title');
  v_cat_name   text := regexp_replace(coalesce(public._program_library_text(p_fields, 'category'), ''), '\s+', ' ', 'g');
  v_cat_id     uuid;
  v_source     text := public._program_library_text(p_fields, 'source');
  v_duration   integer;
  v_panels     integer;
  v_was_live   boolean := false;
  v_publish    boolean;
  v_issue      text;
  v_paths      text[] := array[]::text[];
  v_remove     text[] := coalesce(p_remove, array[]::text[]);
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_status not in ('draft', 'published') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if v_title is null then
    raise exception 'title is required' using errcode = '22023';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'invalid fields' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_remove) r where r not in ('cover', 'promo', 'film', 'exhibition')) then
    raise exception 'invalid file role' using errcode = '22023';
  end if;

  if v_id is null then
    v_collection := p_collection;
    if v_collection is null
       or v_collection not in ('films', 'exhibitions', 'artists', 'speakers', 'others') then
      raise exception 'invalid collection' using errcode = '22023';
    end if;
  else
    select e.collection, e.is_published into v_collection, v_was_live
    from public.program_library_entries e
    where e.id = v_id
    for update;
    if not found then
      raise exception 'unknown entry' using errcode = 'P0002';
    end if;
    if p_collection is not null and p_collection <> v_collection then
      raise exception 'collection is fixed' using errcode = '22023';
    end if;
  end if;

  v_contact := v_collection in ('artists', 'speakers', 'others');

  -- Numbers arrive as JSON numbers or digit strings; anything else is refused.
  begin
    v_duration := nullif(btrim(coalesce(p_fields ->> 'duration_minutes', '')), '')::integer;
    v_panels   := nullif(btrim(coalesce(p_fields ->> 'panels', '')), '')::integer;
  exception when others then
    raise exception 'invalid number' using errcode = '22023';
  end;

  -- Category: snap to an existing one case-insensitively, or create it.
  if v_cat_name <> '' then
    if char_length(v_cat_name) > 60 then
      raise exception 'category too long' using errcode = '22023';
    end if;
    select c.id into v_cat_id
    from public.program_library_categories c
    where c.collection = v_collection and c.name_key = lower(v_cat_name);
    if v_cat_id is null then
      insert into public.program_library_categories (collection, name, created_by)
      values (v_collection, v_cat_name, v_uid)
      on conflict (collection, name_key) do nothing
      returning program_library_categories.id into v_cat_id;
      if v_cat_id is null then
        select c.id into v_cat_id
        from public.program_library_categories c
        where c.collection = v_collection and c.name_key = lower(v_cat_name);
      end if;
    end if;
  end if;

  if v_contact then
    v_source := null;
  elsif v_source is not null and v_source not in ('upload', 'link') then
    raise exception 'invalid source' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.program_library_entries (collection, title, created_by, updated_by)
    values (v_collection, v_title, v_uid, v_uid)
    returning program_library_entries.id into v_id;
  end if;

  update public.program_library_entries e set
    title            = v_title,
    category_id      = v_cat_id,
    description      = public._program_library_text(p_fields, 'description'),
    languages        = public._program_library_text(p_fields, 'languages'),
    creator          = case when v_contact then null else public._program_library_text(p_fields, 'creator') end,
    notes            = case when v_contact then null else public._program_library_text(p_fields, 'notes') end,
    duration_minutes = case when v_collection = 'films' then v_duration end,
    panels           = case when v_collection = 'exhibitions' and v_source is distinct from 'link' then v_panels end,
    space_needed     = case when v_collection = 'exhibitions' and v_source is distinct from 'link'
                            then public._program_library_text(p_fields, 'space_needed') end,
    city             = case when v_contact then public._program_library_text(p_fields, 'city') end,
    email            = case when v_contact then public._program_library_text(p_fields, 'email') end,
    mobile           = case when v_contact then public._program_library_text(p_fields, 'mobile') end,
    instagram_url    = case when v_contact then public._program_library_text(p_fields, 'instagram_url') end,
    facebook_url     = case when v_contact then public._program_library_text(p_fields, 'facebook_url') end,
    youtube_url      = case when v_contact then public._program_library_text(p_fields, 'youtube_url') end,
    website_url      = case when v_contact then public._program_library_text(p_fields, 'website_url') end,
    source           = v_source,
    external_url     = case when v_source = 'link' then public._program_library_text(p_fields, 'external_url') end,
    -- Publish is decided below; never published mid-statement.
    is_published     = false,
    updated_at       = now(),
    updated_by       = v_uid
  where e.id = v_id;

  -- Files the entry no longer needs: what the admin removed, plus the
  -- uploaded film/exhibition when the source is now a link (or unset).
  if not v_contact and v_source is distinct from 'upload' then
    v_remove := v_remove || array['film', 'exhibition'];
  end if;
  if v_contact then
    v_remove := v_remove || array['promo', 'film', 'exhibition'];
  end if;

  with gone as (
    delete from public.program_library_files f
    where f.entry_id = v_id and f.role = any (v_remove)
    returning f.storage_path
  )
  select coalesce(array_agg(gone.storage_path), array[]::text[]) into v_paths from gone;

  v_publish := p_status = 'published';
  if v_publish then
    v_issue := public._program_library_publish_issue(v_id);
    if v_issue is not null then
      -- The whole save rolls back: no field change, no file row removed.
      raise exception 'not ready: %', v_issue using errcode = '22023';
    end if;
    update public.program_library_entries e set
      is_published = true,
      published_at = case when v_was_live then coalesce(e.published_at, now()) else now() end
    where e.id = v_id;
  else
    update public.program_library_entries e set
      is_published = false,
      published_at = null
    where e.id = v_id;
  end if;

  return query select v_id, v_paths;
end;
$$;
revoke execute on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[]) from public, anon;
grant execute on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[]) to authenticated;
comment on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[]) is
  'PL1: create/update a Program Library entry, set draft/published, drop removed files. Admin only. Returns removed storage paths for the server to delete after commit.';

-- Quick Publish / Unpublish from the management table.
create or replace function public.admin_set_program_library_published(p_id uuid, p_published boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_issue text;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform 1 from public.program_library_entries e where e.id = p_id for update;
  if not found then
    raise exception 'unknown entry' using errcode = 'P0002';
  end if;
  if p_published then
    v_issue := public._program_library_publish_issue(p_id);
    if v_issue is not null then
      raise exception 'not ready: %', v_issue using errcode = '22023';
    end if;
    update public.program_library_entries e set
      is_published = true,
      published_at = coalesce(e.published_at, now()),
      updated_at = now(),
      updated_by = auth.uid()
    where e.id = p_id and not e.is_published;
  else
    update public.program_library_entries e set
      is_published = false,
      published_at = null,
      updated_at = now(),
      updated_by = auth.uid()
    where e.id = p_id;
  end if;
end;
$$;
revoke execute on function public.admin_set_program_library_published(uuid, boolean) from public, anon;
grant execute on function public.admin_set_program_library_published(uuid, boolean) to authenticated;

-- Reserve a path for one upload. The path is computed HERE from the entry id,
-- the role and a fresh uuid; the browser never proposes one.
create or replace function public.admin_begin_program_library_upload(
  p_entry_id uuid,
  p_role text,
  p_file_name text,
  p_file_ext text,
  p_byte_size bigint
)
returns table (upload_id uuid, storage_path text, content_type text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_collection text;
  v_ext        text := lower(btrim(coalesce(p_file_ext, '')));
  v_name       text := left(btrim(coalesce(p_file_name, '')), 200);
  v_type       text;
  v_max        bigint;
  v_path       text;
  v_id         uuid;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select e.collection into v_collection
  from public.program_library_entries e where e.id = p_entry_id;
  if v_collection is null then
    raise exception 'unknown entry' using errcode = 'P0002';
  end if;

  -- Which roles each collection may hold.
  if not (
       p_role = 'cover'
    or (p_role = 'promo' and v_collection in ('films', 'exhibitions'))
    or (p_role = 'film' and v_collection = 'films')
    or (p_role = 'exhibition' and v_collection = 'exhibitions')
  ) then
    raise exception 'invalid file role' using errcode = '22023';
  end if;

  v_type := case
    when p_role = 'cover' and v_ext = 'jpg'  then 'image/jpeg'
    when p_role = 'cover' and v_ext = 'png'  then 'image/png'
    when p_role = 'cover' and v_ext = 'webp' then 'image/webp'
    when p_role = 'promo' and v_ext = 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when p_role in ('promo', 'exhibition') and v_ext = 'pdf' then 'application/pdf'
    when p_role = 'exhibition' and v_ext = 'zip' then 'application/zip'
    when p_role = 'film' and v_ext = 'mp4'  then 'video/mp4'
    when p_role = 'film' and v_ext = 'webm' then 'video/webm'
    when p_role = 'film' and v_ext = 'mov'  then 'video/quicktime'
  end;
  if v_type is null then
    raise exception 'invalid file type' using errcode = '22023';
  end if;

  -- The application's ceilings, restated so a hand-made call cannot exceed
  -- them. Keep in step with src/lib/program-library/files.ts.
  v_max := case p_role
    when 'cover'      then 8 * 1000 * 1000::bigint
    when 'promo'      then 50 * 1024 * 1024::bigint
    when 'exhibition' then 2 * 1024 * 1024 * 1024::bigint
    when 'film'       then 50 * 1024 * 1024 * 1024::bigint
  end;
  if p_byte_size is null or p_byte_size <= 0 or p_byte_size > v_max then
    raise exception 'invalid file size' using errcode = '22023';
  end if;
  if v_name = '' then
    raise exception 'invalid file name' using errcode = '22023';
  end if;

  v_path := 'entries/' || p_entry_id::text || '/' || p_role || '/' || gen_random_uuid()::text || '.' || v_ext;

  insert into public.program_library_uploads
    (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_by)
  values (p_entry_id, p_role, v_path, v_name, v_ext, v_type, p_byte_size, auth.uid())
  returning program_library_uploads.id into v_id;

  return query select v_id, v_path, v_type;
end;
$$;
revoke execute on function public.admin_begin_program_library_upload(uuid, text, text, text, bigint) from public, anon;
grant execute on function public.admin_begin_program_library_upload(uuid, text, text, text, bigint) to authenticated;

-- Register a completed upload. The object must exist at the reserved path with
-- exactly the reserved size. Returns the OLD path when a file was replaced.
create or replace function public.admin_finish_program_library_upload(p_upload_id uuid)
returns table (old_path text, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  u      public.program_library_uploads%rowtype;
  v_size bigint;
  v_old  text;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into u from public.program_library_uploads x where x.id = p_upload_id for update;
  if not found then
    raise exception 'unknown upload' using errcode = 'P0002';
  end if;

  select (o.metadata ->> 'size')::bigint into v_size
  from storage.objects o
  where o.bucket_id = 'program-library' and o.name = u.storage_path;
  if v_size is null then
    raise exception 'upload not found' using errcode = '22023';
  end if;
  if v_size <> u.byte_size then
    raise exception 'upload size mismatch' using errcode = '22023';
  end if;

  select f.storage_path into v_old
  from public.program_library_files f
  where f.entry_id = u.entry_id and f.role = u.role
  for update;

  if v_old is null then
    insert into public.program_library_files
      (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size, created_by)
    values (u.entry_id, u.role, u.storage_path, u.file_name, u.file_ext, u.content_type, u.byte_size, auth.uid());
  else
    update public.program_library_files f set
      id           = gen_random_uuid(),
      storage_path = u.storage_path,
      file_name    = u.file_name,
      file_ext     = u.file_ext,
      content_type = u.content_type,
      byte_size    = u.byte_size,
      created_at   = now(),
      created_by   = auth.uid()
    where f.entry_id = u.entry_id and f.role = u.role;
  end if;

  delete from public.program_library_uploads x where x.id = u.id;

  update public.program_library_entries e
  set updated_at = now(), updated_by = auth.uid()
  where e.id = u.entry_id;

  return query select v_old, u.storage_path;
end;
$$;
revoke execute on function public.admin_finish_program_library_upload(uuid) from public, anon;
grant execute on function public.admin_finish_program_library_upload(uuid) to authenticated;

-- Abandon one pending upload. Returns its path so the server can remove any
-- bytes that did arrive.
create or replace function public.admin_cancel_program_library_upload(p_upload_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_path text;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  delete from public.program_library_uploads u
  where u.id = p_upload_id
  returning u.storage_path into v_path;
  return v_path;
end;
$$;
revoke execute on function public.admin_cancel_program_library_upload(uuid) from public, anon;
grant execute on function public.admin_cancel_program_library_upload(uuid) to authenticated;

-- Claim every pending upload older than 24 hours (the TUS upload URL's own
-- lifetime). Returns their paths for the server to remove.
create or replace function public.admin_claim_stale_program_library_uploads()
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    delete from public.program_library_uploads u
    where u.created_at < now() - interval '24 hours'
    returning u.storage_path;
end;
$$;
revoke execute on function public.admin_claim_stale_program_library_uploads() from public, anon;
grant execute on function public.admin_claim_stale_program_library_uploads() to authenticated;

-- Post-conditions: the rules this file promises, checked before commit.
do $check$
declare
  n integer;
begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relname like 'program_library_%' and c.relkind = 'r' and c.relrowsecurity;
  if n <> 4 then raise exception '0037: expected RLS on 4 program_library tables, found %', n; end if;

  select count(*) into n from pg_policies
  where schemaname = 'public' and tablename like 'program_library_%';
  if n <> 0 then raise exception '0037: program_library tables must have zero policies, found %', n; end if;

  select count(*) into n from storage.buckets where id = 'program-library' and public = false;
  if n <> 1 then raise exception '0037: the program-library bucket must exist and be private'; end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname like '%program_library%' and p.prosecdef
    and has_function_privilege('anon', p.oid, 'EXECUTE');
  if n <> 0 then raise exception '0037: % program_library definer functions are anon-executable', n; end if;

  raise notice '0037 OK — 4 tables RLS-on with no policies, private bucket, no anon-executable definer';
end
$check$;

commit;

-- Verify: supabase/sql/verification/0037_verify_TEST_db_only.sql (role probes,
-- TEST only) and 0037_verify_PROD_safe_readonly.sql (read-only, PROD-safe).
