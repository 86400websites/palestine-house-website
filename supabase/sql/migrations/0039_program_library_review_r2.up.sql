-- 0039_program_library_review_r2.up.sql
-- PL1 (Program Library) · 2026-12-21 · independent review round 2 (Codex)
--
-- WHY THIS EXISTS
-- ---------------
-- Codex's second review of PL1 found four defects in what 0037/0038 built
-- (the fifth was in a verification script). A design critique of the fix
-- found more around them. This migration fixes them in the database. 0037 and
-- 0038 are applied on TEST, so they are not edited; everything they defined
-- that changes is restated here, and 0039's down puts their text back.
--
--  F1  An account on the admin roster that is NOT approved could manage the
--      library, and (critique) could approve ITSELF on /admin/approvals and
--      so pass any approval check. Owner decision D-PL1-d: is_admin() now
--      means "on the roster AND approved", everywhere. The library also asks
--      program_library_is_admin() (the same two questions, stated in full).
--  F2  Finishing an upload registered the file at once, before the entry was
--      saved. Now an upload is only STAGED (sealed, checked, accepted), and
--      admin_save_program_library_entry() registers every staged upload, the
--      removals, the fields and draft/published in ONE transaction.
--      admin_finish_program_library_upload() is dropped.
--  F3  Approved members could read a raw storage path and sign their own
--      long-lived links. Now members hold NO Storage policy on the bucket;
--      their session asks program_library_file_allowed() (a yes/no, no
--      metadata), and the path comes from a SERVICE-ONLY function the server
--      calls after that yes (owner decision D-PL1-c, below).
--  F4  An admin session could finish an upload without the server's content
--      check. Now only the service role can seal and accept an upload, and
--      the save registers only accepted uploads whose object is still the
--      very one that was sealed and checked.
--
-- OWNER DECISION D-PL1-c (2026-12-21): the Supabase secret key is used,
-- narrowly, by the Program Library file routes (to resolve and sign ONE file
-- for 60 seconds after the caller's own session said yes) and by the upload
-- attestation (an admin operation). The three service-only functions below
-- are granted to service_role ONLY, and service_role loses its direct table
-- privileges on the library's four tables, so the key reaches library data
-- through those three hardened functions and nothing else.
--
-- OBJECT IDENTITY IS THE INTEGRITY CONTROL. A signed upload token is a bearer
-- credential: Storage checks the insert policy when the token is MINTED, then
-- accepts uploads made with it, without RLS, until it expires (critique,
-- confirmed in Storage's source). So "the policy closes the path" holds for
-- session writes only. What holds for every write is this: an upload is
-- bound to the exact Storage object it was checked as (storage.objects.id +
-- version of the current row; every write mints a new version, and a delete
-- and re-upload a new id). The binding is recorded at seal, re-checked at
-- accept and at save, stored on the file row, and re-checked every time the
-- file is served. Bytes nobody checked are never registered and never served.
--
-- CLASSIFICATION: ALTERS PL1 OBJECTS (0037/0038) AND public.is_admin() (0003,
-- D-PL1-d). Nothing else changes: is_approved(), the toolkit, the `resources`
-- bucket and its policies, every other table. Apply AFTER 0037 and 0038, in
-- the same sitting (DEPLOYMENT.md).
--
-- HARDENING (unchanged rules): every function is SECURITY DEFINER with
-- `set search_path = ''` and fully qualified names; `revoke ... from public,
-- anon` (plus `authenticated` for service-only and internal functions) before
-- any grant. A re-created function gets the schema's default EXECUTE grants
-- back, so every one is revoked again here.

begin;

-- =============================================================================
-- 0. is_admin(): on the admin roster AND approved (owner decision D-PL1-d).
--    CREATE OR REPLACE keeps its grants (authenticated + service_role, as 0003
--    left them). Every admin RPC, page and policy that asks is_admin() now
--    refuses an unapproved roster member, so nobody can use an admin screen to
--    approve themselves. Production had 3 admins, all approved, when this was
--    written.
-- =============================================================================
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.admins a
    where a.user_id = auth.uid()
  ) and public.is_approved();
$$;

-- =============================================================================
-- 1. The library's own admin gate, and the same questions for a user id.
-- =============================================================================

-- Stated in full, so the library stays approval-gated even if is_admin() is
-- ever changed back.
create or replace function public.program_library_is_admin()
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.is_admin() and public.is_approved();
$$;
revoke execute on function public.program_library_is_admin() from public, anon;
grant execute on function public.program_library_is_admin() to authenticated;

-- For a user id the SERVER passes to the service-only functions below
-- (auth.uid() is NULL under the secret key). Internal: no client role.
create or replace function public._program_library_user_is_approved(p_user uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select p_user is not null and exists (
    select 1 from public.profiles p where p.id = p_user and p.is_approved
  );
$$;
revoke execute on function public._program_library_user_is_approved(uuid) from public, anon, authenticated;

create or replace function public._program_library_user_is_admin(p_user uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public._program_library_user_is_approved(p_user)
     and exists (select 1 from public.admins a where a.user_id = p_user);
$$;
revoke execute on function public._program_library_user_is_admin(uuid) from public, anon, authenticated;

-- =============================================================================
-- 2. Object identity on uploads and files.
-- =============================================================================
alter table public.program_library_uploads
  add column if not exists sealed_at      timestamptz,
  add column if not exists object_id      uuid,
  add column if not exists object_version text,
  add column if not exists verified_at    timestamptz;

alter table public.program_library_uploads
  drop constraint if exists program_library_uploads_attest_order;
alter table public.program_library_uploads
  add constraint program_library_uploads_attest_order check (
        (sealed_at is null and object_id is null and object_version is null and verified_at is null)
     or (sealed_at is not null and object_id is not null and object_version is not null)
  );

alter table public.program_library_files
  add column if not exists object_id      uuid,
  add column if not exists object_version text;

-- Rows registered under 0037 (none on TEST or production when this was
-- written) take the identity of the object they point at now. A row whose
-- object is missing makes the NOT NULL below fail: fix it by hand first.
update public.program_library_files f
set object_id = o.id, object_version = o.version
from storage.objects o
where f.object_id is null
  and o.bucket_id = 'program-library'
  and o.name = f.storage_path
  and o.archived_at is null
  and o.is_delete_marker is not true;

alter table public.program_library_files
  alter column object_id set not null,
  alter column object_version set not null;

-- =============================================================================
-- 3. Storage: members lose direct access; admin policies ask for approval.
-- =============================================================================
drop policy if exists "program_library_select_approved" on storage.objects;
drop function if exists public.program_library_object_visible(text);

-- Admin SESSIONS may only write a path the server reserved and has not yet
-- sealed. (A signed upload token bypasses this once minted; see the header.)
create or replace function public.program_library_upload_expected(p_name text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select public.program_library_is_admin() and exists (
    select 1 from public.program_library_uploads u
    where u.storage_path = p_name and u.sealed_at is null
  );
$$;
revoke execute on function public.program_library_upload_expected(text) from public, anon;
grant execute on function public.program_library_upload_expected(text) to authenticated;

drop policy if exists "program_library_select_admin" on storage.objects;
create policy "program_library_select_admin"
  on storage.objects for select to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin());

drop policy if exists "program_library_insert_admin" on storage.objects;
create policy "program_library_insert_admin"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_update_admin" on storage.objects;
create policy "program_library_update_admin"
  on storage.objects for update to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin())
  with check (
    bucket_id = 'program-library'
    and public.program_library_is_admin()
    and public.program_library_upload_expected(name)
  );

drop policy if exists "program_library_delete_admin" on storage.objects;
create policy "program_library_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'program-library' and public.program_library_is_admin());

-- =============================================================================
-- 4. File access: a yes/no under the caller's session; the path service-only.
-- =============================================================================

-- 0037's member read returned the raw path and file metadata (F3).
drop function if exists public.get_program_library_file(uuid, text);

-- May the CALLER have this file? Approved admins: any file (drafts can be
-- checked before publishing). Approved members: the current file of a
-- visible entry. Everyone else: no. Returns nothing but the answer.
create or replace function public.program_library_file_allowed(p_entry_id uuid, p_role text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.program_library_files f
    join public.program_library_entries e on e.id = f.entry_id
    where f.entry_id = p_entry_id
      and f.role = p_role
      and (
        public.program_library_is_admin()
        or (
          public.is_approved()
          and public._program_library_visible(e.id)
          and (f.role not in ('film', 'exhibition') or e.source = 'upload')
          and (f.role <> 'promo' or e.collection in ('films', 'exhibitions'))
        )
      )
  );
$$;
revoke execute on function public.program_library_file_allowed(uuid, text) from public, anon;
grant execute on function public.program_library_file_allowed(uuid, text) to authenticated;

-- SERVICE-ONLY. One file's path and object version, for a user id the server
-- took from a verified session after program_library_file_allowed() said yes
-- under that session. Re-checks the same rule for that user (so an unpublish
-- or a decline between the two calls wins) and that the current Storage
-- object is the one whose bytes were checked. The server signs the URL for
-- that exact version.
create or replace function public.program_library_file_for_user(
  p_user uuid,
  p_entry_id uuid,
  p_role text
)
returns table (storage_path text, object_version text, file_name text, file_ext text, content_type text, byte_size bigint)
language sql
security definer
set search_path = ''
stable
as $$
  select f.storage_path, f.object_version, f.file_name, f.file_ext, f.content_type, f.byte_size
  from public.program_library_files f
  join public.program_library_entries e on e.id = f.entry_id
  join storage.objects o
    on o.bucket_id = 'program-library'
   and o.name = f.storage_path
   and o.id = f.object_id
   and o.version = f.object_version
   and o.archived_at is null
   and o.is_delete_marker is not true
  where f.entry_id = p_entry_id
    and f.role = p_role
    and public._program_library_user_is_approved(p_user)
    and (
      public._program_library_user_is_admin(p_user)
      or (
        public._program_library_visible(e.id)
        and (f.role not in ('film', 'exhibition') or e.source = 'upload')
        and (f.role <> 'promo' or e.collection in ('films', 'exhibitions'))
      )
    );
$$;
revoke execute on function public.program_library_file_for_user(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.program_library_file_for_user(uuid, uuid, text) to service_role;

-- =============================================================================
-- 5. Admin reads, restated with the approved-admin gate.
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
  where public.program_library_is_admin()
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
  where public.program_library_is_admin()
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
  where public.program_library_is_admin() and e.id = p_id;
$$;
revoke execute on function public.admin_get_program_library_entry(uuid) from public, anon;
grant execute on function public.admin_get_program_library_entry(uuid) to authenticated;

-- 0038's reserved-path read: approved admins only, and only while the upload
-- is still open (not yet sealed), so a sealed upload can be neither checked
-- twice nor given a fresh upload token.
create or replace function public.admin_get_program_library_upload(p_upload_id uuid)
returns table (storage_path text, role text, file_ext text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.program_library_is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select u.storage_path, u.role, u.file_ext
    from public.program_library_uploads u
    where u.id = p_upload_id and u.sealed_at is null;
end;
$$;
revoke execute on function public.admin_get_program_library_upload(uuid) from public, anon;
grant execute on function public.admin_get_program_library_upload(uuid) to authenticated;

-- Which of these uploads are still reserved (not yet registered by a save,
-- cancelled or claimed)? Lets the editor tell a save that committed but lost
-- its response (none remain) from one that never ran (all remain).
create or replace function public.admin_remaining_program_library_uploads(p_upload_ids uuid[])
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.program_library_is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if cardinality(p_upload_ids) > 4 then
    raise exception 'too many uploads' using errcode = '22023';
  end if;
  return query
    select u.id
    from public.program_library_uploads u
    where u.id = any (coalesce(p_upload_ids, array[]::uuid[]));
end;
$$;
revoke execute on function public.admin_remaining_program_library_uploads(uuid[]) from public, anon;
grant execute on function public.admin_remaining_program_library_uploads(uuid[]) to authenticated;

-- =============================================================================
-- 6. Admin writes, restated with the approved-admin gate.
-- =============================================================================

-- The finish function registered files outside the entry's save (F2) and
-- could be called without the server's content check (F4).
drop function if exists public.admin_finish_program_library_upload(uuid);

-- Create or update an entry, register its staged uploads, drop the files it
-- no longer needs and set draft/published — in ONE transaction, so a refused
-- publish or any bad upload leaves nothing half done.
--
--   p_id          NULL to create (the entry is born a draft)
--   p_collection  required on create; on update it must match (immutable)
--   p_fields      the editor's values (the server action zod-validates them
--                 first; the CHECKs are the backstop)
--   p_status      'draft' | 'published'
--   p_remove      file roles the admin removed ('cover', 'promo', 'film',
--                 'exhibition'); a switch to a link source removes the
--                 uploaded film/exhibition file automatically
--   p_uploads     staged uploads to register: each must belong to this
--                 entry, be ACCEPTED (only the service role can accept), and
--                 its Storage object must still be the one that was sealed.
--                 A staged upload for a role being removed is refused.
--
-- Returns the entry id and the storage paths whose rows were deleted or
-- replaced, for the server to remove AFTER this commits.
drop function if exists public.admin_save_program_library_entry(uuid, text, jsonb, text, text[]);
-- (and its own earlier self, so a re-run on TEST is clean)
drop function if exists public.admin_save_program_library_entry(uuid, text, jsonb, text, text[], uuid[]);
create function public.admin_save_program_library_entry(
  p_id uuid,
  p_collection text,
  p_fields jsonb,
  p_status text,
  p_remove text[],
  p_uploads uuid[]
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
  v_uploads    uuid[] := coalesce(p_uploads, array[]::uuid[]);
  v_roles      text[] := array[]::text[];
  v_found      integer := 0;
  v_old        text;
  u            public.program_library_uploads%rowtype;
begin
  if not public.program_library_is_admin() then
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
  if cardinality(v_uploads) > 4
     or array_position(v_uploads, null) is not null
     or (select count(distinct x) from unnest(v_uploads) x) <> cardinality(v_uploads) then
    raise exception 'upload not ready: invalid list' using errcode = '22023';
  end if;

  if v_id is null then
    if cardinality(v_uploads) > 0 then
      -- An upload is reserved against an existing entry; a new one has none.
      raise exception 'upload not ready: no entry' using errcode = '22023';
    end if;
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

  -- Files the entry no longer needs: what the admin removed, plus the
  -- uploaded film/exhibition when the source is now a link (or unset).
  if not v_contact and v_source is distinct from 'upload' then
    v_remove := v_remove || array['film', 'exhibition'];
  end if;
  if v_contact then
    v_remove := v_remove || array['promo', 'film', 'exhibition'];
  end if;

  -- Every staged upload is checked before the entry or its files change
  -- (any refusal rolls the whole call back, the category insert above too).
  for u in
    select x.* from public.program_library_uploads x
    where x.id = any (v_uploads)
    order by x.id
    for update
  loop
    v_found := v_found + 1;
    if u.entry_id is distinct from v_id then
      raise exception 'upload not ready: other entry' using errcode = '22023';
    end if;
    if u.verified_at is null or u.sealed_at is null or u.object_id is null or u.object_version is null then
      raise exception 'upload not ready: not accepted' using errcode = '22023';
    end if;
    if u.role = any (v_remove) then
      raise exception 'upload not ready: role removed' using errcode = '22023';
    end if;
    if u.role = any (v_roles) then
      raise exception 'upload not ready: duplicate role' using errcode = '22023';
    end if;
    v_roles := v_roles || u.role;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'program-library'
        and o.name = u.storage_path
        and o.id = u.object_id
        and o.version = u.object_version
        and o.archived_at is null
        and o.is_delete_marker is not true
        and (o.metadata ->> 'size')::bigint = u.byte_size
    ) then
      raise exception 'upload not ready: object changed' using errcode = '22023';
    end if;
  end loop;
  if v_found <> cardinality(v_uploads) then
    raise exception 'upload not ready: unknown' using errcode = '22023';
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

  with gone as (
    delete from public.program_library_files f
    where f.entry_id = v_id and f.role = any (v_remove)
    returning f.storage_path
  )
  select coalesce(array_agg(gone.storage_path), array[]::text[]) into v_paths from gone;

  -- Register the staged uploads: a new file row, or the existing row
  -- repointed (its old object is returned for deletion after commit).
  for u in
    select x.* from public.program_library_uploads x
    where x.id = any (v_uploads)
    order by x.id
  loop
    v_old := null;
    select f.storage_path into v_old
    from public.program_library_files f
    where f.entry_id = v_id and f.role = u.role
    for update;

    if v_old is null then
      insert into public.program_library_files
        (entry_id, role, storage_path, file_name, file_ext, content_type, byte_size,
         object_id, object_version, created_by)
      values (v_id, u.role, u.storage_path, u.file_name, u.file_ext, u.content_type, u.byte_size,
              u.object_id, u.object_version, v_uid);
    else
      v_paths := v_paths || v_old;
      update public.program_library_files f set
        id             = gen_random_uuid(),
        storage_path   = u.storage_path,
        file_name      = u.file_name,
        file_ext       = u.file_ext,
        content_type   = u.content_type,
        byte_size      = u.byte_size,
        object_id      = u.object_id,
        object_version = u.object_version,
        created_at     = now(),
        created_by     = v_uid
      where f.entry_id = v_id and f.role = u.role;
    end if;

    delete from public.program_library_uploads x where x.id = u.id;
  end loop;

  v_publish := p_status = 'published';
  if v_publish then
    v_issue := public._program_library_publish_issue(v_id);
    if v_issue is not null then
      -- The whole save rolls back: no field change, no file row removed or
      -- registered, every staged upload still staged.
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
revoke execute on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[], uuid[]) from public, anon;
grant execute on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[], uuid[]) to authenticated;
comment on function public.admin_save_program_library_entry(uuid, text, jsonb, text, text[], uuid[]) is
  'PL1: create/update a Program Library entry, register its accepted staged uploads, drop removed files and set draft/published, in one transaction. Approved admins only. Returns replaced/removed storage paths for the server to delete after commit.';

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
  if not public.program_library_is_admin() then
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
  if not public.program_library_is_admin() then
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

-- Abandon one upload (open, sealed or accepted, never a registered file: the
-- save deletes the reservation when it registers). Returns its path so the
-- server can remove any bytes that did arrive, or NULL when the reservation
-- was already gone.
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
  if not public.program_library_is_admin() then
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

-- Housekeeping, run before every new upload. Returns paths for the server to
-- remove:
--   - open reservations older than 24 hours (the resumable upload URL's own
--     lifetime), as before;
--   - STAGED uploads 24 hours after they were sealed/accepted, never earlier:
--     a long film is often more than a day old by the time it is accepted,
--     and must survive until its own save (critique);
--   - up to 100 ORPHANED objects older than 24 hours: in the bucket, with no
--     file row and no reservation. Best-effort deletes and replayed upload
--     tokens can leave them; nothing reaches them, but films are large.
-- A registered file always has a file row, so it is never returned here.
create or replace function public.admin_claim_stale_program_library_uploads()
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.program_library_is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    with stale as (
      delete from public.program_library_uploads u
      where (u.sealed_at is null and u.created_at < now() - interval '24 hours')
         or (u.sealed_at is not null
             and coalesce(u.verified_at, u.sealed_at) < now() - interval '24 hours')
      returning u.storage_path
    ),
    orphans as (
      select o.name as storage_path
      from storage.objects o
      where o.bucket_id = 'program-library'
        and o.archived_at is null
        and o.created_at < now() - interval '24 hours'
        and not exists (select 1 from public.program_library_files f where f.storage_path = o.name)
        and not exists (select 1 from public.program_library_uploads x where x.storage_path = o.name)
      order by o.created_at
      limit 100
    )
    select s.storage_path from stale s
    union
    select r.storage_path from orphans r;
end;
$$;
revoke execute on function public.admin_claim_stale_program_library_uploads() from public, anon;
grant execute on function public.admin_claim_stale_program_library_uploads() to authenticated;

-- =============================================================================
-- 7. Upload attestation — SERVICE-ONLY (F4).
-- =============================================================================

-- Seal: the object exists at the reserved path with the reserved size and a
-- version; record its identity, and close the path to further admin-session
-- writes (program_library_upload_expected requires sealed_at IS NULL).
create or replace function public.program_library_seal_upload(p_upload_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  u         public.program_library_uploads%rowtype;
  v_obj     uuid;
  v_version text;
  v_size    bigint;
begin
  if not public._program_library_user_is_admin(p_actor) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into u from public.program_library_uploads x where x.id = p_upload_id for update;
  if not found then
    raise exception 'unknown upload' using errcode = 'P0002';
  end if;
  if u.sealed_at is not null then
    raise exception 'upload already sealed' using errcode = '22023';
  end if;

  select o.id, o.version, (o.metadata ->> 'size')::bigint
    into v_obj, v_version, v_size
  from storage.objects o
  where o.bucket_id = 'program-library'
    and o.name = u.storage_path
    and o.archived_at is null
    and o.is_delete_marker is not true;
  if v_obj is null then
    raise exception 'upload not found' using errcode = '22023';
  end if;
  if v_version is null then
    -- Every Storage write sets a version; without one, a later overwrite
    -- could not be told apart.
    raise exception 'upload has no version' using errcode = '22023';
  end if;
  if v_size is distinct from u.byte_size then
    raise exception 'upload size mismatch' using errcode = '22023';
  end if;

  update public.program_library_uploads x set
    sealed_at      = now(),
    object_id      = v_obj,
    object_version = v_version
  where x.id = u.id;
end;
$$;
revoke execute on function public.program_library_seal_upload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.program_library_seal_upload(uuid, uuid) to service_role;

-- Accept: the server checked the sealed bytes, and the object is still the
-- one that was sealed. Only an accepted upload can be saved.
create or replace function public.program_library_accept_upload(p_upload_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  u public.program_library_uploads%rowtype;
begin
  if not public._program_library_user_is_admin(p_actor) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into u from public.program_library_uploads x where x.id = p_upload_id for update;
  if not found then
    raise exception 'unknown upload' using errcode = 'P0002';
  end if;
  if u.sealed_at is null or u.object_id is null or u.object_version is null then
    raise exception 'upload not sealed' using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'program-library'
      and o.name = u.storage_path
      and o.id = u.object_id
      and o.version = u.object_version
      and o.archived_at is null
      and o.is_delete_marker is not true
      and (o.metadata ->> 'size')::bigint = u.byte_size
  ) then
    raise exception 'upload changed' using errcode = '22023';
  end if;
  update public.program_library_uploads x set verified_at = coalesce(x.verified_at, now())
  where x.id = u.id;
end;
$$;
revoke execute on function public.program_library_accept_upload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.program_library_accept_upload(uuid, uuid) to service_role;

-- =============================================================================
-- 8. The secret key reaches library data only through the three functions
--    above: service_role loses its direct table privileges (the definers run
--    as their owner and are unaffected). 0039's down grants them back.
-- =============================================================================
revoke all on table public.program_library_categories from service_role;
revoke all on table public.program_library_entries    from service_role;
revoke all on table public.program_library_files      from service_role;
revoke all on table public.program_library_uploads    from service_role;

-- =============================================================================
-- 9. Post-conditions: the rules this file promises, checked before commit.
-- =============================================================================
do $check$
declare
  n integer;
  v text;
begin
  -- D-PL1-d: is_admin() asks for approval too.
  select p.prosrc into v from pg_proc p where p.oid = 'public.is_admin()'::regprocedure;
  if v !~ 'public\.is_approved\(\)' then raise exception '0039: is_admin() does not require approval'; end if;

  -- No member policy, four admin policies, each asking the approved-admin gate.
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%';
  if n <> 4 then raise exception '0039: expected 4 program_library storage policies, found %', n; end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%'
    and (coalesce(qual, '') || coalesce(with_check, '')) !~ 'program_library_is_admin';
  if n <> 0 then raise exception '0039: % program_library storage policies lack the approved-admin gate', n; end if;

  -- No PL1 function asks is_admin() alone (program_library_is_admin itself
  -- is the one place that composes it).
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname like '%program\_library%'
    and p.proname <> 'program_library_is_admin'
    and p.prosrc ~ 'public\.is_admin\(\)';
  if n <> 0 then raise exception '0039: % PL1 functions still call is_admin() alone', n; end if;

  -- Service-only functions: service_role only.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('program_library_file_for_user', 'program_library_seal_upload', 'program_library_accept_upload')
    and has_function_privilege('service_role', p.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not has_function_privilege('anon', p.oid, 'EXECUTE');
  if n <> 3 then raise exception '0039: the three service-only functions are not service_role-only (% ok)', n; end if;

  -- Internal helpers: no client role.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('_program_library_user_is_approved', '_program_library_user_is_admin')
    and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'));
  if n <> 0 then raise exception '0039: internal user helpers are client-executable'; end if;

  -- The member's file check answers yes/no only; the old path-returning read,
  -- the finish function and the member object helper are gone.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'program_library_file_allowed'
    and pg_get_function_result(p.oid) = 'boolean'
    and has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not has_function_privilege('anon', p.oid, 'EXECUTE');
  if n <> 1 then raise exception '0039: program_library_file_allowed must return boolean, for authenticated only'; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('get_program_library_file', 'admin_finish_program_library_upload', 'program_library_object_visible');
  if n <> 0 then raise exception '0039: get_program_library_file / admin_finish / object_visible must be dropped'; end if;

  -- Every PL1 definer: search_path pinned, not anon-executable.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname like '%program\_library%' and p.prosecdef
    and (not coalesce('search_path=""' = any (p.proconfig), false)
         or has_function_privilege('anon', p.oid, 'EXECUTE'));
  if n <> 0 then raise exception '0039: % PL1 definers unpinned or anon-executable', n; end if;

  -- service_role, anon and authenticated hold no privilege on the four tables.
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
  join pg_roles r on r.oid = x.grantee
  where s.nspname = 'public' and c.relname like 'program\_library\_%' and c.relkind = 'r'
    and r.rolname in ('service_role', 'anon', 'authenticated');
  if n <> 0 then raise exception '0039: % table privileges remain for service_role/anon/authenticated', n; end if;

  -- Every registered file carries its object identity.
  select count(*) into n from information_schema.columns
  where table_schema = 'public' and table_name = 'program_library_files'
    and column_name in ('object_id', 'object_version') and is_nullable = 'NO';
  if n <> 2 then raise exception '0039: program_library_files.object_id/object_version must be NOT NULL'; end if;

  -- The bucket stays private and unversioned: under versioning, deletes keep
  -- the bytes as archived rows (critique). The column is read dynamically so
  -- this block still runs on a Storage build without it.
  if exists (select 1 from information_schema.columns
             where table_schema = 'storage' and table_name = 'buckets' and column_name = 'versioning_status') then
    execute $q$select count(*) from storage.buckets
               where id = 'program-library' and public = false
                 and coalesce(versioning_status::text, 'DISABLED') = 'DISABLED'$q$ into n;
  else
    select count(*) into n from storage.buckets where id = 'program-library' and public = false;
  end if;
  if n <> 1 then raise exception '0039: the program-library bucket must be private and unversioned'; end if;

  raise notice '0039 OK — is_admin() needs approval; approved-admin gate on every library path; no member storage policy; path and attestation service-only; service_role has no table privilege';
end
$check$;

commit;

-- Verify: supabase/sql/verification/0039_verify_TEST_db_only.sql (role probes,
-- TEST only) and 0039_verify_PROD_safe_readonly.sql (read-only, PROD-safe,
-- checks the library's final shape).
