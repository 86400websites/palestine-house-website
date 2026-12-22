-- Darb 0035 preflight. Catalog metadata and optional CLI version IDs only.
with
  required_columns(rel, col, typ) as (values
    ('auth.users', 'id', 'uuid'), ('public.profiles', 'id', 'uuid'),
    ('public.profiles', 'is_approved', 'boolean')
  ),
  missing_columns as (
    select string_agg(rel || '.' || col || ' (' || typ || ')', ', ' order by rel, col) items
    from required_columns r
    where not exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = to_regclass(r.rel) and a.attname = r.col
        and a.attnum > 0 and not a.attisdropped and a.atttypid = to_regtype(r.typ)
    )
  ),
  required_functions(signature, result) as (values
    ('auth.uid()', 'uuid'), ('public.is_approved()', 'boolean'),
    ('public.get_my_profile()', null), ('pg_catalog.gen_random_uuid()', 'uuid')
  ),
  missing_functions as (
    select string_agg(signature, ', ' order by signature) items
    from required_functions r
    where not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure(r.signature) and p.prokind = 'f'
        and (r.result is null or p.prorettype = to_regtype(r.result))
    )
  ),
  expected_tables(name) as (values ('planning_events'), ('planning_messages'),
    ('planning_tasks'), ('planning_user_settings'), ('planning_ai_turns')),
  planning_relations as (
    select c.relname, c.relkind from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname ~ '^_?planning_'
  ),
  planning_routines as (
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' signature
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname ~ '^_?planning_'
  ),
  footprint as (
    select (select count(*) from planning_relations r join expected_tables e on e.name = r.relname
            where r.relkind in ('r','p')) tables,
           (select count(*) from planning_relations) relations,
           (select count(*) from planning_routines) routines
  ),
  history as (
    select case when exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_attribute a on a.attrelid = c.oid
      where c.oid = to_regclass('supabase_migrations.schema_migrations')
        and a.attname = 'version' and a.attnum > 0 and not a.attisdropped
        and has_column_privilege(c.oid, a.attnum, 'SELECT')
    ) then pg_catalog.query_to_xml(
      'select version::text from supabase_migrations.schema_migrations
       where version::text ~ ''^[0-9]{1,20}$''
       order by (version::text = ''0035'') desc, version::text desc limit 8',
      false, false, ''
    ) end as versions
  )
select check_name, status, details
from (
  select 1 n, 'PostgreSQL and public schema' check_name,
         case when current_setting('server_version_num')::int >= 130000
                   and to_regnamespace('public') is not null then 'OK' else 'STOP' end status,
         current_setting('server_version') || ' | 0035 uses PostgreSQL core UUID generation, with no added extension' details
  union all select 2, 'Required identity and approval columns',
    case when items is null then 'OK' else 'STOP' end, coalesce(items, 'auth.users.id; public.profiles.id and is_approved') from missing_columns
  union all select 3, 'Required functions',
    case when items is null then 'OK' else 'STOP' end, coalesce(items, 'auth.uid(), is_approved(), get_my_profile(), gen_random_uuid()') from missing_functions
  union all select 4, 'Supabase roles and user primary key',
    case when (select count(*) from pg_catalog.pg_roles where rolname in ('anon','authenticated')) = 2
      and exists (select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_attribute a on a.attrelid = k.conrelid
                  where k.conrelid = to_regclass('auth.users') and k.contype = 'p' and a.attname = 'id'
                    and k.conkey = array[a.attnum]) then 'OK' else 'STOP' end,
    'anon, authenticated, and auth.users primary key on id'
  union all select 5, 'Existing programming_sessions baseline',
    case when to_regclass('public.programming_sessions') is null then 'REVIEW' else 'OK' end,
    'Used by the post-migration verification only'
  union all select 6, 'Optional CLI migration history',
    case when versions is null then 'UNAVAILABLE' else 'REVIEW' end,
    coalesce(nullif(array_to_string(xpath('/table/row/version/text()', versions), ', '), ''),
      'No visible version entries. SQL Editor history may be absent.') from history
  union all select 7, 'Planning relations / naming conflicts',
    case when relations = 0 then 'CLEAR' else 'REVIEW' end,
    coalesce((select string_agg(relname::text || ' [' || relkind::text || ']', ', ' order by relname) from planning_relations), 'None') from footprint
  union all select 8, 'Planning routines / naming conflicts',
    case when routines = 0 then 'CLEAR' else 'REVIEW' end,
    coalesce((select string_agg(signature, ', ' order by signature) from planning_routines), 'None') from footprint
  union all select 9, '0035 catalog footprint', case
      when tables = 5 and routines = 17 then 'APPEARS PRESENT'
      when relations = 0 and routines = 0 then 'NO OBJECTS FOUND'
      else 'STOP — PARTIAL OR COLLISION' end,
    format('%s of 5 expected tables; %s planning routines. Review the catalog and recorded versions together.', tables, routines)
    from footprint
) checks
order by n;
