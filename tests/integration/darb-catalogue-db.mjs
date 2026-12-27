// Run with DARB_PGLITE_MODULE pointing to a local @electric-sql/pglite entry.
// An in-memory database only; never connects to a hosted project.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

if (!process.env.DARB_PGLITE_MODULE) throw new Error("Set DARB_PGLITE_MODULE to an installed local PGlite module");
const { PGlite } = await import(pathToFileURL(process.env.DARB_PGLITE_MODULE).href);
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.program_library_entries (
    id uuid primary key, collection text not null, is_published boolean not null,
    updated_at timestamptz not null, email text, mobile text, notes text
  );
  create function public._program_library_visible(uuid) returns boolean
    language sql stable as 'select is_published from public.program_library_entries where id = $1';
`);
await db.exec(await readFile("supabase/sql/migrations/0044_darb_ai_catalogue.up.sql", "utf8"));
await db.exec(`
  insert into public.program_library_entries values
    ('00000000-0000-0000-0000-000000000001','films',true,'2026-01-01','private@example.com','123456789','private note'),
    ('00000000-0000-0000-0000-000000000002','films',false,'2026-01-01',null,null,null),
    ('00000000-0000-0000-0000-000000000003','films',true,'2026-01-01',null,null,null),
    ('00000000-0000-0000-0000-000000000004','films',true,'2026-01-01',null,null,null),
    ('00000000-0000-0000-0000-000000000005','films',true,'2026-01-02',null,null,null);
  insert into public.darb_ai_catalogue(entry_id,approved,source_updated_at,expires_at,title) values
    ('00000000-0000-0000-0000-000000000001',true,'2026-01-01','2099-01-01','Approved'),
    ('00000000-0000-0000-0000-000000000002',true,'2026-01-01','2099-01-01','Unpublished'),
    ('00000000-0000-0000-0000-000000000003',false,'2026-01-01','2099-01-01','Unapproved'),
    ('00000000-0000-0000-0000-000000000004',true,'2026-01-01','2000-01-01','Expired'),
    ('00000000-0000-0000-0000-000000000005',true,'2026-01-01','2099-01-01','Changed');
`);
const { rows } = await db.query("select * from public.darb_ai_catalogue_read()");
assert.equal(rows.length, 1);
assert.equal(rows[0].title, "Approved");
assert.doesNotMatch(JSON.stringify(rows), /private|123456789|email|mobile|notes/);
const grants = await db.query("select has_function_privilege('anon','public.darb_ai_catalogue_read()','execute') anon, has_function_privilege('authenticated','public.darb_ai_catalogue_read()','execute') authenticated, has_function_privilege('service_role','public.darb_ai_catalogue_read()','execute') service");
assert.deepEqual(grants.rows[0], { anon: false, authenticated: false, service: true });
const tables = await db.query("select has_table_privilege('anon','public.darb_ai_catalogue','select') anon, has_table_privilege('authenticated','public.darb_ai_catalogue','select') authenticated");
assert.deepEqual(tables.rows[0], { anon: false, authenticated: false });
await db.exec("update public.program_library_entries set is_published = false where id = '00000000-0000-0000-0000-000000000001'");
assert.equal((await db.query("select * from public.darb_ai_catalogue_read()")).rows.length, 0);
await db.exec(await readFile("supabase/sql/migrations/0044_darb_ai_catalogue.down.sql", "utf8"));
assert.equal((await db.query("select to_regclass('public.darb_ai_catalogue') as name")).rows[0].name, null);
await db.close();
console.log("PASS: approval, publication, withdrawal, expiry, stale source, private fields, function grants and rollback");
