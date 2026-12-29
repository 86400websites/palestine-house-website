// First preserve the original 0046-only reproduction, then verify the proposed
// 0047 correction on the same real schema in an isolated local database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
if (!process.env.DARB_PGLITE_MODULE) throw new Error("Set DARB_PGLITE_MODULE to a local PGlite entry point");
const { PGlite } = await import(pathToFileURL(process.env.DARB_PGLITE_MODULE).href);
const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002", pending = "00000000-0000-4000-8000-000000000003";
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;
  create table public.profiles(id uuid primary key references auth.users, is_approved boolean not null);
  create function public.is_approved() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles where id=auth.uid() and is_approved) $$;
  grant execute on function public.is_approved() to authenticated;
  insert into auth.users values ('${owner}'),('${other}'),('${pending}'); insert into public.profiles values ('${owner}',true),('${other}',true),('${pending}',false);`);
for (const name of ["0035_event_planning.up.sql", "0036_ai_trust_boundary.up.sql", "0046_darb_pending_drafts.up.sql"]) {
  await db.exec(await readFile(`supabase/sql/migrations/${name}`, "utf8"));
}
await db.exec(`set request.jwt.claim.sub='${owner}'; set role authenticated`);
const event = (await db.query("select public.planning_create_event($1,$2,$3,$4) as id", ["00000000-0000-4000-8000-000000000100", "Palestine Food Nights", null, null])).rows[0].id;
const schedule = "Welcome | 30\nDinner | 90\nStories | 60";
const initial = { expected_attendance: 50, budget_amount: 1500, currency: "GBP", plan: {event_day:schedule}, decisions: [{ id: "old", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed" }] };
await db.query("select * from public.planning_update_event($1,1,$2::jsonb)", [event, JSON.stringify(initial)]);
const version = (await db.query("select version from public.planning_events where id=$1", [event])).rows[0].version;
await db.exec("reset role");
const turn = (await db.query("insert into public.planning_ai_turns(user_id,event_id,status,assistant_message_id,finished_at) values ($1,$2,'completed',null,now()) returning id", [owner,event])).rows[0].id;
const message = (await db.query("insert into public.planning_messages(event_id,client_id,role,content) values ($1,gen_random_uuid(),'assistant','A plan for 100 guests') returning id", [event])).rows[0].id;
await db.query("update public.planning_ai_turns set assistant_message_id=$1 where id=$2", [message,turn]);
await db.exec("set role service_role");
const draft = (await db.query("select public.planning_server_store_draft($1,$2,$3::jsonb,$4::jsonb,$5) as id", [owner,turn,JSON.stringify({programme:"A communal dinner for 100 guests"}),JSON.stringify({event_day:schedule}),version])).rows[0].id;
await db.exec(`reset role; set request.jwt.claim.sub='${owner}'; set role authenticated`);
await db.query("select public.planning_resolve_draft($1,true,null)", [draft]);
const saved = (await db.query("select expected_attendance,budget_amount,decisions,plan from public.planning_events where id=$1", [event])).rows[0];
assert.equal(saved.plan.programme,"A communal dinner for 100 guests");
assert.equal(saved.expected_attendance,50);
assert.equal(Number(saved.budget_amount)/saved.expected_attendance,30);
assert.equal(saved.decisions[0].text,"Expected attendance: 50 guests");
const tricky = (await db.query("select public.planning_create_event($1,$2,$3,$4) as id", ["00000000-0000-4000-8000-000000000103", "Legacy ambiguity", null, null])).rows[0].id;
const ambiguous = [
  {id:"range",text:"Expected attendance: 50–100 guests",stage:"audience",status:"confirmed"},
  {id:"price",text:"Catering costs £10 per guest",stage:"logistics",status:"confirmed"},
  {id:"price2",text:"Catering costs £10 per guest",stage:"logistics",status:"confirmed"},
];
await db.query("select * from public.planning_update_event($1,1,$2::jsonb)", [tricky,JSON.stringify({expected_attendance:75,decisions:ambiguous})]);
await db.exec("reset role");
await db.exec(`create table public.program_library_entries(id uuid primary key, collection text not null, is_published boolean not null, updated_at timestamptz not null);
  create function public._program_library_visible(p_id uuid) returns boolean language sql stable as $$ select is_published from public.program_library_entries where id=p_id $$;`);
await db.exec(await readFile("supabase/sql/migrations/0044_darb_ai_catalogue.up.sql", "utf8"));
await db.exec(await readFile("supabase/sql/migrations/0048_darb_accepted_resources.up.sql", "utf8"));
const film = "00000000-0000-4000-8000-000000000010";
await db.exec(`insert into public.program_library_entries values ('${film}','films',true,'2026-01-01');
  insert into public.darb_ai_catalogue(entry_id,approved,source_updated_at,expires_at,title,category) values ('${film}',true,'2026-01-01','2099-01-01','[Sample] Film','film');`);
let beforeResource = (await db.query("select version from public.planning_events where id=$1", [event])).rows[0].version;
await db.exec("set role service_role");
await db.query("select public.planning_server_accept_resources($1,$2,$3,$4::uuid[],$5::jsonb)", [owner,event,beforeResource,[film],JSON.stringify([{id:film,title:"[Sample] Film",collection:"films",category:"film"}])]);
await db.exec("reset role");
await db.exec(await readFile("supabase/sql/migrations/0047_darb_decision_history.up.sql", "utf8"));
// Explicit statements only: prices, audience descriptions and ranges are not attendance.
for (const [text,expected] of [["Catering costs £10 per guest",null], ["Audience outreach costs £200",null], ["Audience: people over 50",null], ["Expected attendance: 50–100 guests",null], ["Expected attendance: 50 guests",50], ["Expected attendance of 50 guests at Palestine House in London.",50], ["Expected attendance: 50 guests at £10 each",null], ["We expect 100 guests",100], ["الحضور ٥٠ ضيفاً",50], ["الحضور المتوقع: ۱۰۰ ضيف",100], ["الحضور 50 ضيف في بيت فلسطين",50], ["الحضور: ٥٠-١٠٠ ضيف",null]]) {
  assert.equal((await db.query("select public.planning_attendance_decision_value($1) as n", [text])).rows[0].n,expected,text);
}
await db.exec(`set request.jwt.claim.sub='${owner}'; set role authenticated`);
let trickyVersion = (await db.query("select version from public.planning_events where id=$1", [tricky])).rows[0].version;
await db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [tricky,trickyVersion,JSON.stringify({venue:"Community hall"})]);
trickyVersion = (await db.query("select version from public.planning_events where id=$1", [tricky])).rows[0].version;
await db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [tricky,trickyVersion,JSON.stringify({decisions:[...ambiguous,{id:"independent",text:"Use shared tables",stage:"idea",status:"confirmed"}]})]);
trickyVersion = (await db.query("select version from public.planning_events where id=$1", [tricky])).rows[0].version;
await assert.rejects(() => db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [tricky,trickyVersion,JSON.stringify({decisions:[...ambiguous,{id:"independent",text:"Use shared tables",stage:"idea",status:"confirmed"},{id:"price3",text:"Catering costs £10 per guest",stage:"logistics",status:"confirmed"}]})]));
await db.query("select * from public.planning_transition_decision($1,$2,$3,$4)", [tricky,trickyVersion,"range",null]);
const afterRange = (await db.query("select version,decisions from public.planning_events where id=$1", [tricky])).rows[0];
assert.ok(afterRange.decisions.some((d) => d.id === "price"));
assert.ok(afterRange.decisions.some((d) => d.id === "independent"));
assert.equal((await db.query("select decision->>'text' as text from public.planning_decision_history where event_id=$1", [tricky])).rows[0].text,ambiguous[0].text);
// Conflicting structured text cannot be committed through the generic RPC.
const contradictory = (await db.query("select public.planning_create_event($1,$2,$3,$4) as id", ["00000000-0000-4000-8000-000000000102", "Contradictory fixture", null, null])).rows[0].id;
await assert.rejects(() => db.query("select * from public.planning_update_event($1,1,$2::jsonb)", [contradictory,JSON.stringify({expected_attendance:100,decisions:[{id:"c",text:"Expected attendance: 50 guests",stage:"audience",status:"confirmed",subject:"attendance",value:100}]})]));
await assert.rejects(() => db.query("select * from public.planning_update_event($1,1,$2::jsonb)", [contradictory,JSON.stringify({decisions:[{id:"c",text:"Expected attendance: 100 guests",stage:"audience",status:"confirmed",subject:"attendance",value:100}]})]));
assert.equal((await db.query("select expected_attendance from public.planning_events where id=$1", [contradictory])).rows[0].expected_attendance,null);
let current = (await db.query("select version,plan from public.planning_events where id=$1", [event])).rows[0];
await db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [event,current.version,JSON.stringify({proposals:[{id:"p100",field:"expected_attendance",value:100}], decisions:[initial.decisions[0],{id:"suggestion",text:"Expected attendance: 100 guests",stage:"audience",status:"suggested"}]})]);

async function makeDraft(proposed) {
  const state = (await db.query("select version,plan from public.planning_events where id=$1", [event])).rows[0];
  await db.exec("reset role");
  const nextTurn = (await db.query("insert into public.planning_ai_turns(user_id,event_id,status,assistant_message_id,finished_at) values ($1,$2,'completed',null,now()) returning id", [owner,event])).rows[0].id;
  const nextMessage = (await db.query("insert into public.planning_messages(event_id,client_id,role,content) values ($1,gen_random_uuid(),'assistant','Suggested update') returning id", [event])).rows[0].id;
  await db.query("update public.planning_ai_turns set assistant_message_id=$1 where id=$2", [nextMessage,nextTurn]);
  await db.exec("set role service_role");
  const id = (await db.query("select public.planning_server_store_draft($1,$2,$3::jsonb,$4::jsonb,$5) as id", [owner,nextTurn,JSON.stringify({programme:proposed}),JSON.stringify(state.plan),state.version])).rows[0].id;
  await db.exec(`reset role; set request.jwt.claim.sub='${owner}'; set role authenticated`);
  return id;
}
const stale = await makeDraft("A communal dinner for 100 guests");
current = (await db.query("select version from public.planning_events where id=$1", [event])).rows[0];
await db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [event,current.version,JSON.stringify({next_step:"Confirm the venue"})]);
await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [stale,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]));
const approved = await makeDraft("A communal dinner for 100 guests");
for (const stranger of [other,pending]) {
  await db.exec(`reset role; set request.jwt.claim.sub='${stranger}'; set role authenticated`);
  await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [approved,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]));
}
await db.exec(`reset role; set request.jwt.claim.sub='${owner}'; set role authenticated`);
// Inject a history-write failure after draft acceptance. PostgreSQL must roll
// back the draft, programme, fact, decision and proposal as one transaction.
const beforeFailure = (await db.query("select version,plan,expected_attendance,decisions,proposals from public.planning_events where id=$1", [event])).rows[0];
await db.exec("reset role");
await db.exec(`create function public.fixture_fail_history() returns trigger language plpgsql as $$ begin raise exception 'fixture history failure'; end $$;
 create trigger fixture_fail_history before insert on public.planning_decision_history for each row execute function public.fixture_fail_history();`);
await db.exec(`set request.jwt.claim.sub='${owner}'; set role authenticated`);
await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [approved,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]));
assert.deepEqual((await db.query("select version,plan,expected_attendance,decisions,proposals from public.planning_events where id=$1", [event])).rows[0],beforeFailure);
assert.equal((await db.query("select state from public.planning_pending_drafts where id=$1", [approved])).rows[0].state,"pending");
assert.equal((await db.query("select count(*)::integer as count from public.planning_decision_history where event_id=$1", [event])).rows[0].count,0);
await db.exec("reset role; drop trigger fixture_fail_history on public.planning_decision_history; drop function public.fixture_fail_history()");
await db.exec(`create function public.fixture_fail_proposals() returns trigger language plpgsql as $$ begin
 if new.proposals is distinct from old.proposals then raise exception 'fixture proposal failure'; end if; return new; end $$;
 create trigger fixture_fail_proposals before update of proposals on public.planning_events for each row execute function public.fixture_fail_proposals();`);
await db.exec(`set request.jwt.claim.sub='${owner}'; set role authenticated`);
await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [approved,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]));
assert.deepEqual((await db.query("select version,plan,expected_attendance,decisions,proposals from public.planning_events where id=$1", [event])).rows[0],beforeFailure);
assert.equal((await db.query("select state from public.planning_pending_drafts where id=$1", [approved])).rows[0].state,"pending");
assert.equal((await db.query("select count(*)::integer as count from public.planning_decision_history where event_id=$1", [event])).rows[0].count,0);
await db.exec("reset role; drop trigger fixture_fail_proposals on public.planning_events; drop function public.fixture_fail_proposals()");
await db.exec(`set request.jwt.claim.sub='${owner}'; set role authenticated`);
await db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [approved,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]);
current = (await db.query("select version,expected_attendance,budget_amount,decisions,proposals,plan from public.planning_events where id=$1", [event])).rows[0];
assert.equal(current.expected_attendance,100);
assert.equal(current.plan.event_day,schedule);
assert.equal((await db.query("select count(*)::integer as count from public.planning_accepted_resources where event_id=$1", [event])).rows[0].count,1);
assert.equal(Number(current.budget_amount)/current.expected_attendance,15);
assert.equal(current.decisions.filter((d) => d.status === "confirmed").length,1);
assert.equal(current.decisions[0].subject,"attendance");
assert.equal(current.decisions[0].value,100);
assert.equal(current.proposals.length,0);
assert.equal((await db.query("select decision->>'text' as text from public.planning_decision_history where event_id=$1", [event])).rows[0].text,"Expected attendance: 50 guests");
await assert.rejects(() => db.query("select * from public.planning_transition_decision($1,$2,$3,$4,$5)", [event,current.version,current.decisions[0].id,"50 guests with unspecified details",50]));
await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [approved,JSON.stringify({programme:"A communal dinner for 100 guests"}),"p100","old",50]));
await db.query("select * from public.planning_update_event($1,$2,$3::jsonb)", [event,current.version,JSON.stringify({proposals:[{id:"p50",field:"expected_attendance",value:50}]})]);
const dismissed = await makeDraft("A communal dinner for 50 guests");
await db.query("select public.planning_resolve_draft($1,false,null)", [dismissed]);
assert.equal((await db.query("select expected_attendance from public.planning_events where id=$1", [event])).rows[0].expected_attendance,100);
const revert = await makeDraft("A communal dinner for 50 guests");
await assert.rejects(() => db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [revert,JSON.stringify({programme:"A communal dinner for 50 guests"}),"p50",current.decisions[0].id,50]));
await db.query("select public.planning_resolve_draft_attendance($1,$2::jsonb,$3,$4,$5)", [revert,JSON.stringify({programme:"A communal dinner for 50 guests"}),"p50",current.decisions[0].id,100]);
current = (await db.query("select expected_attendance,budget_amount,decisions from public.planning_events where id=$1", [event])).rows[0];
assert.equal(current.expected_attendance,50);
assert.equal(Number(current.budget_amount)/current.expected_attendance,30);
assert.equal(current.decisions[0].value,50);
assert.equal((await db.query("select count(*)::integer as count from public.planning_accepted_resources where event_id=$1", [event])).rows[0].count,1);
assert.equal((await db.query("select count(*)::integer as count from public.planning_decision_history where event_id=$1", [event])).rows[0].count,2);
await db.exec("reset role");
await db.exec(await readFile("supabase/sql/migrations/0047_darb_decision_history.down.sql", "utf8"));
assert.equal((await db.query("select count(*)::integer as count from public.planning_decision_history where event_id=$1", [event])).rows[0].count,2);
await db.exec(await readFile("supabase/sql/migrations/0047_darb_decision_history.up.sql", "utf8"));
await db.close();
console.log("PASS: attendance classification, structured consistency, legacy reconciliation, atomic rollback, correction and migration rollback");
