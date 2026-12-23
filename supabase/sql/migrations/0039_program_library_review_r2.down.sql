-- 0039_program_library_review_r2.down.sql
-- PL1 (Program Library) · 2026-12-21
--
-- Reverses 0039: puts back the 0037/0038 definitions EXACTLY (every block
-- below between the "verbatim" markers was copied from those files by line
-- range, not retyped), puts is_admin() back as 0003 wrote it (roster only,
-- reversing owner decision D-PL1-d), gives service_role its table privileges
-- back, drops the functions 0039 added, and drops its columns.
--
-- ⚠️ Rolling back brings back the round-2 defects 0039 fixed: an admin who
-- is not approved can use every admin screen (and approve themselves) and
-- manage the library again, uploads register before the save, and approved
-- members regain their Storage read policy. Only roll back to unwind a bad
-- deploy, and only together with the app.
--
-- Rollback order: revert the APP first (the 0039 app calls the 6-argument
-- save, the attestation and the service-only file read, and fails closed
-- without them), then 0040's down if 0040 is applied (this file refuses to
-- run while it is: 0040's stamp trigger reads columns dropped here), then run this, then 0038's down and 0037's down if those
-- are being unwound too. Rehearse on TEST first (WORKFLOW.md §14).
--
-- Data: file rows keep working (they lose only their object identity
-- columns). Staged uploads lose their seal and become plain pending uploads,
-- which the 24-hour stale claim releases.

begin;

-- 0040 builds on this migration: its down must run first (review round 3).
do $pre$
begin
  if to_regprocedure('public._program_library_file_attest()') is not null
     or to_regprocedure('public.program_library_object_releasable(text)') is not null then
    raise exception '0039 down: 0040 is still applied; run 0040_program_library_review_r3.down.sql first';
  end if;
end
$pre$;

-- =============================================================================
-- 1. What 0039 added that nothing restored below needs.
-- =============================================================================
drop function if exists public.program_library_seal_upload(uuid, uuid);
drop function if exists public.program_library_accept_upload(uuid, uuid);
drop function if exists public.program_library_file_for_user(uuid, uuid, text);
drop function if exists public.program_library_file_allowed(uuid, text);
drop function if exists public.admin_remaining_program_library_uploads(uuid[]);
drop function if exists public.admin_save_program_library_entry(uuid, text, jsonb, text, text[], uuid[]);

-- 0039 dropped the member read; the verbatim block below creates it again.
drop function if exists public.get_program_library_file(uuid, text);

-- ===================== verbatim from 0037 (begins) ===========================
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
-- ===================== verbatim from 0037 (ends) =============================

-- ===================== verbatim from 0038 (begins) ===========================
create or replace function public.admin_get_program_library_upload(p_upload_id uuid)
returns table (storage_path text, role text, file_ext text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select u.storage_path, u.role, u.file_ext
    from public.program_library_uploads u
    where u.id = p_upload_id;
end;
$$;
revoke execute on function public.admin_get_program_library_upload(uuid) from public, anon;
grant execute on function public.admin_get_program_library_upload(uuid) to authenticated;
-- ===================== verbatim from 0038 (ends) =============================

-- ===================== verbatim from 0003 (begins) ===========================
-- True when the caller is an HQ admin.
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
  );
$$;

revoke execute on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;
-- ===================== verbatim from 0003 (ends) =============================

-- =============================================================================
-- 2. The approved-admin gate and its helpers. No policy references them now
--    (the policies above were recreated with is_admin()), so they can go.
-- =============================================================================
drop function if exists public.program_library_is_admin();
drop function if exists public._program_library_user_is_admin(uuid);
drop function if exists public._program_library_user_is_approved(uuid);

-- =============================================================================
-- 3. The table privileges service_role had before 0039 (Supabase's default
--    privileges gave it ALL when 0037 created the tables: arwdDxtm on PG17).
-- =============================================================================
grant all on table public.program_library_categories to service_role;
grant all on table public.program_library_entries    to service_role;
grant all on table public.program_library_files      to service_role;
grant all on table public.program_library_uploads    to service_role;

-- =============================================================================
-- 4. Object identity columns.
-- =============================================================================
alter table public.program_library_uploads
  drop constraint if exists program_library_uploads_attest_order;
alter table public.program_library_uploads
  drop column if exists sealed_at,
  drop column if exists object_id,
  drop column if exists object_version,
  drop column if exists verified_at;
alter table public.program_library_files
  drop column if exists object_id,
  drop column if exists object_version;

-- =============================================================================
-- 5. Post-conditions: the 0003/0037/0038 shape is back.
-- =============================================================================
do $check$
declare
  n integer;
begin
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'program\_library\_%';
  if n <> 5 then raise exception '0039 down: expected the 5 program_library storage policies of 0037, found %', n; end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'get_program_library_file'
    and pg_get_function_result(p.oid) ~ 'storage_path';
  if n <> 1 then raise exception '0039 down: get_program_library_file is not the 0037 shape'; end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'admin_save_program_library_entry';
  if n <> 1 then raise exception '0039 down: expected exactly one admin_save_program_library_entry, found %', n; end if;
  if to_regprocedure('public.admin_save_program_library_entry(uuid, text, jsonb, text, text[])') is null then
    raise exception '0039 down: the 5-argument save of 0037 is missing';
  end if;
  if to_regprocedure('public.admin_finish_program_library_upload(uuid)') is null
     or to_regprocedure('public.program_library_object_visible(text)') is null
     or to_regprocedure('public.admin_get_program_library_upload(uuid)') is null then
    raise exception '0039 down: a 0037/0038 function is missing';
  end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public'
    and p.proname in ('program_library_is_admin', '_program_library_user_is_admin', '_program_library_user_is_approved',
                      'program_library_file_for_user', 'program_library_seal_upload', 'program_library_accept_upload',
                      'program_library_file_allowed', 'admin_remaining_program_library_uploads');
  if n <> 0 then raise exception '0039 down: % function(s) added by 0039 remain', n; end if;

  select count(*) into n from information_schema.columns
  where table_schema = 'public'
    and table_name in ('program_library_uploads', 'program_library_files')
    and column_name in ('sealed_at', 'object_id', 'object_version', 'verified_at');
  if n <> 0 then raise exception '0039 down: % object identity column(s) remain', n; end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname like '%program\_library%' and p.prosecdef
    and has_function_privilege('anon', p.oid, 'EXECUTE');
  if n <> 0 then raise exception '0039 down: % program_library definer functions are anon-executable', n; end if;

  if (select p.prosrc from pg_proc p where p.oid = 'public.is_admin()'::regprocedure) ~ 'is_approved' then
    raise exception '0039 down: is_admin() still asks for approval';
  end if;

  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relname like 'program\_library\_%' and c.relkind = 'r'
    and has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE');
  if n <> 4 then raise exception '0039 down: service_role table privileges restored on only % of 4 tables', n; end if;

  raise notice '0039 down OK — the 0003/0037/0038 definitions, policies, grants and columns are back';
end
$check$;

commit;
