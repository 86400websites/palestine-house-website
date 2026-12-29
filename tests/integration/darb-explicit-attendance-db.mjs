// Isolated PGlite fixture; never connects to Supabase.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
if (!process.env.DARB_PGLITE_MODULE) throw new Error("Set DARB_PGLITE_MODULE to a local PGlite entry point");
const { PGlite } = await import(pathToFileURL(process.env.DARB_PGLITE_MODULE).href);
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.planning_events(id uuid primary key, owner_id uuid, status text, version integer, expected_attendance integer, field_sources jsonb);
  create table public.planning_ai_turns(id uuid primary key, user_id uuid, event_id uuid, status text);
  create function public._planning_user_approved(uuid) returns boolean language sql as 'select $1 = ''00000000-0000-0000-0000-000000000001''::uuid';
  create function public._planning_owned_event_for(u uuid, e uuid) returns public.planning_events language plpgsql as $$
    declare r public.planning_events; begin select * into r from public.planning_events where id=e and owner_id=u for update;
    if not found then raise exception 'not permitted' using errcode='42501'; end if; return r; end $$;
  create function public._planning_apply_patch(e uuid, p jsonb, s text) returns public.planning_events language plpgsql as $$
    declare r public.planning_events; begin update public.planning_events set expected_attendance=(p->>'expected_attendance')::integer,
    field_sources=jsonb_set(field_sources,'{expected_attendance}',to_jsonb(s)), version=version+1 where id=e returning * into r; return r; end $$;
  insert into public.planning_events values ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','draft',1,50,'{"expected_attendance":"conversation"}');
  insert into public.planning_ai_turns values ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','pending');
`);
await db.exec(await readFile("supabase/sql/migrations/0045_darb_explicit_attendance.up.sql", "utf8"));
const args = ["00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000020"];
const call = (version, n, change = false) => db.query("select public.planning_server_save_explicit_attendance($1,$2,$3,$4,$5) as saved", [...args, version, n, change]);
assert.equal((await call(1, 100)).rows[0].saved, true);
assert.equal((await call(2, 100)).rows[0].saved, false);
await assert.rejects(() => call(1, 120));
await db.exec("update public.planning_events set field_sources = '{\"expected_attendance\":\"manual\"}'::jsonb");
assert.equal((await call(2, 120)).rows[0].saved, false);
assert.equal((await db.query("select expected_attendance from public.planning_events")).rows[0].expected_attendance, 100);
assert.equal((await call(2, 120, true)).rows[0].saved, true);
assert.equal((await db.query("select expected_attendance from public.planning_events")).rows[0].expected_attendance, 120);
const grants = (await db.query("select has_function_privilege('authenticated','public.planning_server_save_explicit_attendance(uuid,uuid,integer,integer,boolean)','execute') as client, has_function_privilege('service_role','public.planning_server_save_explicit_attendance(uuid,uuid,integer,integer,boolean)','execute') as server")).rows[0];
assert.deepEqual(grants, { client: false, server: true });
await db.exec(await readFile("supabase/sql/migrations/0045_darb_explicit_attendance.down.sql", "utf8"));
await db.close();
console.log("PASS: correction, idempotence, stale version, manual fact guard, grants and rollback");
