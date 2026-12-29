// Local verification package smoke test: actual migration SQL, no hosted DB.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
if (!process.env.DARB_PGLITE_MODULE) throw new Error("Set DARB_PGLITE_MODULE");
const { PGlite } = await import(pathToFileURL(process.env.DARB_PGLITE_MODULE).href);
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated;
 create table public.profiles(id uuid primary key references auth.users, is_approved boolean not null);
 create function public.is_approved() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles where id=auth.uid() and is_approved) $$;
 grant execute on function public.is_approved() to authenticated;`);
for (const file of ["0035_event_planning.up.sql", "0036_ai_trust_boundary.up.sql"]) await db.exec(await readFile(`supabase/sql/migrations/${file}`, "utf8"));
await db.exec(`create table public.program_library_entries(id uuid primary key, collection text not null, is_published boolean not null, updated_at timestamptz not null);
 create function public._program_library_visible(p_id uuid) returns boolean language sql stable as $$ select is_published from public.program_library_entries where id=p_id $$;`);
for (const file of ["0044_darb_ai_catalogue.up.sql", "0046_darb_pending_drafts.up.sql", "0048_darb_accepted_resources.up.sql"]) await db.exec(await readFile(`supabase/sql/migrations/${file}`, "utf8"));
const owner = "00000000-0000-4000-8000-000000000001";
await db.exec(`insert into auth.users values ('${owner}'); insert into public.profiles values ('${owner}',true);
 set request.jwt.claim.sub='${owner}'; set role authenticated;`);
const event = (await db.query("select public.planning_create_event($1,$2,$3,$4) as id", ["00000000-0000-4000-8000-000000000100", "Fixture", null, null])).rows[0].id;
await db.query("select * from public.planning_update_event($1,1,$2::jsonb)", [event,JSON.stringify({expected_attendance:100,decisions:[{id:"legacy",text:"Expected attendance: 50 guests",stage:"audience",status:"confirmed"}]})]);
await db.exec("reset role");
const turn = (await db.query("insert into public.planning_ai_turns(user_id,event_id,status,assistant_message_id,finished_at) values ($1,$2,'completed',null,now()) returning id", [owner,event])).rows[0].id;
await db.query("insert into public.planning_pending_drafts(event_id,turn_id,draft,base_plan,base_version) values ($1,$2,$3::jsonb,'{}'::jsonb,2)", [event,turn,JSON.stringify({programme:"Fixture"})]);
await db.query("insert into public.planning_accepted_resources(event_id,resource_id,title,collection,category) values ($1,$2,'[Sample] Film','films','film')", [event,"00000000-0000-4000-8000-000000000010"]);
const pre = await readFile("docs/darb/0047-PREFLIGHT-READONLY.sql", "utf8");
const post = await readFile("docs/darb/0047-POST-MIGRATION-VERIFY.sql", "utf8");
const before = await db.exec(`begin read only;\n${pre}\nrollback;`);
assert.ok(before[1].rows.every((r) => r.present === true), "preflight tables");
assert.ok(before[2].rows.every((r) => r.present === true), "preflight functions");
assert.ok(before[3].rows.every((r) => r.present === true), "preflight columns");
assert.ok(before[4].rows.every((r) => r.present === false), "no 0047 objects");
assert.ok(before[5].rows.every((r) => r.rls_enabled === true), "preflight RLS");
assert.equal(Number(before[9].rows[0].events_with_unclassified_confirmed_decisions),1);
assert.equal(Number(before[9].rows[0].events_with_possible_attendance_mismatch),1);
for (const r of before[7].rows) {
  assert.equal(r.anon_select, false);
  assert.equal(r.authenticated_select, r.name !== "public.darb_ai_catalogue");
  assert.equal(r.authenticated_insert || r.authenticated_update || r.authenticated_delete, false);
}
for (const r of before[8].rows) {
  assert.equal(r.anon_execute, false);
  const serverOnly = r.signature.includes("server_") || r.signature.includes("catalogue_read");
  assert.equal(r.authenticated_execute, !serverOnly, r.signature);
  if (serverOnly) assert.equal(r.service_execute, true, r.signature);
}
await db.exec(await readFile("supabase/sql/migrations/0047_darb_decision_history.up.sql", "utf8"));
const after = await db.exec(`begin read only;\n${post}\nrollback;`);
assert.ok(after[1].rows.every((r) => r.present === true), "postflight tables");
assert.ok(after[2].rows.every((r) => r.present === true), "postflight functions");
assert.equal(after[3].rows[0]?.tgenabled, "O");
for (const r of after[4].rows) {
  assert.equal(r.security_definer, !r.function.includes("planning_attendance_decision_value"), r.function);
  assert.ok(r.configured_settings?.some((s) => /^search_path=(?:""|)$/.test(s)), r.function);
}
assert.ok(after[5].rows.every((r) => r.rls_enabled === true), "postflight RLS");
for (const r of after[7].rows) {
  assert.equal(r.anon_select, false);
  assert.equal(r.authenticated_select, r.name !== "public.darb_ai_catalogue");
  assert.equal(r.authenticated_insert || r.authenticated_update || r.authenticated_delete, false);
}
for (const r of after[8].rows) {
  assert.equal(r.anon_execute, false);
  const restricted = r.signature.includes("server_") || r.signature.includes("catalogue_read") || r.signature.includes("guard_retired") || r.signature.includes("attendance_decision_value");
  assert.equal(r.authenticated_execute, !restricted, r.signature);
}
const counts = (rows) => Object.fromEntries(rows.map((r) => [r.item,Number(r.total)]));
assert.deepEqual(counts(before[10].rows), { events:1, "pending drafts":1, "accepted resources":1 });
assert.deepEqual(counts(after[9].rows), { events:1, "pending drafts":1, "accepted resources":1, "decision history":0 });
await db.exec(await readFile("supabase/sql/migrations/0047_darb_decision_history.down.sql", "utf8"));
await db.close();
console.log("PASS: read-only verification package executes against 0044/0046/0048 then 0047");
