// Darb and Program Library database rules on a real, throwaway PostgreSQL 16
// with this repository's own migrations: 0047, 0049 and 0050 applied over
// existing data, permissions, history, atomic review, concurrency, rollback.
//   node tests/integration/darb-local-db.mjs
// Never connects to a hosted database: the address is fixed to 127.0.0.1.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const PORT = process.env.DARB_LOCAL_PGPORT ?? "55432";
const args = ["-h", "127.0.0.1", "-p", PORT, "-U", "postgres", "-qXtA", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "darb"];
const env = { ...process.env, PGOPTIONS: "-c client_min_messages=warning" };
const sql = (text) => execFileSync("psql", args, { input: text, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const lit = (v) => (v === null ? "null" : typeof v === "number" ? String(v) : `'${(typeof v === "string" ? v : JSON.stringify(v)).replace(/'/g, "''")}'`);
const as = (user, text, role = "authenticated") => `begin; set local role ${role}; select set_config('request.jwt.claim.sub', ${lit(user ?? "")}, true) \\g /dev/null\n${text}\ncommit;`;
const run = (user, text, role) => sql(as(user, text, role));
const fails = (fn, code, note) => {
  try { fn(); } catch (e) { assert.match(String(e.stderr), new RegExp(`ERROR:\\s+${code}`), `${note}: ${e.stderr}`); return; }
  assert.fail(`${note}: should have failed with ${code}`);
};
const migration = (file) => sql(`\\i supabase/sql/migrations/${file}`);
let passed = 0;
const check = (name, fn) => { const r = fn(); if (r?.then) return r.then(() => { passed += 1; console.log("ok", name); }); passed += 1; console.log("ok", name); };

if (!process.env.DARB_LOCAL_PREPARED) execFileSync("tests/local-stack/database.sh", ["46"], { stdio: ["ignore", "ignore", "inherit"], env });
migration("0048_darb_accepted_resources.up.sql");
const [owner, other, pending] = [randomUUID(), randomUUID(), randomUUID()];
for (const [id, ok] of [[owner, true], [other, true], [pending, false]]) sql(`insert into auth.users(id,email) values (${lit(id)},${lit(id + "@example.test")}); update public.profiles set is_approved=${ok} where id=${lit(id)};`);
const event = (id) => JSON.parse(sql(`select to_jsonb(e) from public.planning_events e where id=${lit(id)}`));
const create = (user, title) => run(user, `select public.planning_create_event(gen_random_uuid(), ${lit(title)}, null, null);`);
const update = (user, id, version, patch) => run(user, `select version from public.planning_update_event(${lit(id)}, ${version}, ${lit(patch)}::jsonb);`);
const history = (id) => JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('text', decision->>'text', 'how', disposition, 'next', replacement_id) order by created_at, decision->>'text'), '[]') from public.planning_decision_history where event_id=${lit(id)}`));
const turnFor = (user, id) => {
  const m = sql(`insert into public.planning_messages(event_id,client_id,role,content) values (${lit(id)},gen_random_uuid(),'assistant','Reply') returning id;`);
  return { m, t: sql(`insert into public.planning_ai_turns(user_id,event_id,status,assistant_message_id,finished_at) values (${lit(user)},${lit(id)},'completed',${lit(m)},now()) returning id;`) };
};
const draft = (user, id, plan) => {
  const e = event(id);
  return run(user, `select public.planning_server_store_draft(${lit(user)}, ${lit(turnFor(user, id).t)}, ${lit(plan)}::jsonb, ${lit(e.plan)}::jsonb, ${e.version});`, "service_role");
};
const arr = (ids) => `array[${ids.map(lit).join(",")}]::uuid[]`;
const review = (user, id, version, patch, { accept = [], dismiss = [], tasks = [], dropTasks = [] } = {}) =>
  run(user, `select version from public.planning_apply_review(${lit(id)}, ${version}, ${lit(patch)}::jsonb, ${arr(accept)}, ${arr(dismiss)}, ${arr(tasks)}, ${arr(dropTasks)});`);

// Existing data, as TEST holds it today (0046 and 0048 applied, 0047 not).
const food = create(owner, "Palestinian Food Nights");
const attendance50 = { id: "d50", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed" };
const compound = { id: "dc", text: "50 guests at Palestine House in London from 18:00 to 21:00", stage: "logistics", status: "confirmed" };
const tables = { id: "dt", text: "Shared tables with personal stories", stage: "idea", status: "confirmed" };
update(owner, food, 1, { expected_attendance: 50, budget_amount: 1500, currency: "GBP", start_time: "18:00", end_time: "21:00", venue: "Palestine House", decisions: [attendance50, compound, tables] });
sql(`insert into public.planning_accepted_resources(event_id,resource_id,title,collection,category) values (${lit(food)},gen_random_uuid(),'Songs (Sample)','films','film');`);
const before = event(food);

check("0049 refuses to run before 0047", () => fails(() => migration("0049_darb_plan_consistency.up.sql"), "P0001", "order"));
check("0047 and 0049 apply over existing data without changing any event", () => {
  migration("0047_darb_decision_history.up.sql"); migration("0049_darb_plan_consistency.up.sql");
  assert.deepEqual(event(food), before);
});

check("editing attendance updates its decision, keeps the old one in history and leaves the rest alone", () => {
  update(owner, food, 2, { expected_attendance: 100 });
  const e = event(food);
  assert.equal(e.expected_attendance, 100);
  assert.equal(Number(e.budget_amount), 1500);
  const texts = e.decisions.map((d) => d.text);
  assert.ok(texts.includes("Expected attendance: 100 guests"));
  assert.ok(!texts.includes(attendance50.text));
  assert.ok(texts.includes(tables.text));
  assert.deepEqual(history(food).map((h) => [h.text, h.how]), [[attendance50.text, "superseded"]]);
  assert.equal(sql(`select count(*) from public.planning_accepted_resources where event_id=${lit(food)}`), "1");
});

const programme = "Welcome | 30\nDinner | 120\nGoodbye | 30";
check("a review applies details, sections, decisions and tasks together", () => {
  const d1 = draft(owner, food, { programme });
  const task = sql(`insert into public.planning_tasks(event_id,title,stage,status,source) values (${lit(food)},'Brief table hosts','people','suggested','assistant') returning id;`);
  const drop = sql(`insert into public.planning_tasks(event_id,title,stage,status,source) values (${lit(food)},'Unwanted','people','suggested','assistant') returning id;`);
  const e = event(food);
  const decisions = [...e.decisions.filter((d) => d.id !== "dc"), { ...compound, id: "dc2", text: "120 guests at Town Hall from 18:00 to 21:00", replaces: "dc" }];
  const v = review(owner, food, e.version, { expected_attendance: 120, venue: "Town Hall", plan: { programme }, decisions }, { accept: [d1], tasks: [task], dropTasks: [drop] });
  const after = event(food);
  assert.equal(String(after.version), v);
  assert.equal(after.plan.programme, programme);
  assert.equal(after.venue, "Town Hall");
  assert.equal(after.decisions.filter((d) => /^Expected attendance/.test(d.text)).map((d) => d.text).join(), "Expected attendance: 120 guests");
  assert.equal(history(food).find((h) => h.text === compound.text).next, "dc2");
  assert.equal(sql(`select state from public.planning_pending_drafts where id=${lit(d1)}`), "accepted");
  assert.equal(sql(`select status from public.planning_tasks where id=${lit(task)}`), "todo");
  assert.equal(sql(`select count(*) from public.planning_tasks where id=${lit(drop)}`), "0");
  // The same request again changes nothing.
  fails(() => review(owner, food, e.version, { expected_attendance: 120 }, { accept: [d1], tasks: [task] }), "40001", "repeat");
  fails(() => review(owner, food, after.version, {}, { accept: [d1] }), "40001", "resolved draft");
  fails(() => review(owner, food, after.version, {}, { tasks: [task] }), "40001", "accepted task");
  assert.deepEqual(event(food), after);
});

check("a review that fails part-way leaves nothing behind", () => {
  const d = draft(owner, food, { team: "Hosts" });
  const e = event(food);
  fails(() => review(owner, food, e.version, { expected_attendance: 0 }, { accept: [d] }), "23514", "constraint");
  assert.deepEqual(event(food), e);
  assert.equal(sql(`select state from public.planning_pending_drafts where id=${lit(d)}`), "pending");
  review(owner, food, e.version, {}, { dismiss: [d] });
  assert.equal(sql(`select state from public.planning_pending_drafts where id=${lit(d)}`), "dismissed");
  assert.deepEqual(event(food).plan, e.plan);
});

check("budget, date and venue decisions keep their history too, and withdrawing is recorded", () => {
  const e = event(food);
  const budget = { id: "b1", text: "Total budget £1,500", stage: "logistics", status: "confirmed" };
  update(owner, food, e.version, { decisions: [...e.decisions, budget] });
  const v = event(food).version;
  update(owner, food, v, { budget_amount: 2000, decisions: [...e.decisions, { ...budget, id: "b2", text: "Total budget £2,000", replaces: "b1" }] });
  assert.equal(history(food).find((h) => h.text === budget.text).how, "superseded");
  update(owner, food, v + 1, { decisions: e.decisions });
  assert.equal(history(food).find((h) => h.text === "Total budget £2,000").how, "withdrawn");
});

check("a decision cannot contradict the saved attendance or repeat another", () => {
  const e = event(food);
  fails(() => update(owner, food, e.version, { decisions: [...e.decisions, { id: "x", text: "Attendance: 80 guests", stage: "audience", status: "confirmed" }] }), "22023", "contradiction");
  fails(() => update(owner, food, e.version, { decisions: [...e.decisions, { ...tables, id: "y" }] }), "22023", "duplicate");
});

check("the assistant still cannot remove a confirmed decision or change a typed detail", () => {
  const e = event(food); const { t } = turnFor(owner, food);
  fails(() => run(owner, `select * from public.planning_server_apply_ai_update(${lit(owner)},${lit(t)},${e.version},${lit({ decisions: [] })}::jsonb,'[]');`, "service_role"), "22023", "AI removal");
  run(owner, `select * from public.planning_server_apply_ai_update(${lit(owner)},${lit(t)},${e.version},${lit({ expected_attendance: 5 })}::jsonb,'[]') \\g /dev/null`, "service_role");
  assert.equal(event(food).expected_attendance, 120);
});

check("0047's explicit transition still works after 0049, with one history row", () => {
  const e = event(food);
  run(owner, `select * from public.planning_transition_decision(${lit(food)}, ${e.version}, 'dt', 'Shared tables with two stories') \\g /dev/null`);
  assert.equal(history(food).filter((h) => h.text === tables.text).length, 1);
});

check("a draft can hold all eight sections, and no more than its limits", () => {
  const eight = Object.fromEntries(["budget_breakdown", "logistics", "team", "programme", "promotion", "event_day", "evaluation", "notes"].map((k) => [k, "x".repeat(3000)]));
  const id = draft(owner, food, eight);
  assert.match(id, /^[0-9a-f-]{36}$/);
  review(owner, food, event(food).version, {}, { dismiss: [id] });
  fails(() => draft(owner, food, { notes: "x".repeat(4001) }), "22023", "too long");
  fails(() => draft(owner, food, { owner_id: "x" }), "22023", "unknown section");
});

const extrasTurn = turnFor(owner, food);
const match = [{ id: randomUUID(), title: "Songs (Sample)", collection: "films", category: "film" }];
const storeExtras = (user, role) => run(user, `select public.planning_server_store_reply_extras(${lit(owner)},${lit(extrasTurn.t)},${lit(["Free RSVP", "Fixed price"])}::jsonb,${lit(match)}::jsonb,'partial') \\g /dev/null`, role);
check("choices and matches are kept with their reply and only their owner can read or clear them", () => {
  storeExtras(owner, "service_role");
  const read = (user, role) => run(user, "select choices->>0 || '/' || (matches->0->>'title') from public.planning_reply_extras;", role);
  assert.equal(read(owner), "Free RSVP/Songs (Sample)");
  assert.equal(read(other), ""); assert.equal(read(pending), "");
  fails(() => read(null, "anon"), "42501", "anon read");
  fails(() => storeExtras(owner, "authenticated"), "42501", "member store");
  fails(() => run(other, `select public.planning_dismiss_reply_extras(${lit(extrasTurn.m)}, 'matches');`), "42501", "other dismiss");
  run(owner, `select public.planning_dismiss_reply_extras(${lit(extrasTurn.m)}, 'matches') \\g /dev/null`);
  assert.equal(sql(`select matches from public.planning_reply_extras where message_id=${lit(extrasTurn.m)}`), "[]");
});

check("no other account, unapproved account or signed-out visitor can read or change the event", () => {
  const e = event(food); const d = draft(owner, food, { team: "Hosts" });
  for (const user of [other, pending]) {
    for (const table of ["planning_events", "planning_messages", "planning_tasks", "planning_pending_drafts", "planning_accepted_resources", "planning_decision_history", "planning_reply_extras"]) {
      assert.equal(run(user, `select count(*) from public.${table};`), "0", table);
    }
    fails(() => run(user, "select count(*) from public.planning_ai_turns;"), "42501", "turns");
    fails(() => review(user, food, e.version, { expected_attendance: 1 }), "42501", "review");
    fails(() => review(user, food, e.version, {}, { accept: [d] }), "42501", "draft");
    fails(() => update(user, food, e.version, { title: "x" }), "42501", "update");
    fails(() => run(user, `select public.planning_resolve_draft(${lit(d)}, true, null);`), "42501", "resolve");
  }
  // An owner cannot reach into someone else's event through their own.
  const mine = create(other, "Mine");
  fails(() => review(other, mine, 1, {}, { accept: [d] }), "40001", "foreign draft");
  for (const call of ["planning_apply_review(gen_random_uuid(),1,'{}')", "planning_dismiss_reply_extras(gen_random_uuid(),'matches')", "planning_update_event(gen_random_uuid(),1,'{}')", "get_program_library_entries()"]) {
    fails(() => run(null, `select * from public.${call};`, "anon"), "42501", call);
  }
  for (const table of ["planning_reply_extras", "planning_decision_history", "planning_pending_drafts"]) {
    fails(() => run(owner, `delete from public.${table};`), "42501", `${table} delete`);
  }
  for (const call of [`planning_server_claim_ai_turn(${lit(owner)},${lit(food)},gen_random_uuid(),'x')`, `planning_server_store_draft(${lit(owner)},gen_random_uuid(),'{}','{}',1)`, "darb_ai_catalogue_read()", `program_library_contacts_for_user(${lit(owner)})`]) {
    if (!call.startsWith("program")) fails(() => run(owner, `select * from public.${call};`), "42501", call);
  }
  review(owner, food, e.version, {}, { dismiss: [d] });
});

check("a later unrelated edit makes a draft stale without changing the plan or draft", () => {
  const d = draft(owner, food, { team: "Old suggestion" });
  const before = event(food);
  update(owner, food, before.version, { languages: "Arabic" });
  const latest = event(food);
  fails(() => review(owner, food, latest.version, { plan: { team: "Old suggestion" } }, { accept: [d] }), "40001", "stale draft");
  assert.deepEqual(event(food), latest);
  assert.equal(sql(`select state from public.planning_pending_drafts where id=${lit(d)}`), "pending");
  review(owner, food, latest.version, {}, { dismiss: [d] });
  assert.deepEqual(event(food).plan, latest.plan);
});

// Two sessions that really overlap.
const later = (user, text) => new Promise((resolve) => {
  const p = spawn("psql", args, { env }); let err = "";
  p.stderr.on("data", (c) => { err += c; }); p.on("close", (code) => resolve({ code, err }));
  p.stdin.end(as(user, text));
});
await check("two overlapping saves of one version: exactly one wins and the other is told", async () => {
  const e = event(food); const d = draft(owner, food, { team: "Hosts and kitchen" });
  const call = (n) => `select version from public.planning_apply_review(${lit(food)}, ${e.version}, ${lit({ expected_attendance: n })}::jsonb, ${arr([d])}); select pg_sleep(0.4);`;
  const results = await Promise.all([130, 140, 150].map((n) => later(owner, call(n))));
  assert.equal(results.filter((r) => r.code === 0).length, 1);
  for (const r of results.filter((x) => x.code)) assert.match(r.err, /40001/);
  assert.equal(event(food).version, e.version + 1);
  assert.equal(history(food).filter((h) => /^Expected attendance: 120/.test(h.text)).length, 1);
});

await check("ten simultaneous messages on one event start one reply", async () => {
  sql(`insert into public.planning_user_settings(user_id,ai_consent_version,ai_consent_at) select ${lit(owner)}, consent_version, now() from public.planning_ai_policy; update public.planning_ai_turns set created_at = now() - interval '2 days';`);
  const id = create(owner, "Busy"); const same = randomUUID();
  await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise((resolve) => {
    const p = spawn("psql", args, { env }); p.on("close", resolve);
    p.stdin.end(as(owner, `select status from public.planning_server_claim_ai_turn(${lit(owner)},${lit(id)},${lit(i % 2 ? same : randomUUID())},'Hello');`, "service_role"));
  })));
  assert.equal(sql(`select count(*) from public.planning_ai_turns where event_id=${lit(id)} and status='pending'`), "1");
  assert.equal(sql(`select count(*) from public.planning_messages where event_id=${lit(id)}`), "1");
});

check("daily and project limits hold in the database", () => {
  const id = create(owner, "Limits");
  sql(`update public.planning_ai_turns set created_at = now() - interval '5 minutes', status='failed' where status='pending'; update public.planning_ai_policy set per_day = 1;`);
  assert.equal(run(owner, `select status from public.planning_server_claim_ai_turn(${lit(owner)},${lit(id)},gen_random_uuid(),'x');`, "service_role"), "rate_limited_day");
  sql("update public.planning_ai_policy set per_day = 30, project_daily_cap = 1;");
  assert.equal(run(owner, `select status from public.planning_server_claim_ai_turn(${lit(owner)},${lit(id)},gen_random_uuid(),'x');`, "service_role"), "project_cap");
  sql("update public.planning_ai_policy set project_daily_cap = 100;");
  fails(() => run(owner, "update public.planning_ai_policy set per_day = 500;"), "42501", "policy write");
});

// Program Library contacts, before and after 0050.
const admin = randomUUID();
sql(`insert into auth.users(id,email) values (${lit(admin)},'admin@example.test'); update public.profiles set is_approved=true where id=${lit(admin)}; insert into public.admins(user_id) values (${lit(admin)});
insert into public.program_library_entries(collection,title,category_id,email,mobile,website_url,is_published,published_at)
select 'speakers','Private Speaker',id,'private@example.test','+44 7000 000000','https://example.test/',true,now() from public.program_library_categories where collection='speakers' limit 1;`);
const entries = (user, role) => run(user, "select coalesce(email,'none') || '/' || coalesce(mobile,'none') || '/' || website_url from public.get_program_library_entries() where title='Private Speaker';", role);
const contacts = (user, role) => run(user, `select email from public.program_library_contacts_for_user(${lit(user)});`, role);
check("before 0050 a direct call returned private contact fields", () => assert.match(entries(other), /private@example/));
check("after 0050 no direct member call returns them, and the listing still works", () => {
  migration("0050_program_library_contact_privacy.up.sql");
  assert.equal(entries(other), "none/none/https://example.test/");
  assert.equal(entries(admin), "none/none/https://example.test/");
  fails(() => entries(null, "anon"), "42501", "anon list");
  for (const user of [other, admin, pending]) {
    fails(() => contacts(user, "authenticated"), "42501", "direct contacts");
    fails(() => run(user, "select email from public.program_library_entries;"), "42501", "direct table");
  }
  fails(() => run(null, "select * from public.program_library_contacts_for_user(gen_random_uuid());", "anon"), "42501", "anon contacts");
});
check("the server gets contacts only for an approved member", () => {
  assert.equal(contacts(other, "service_role"), "private@example.test");
  let refused = "";
  try { refused = contacts(pending, "service_role"); } catch (e) { assert.match(String(e.stderr), /42501/); }
  assert.equal(refused, "");
});

const planningAcl = () => sql("select string_agg(p.oid::regprocedure || ' ' || p.proowner || ' ' || p.prosecdef || ' ' || coalesce(p.proacl::text,'') || ' ' || coalesce(p.proconfig::text,''), E'\\n' order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'planning\\_%';");
check("0051 changes the conflict code and nothing else", () => {
  const acl = planningAcl(), e = event(food);
  fails(() => update(owner, food, 1, { languages: "English" }), "40001", "before 0051");
  migration("0051_darb_conflict_code.up.sql"); migration("0051_darb_conflict_code.up.sql");
  fails(() => update(owner, food, 1, { languages: "English" }), "PT409", "update");
  fails(() => review(owner, food, 1, { languages: "English" }), "PT409", "review");
  fails(() => update(other, food, e.version, { languages: "English" }), "42501", "another member");
  assert.equal(planningAcl(), acl);
  assert.deepEqual(event(food), e);
  const d = draft(owner, food, { team: "Old after 0051" });
  update(owner, food, e.version, { languages: "English" });
  const latest = event(food);
  fails(() => review(owner, food, latest.version, { plan: { team: "Old after 0051" } }, { accept: [d] }), "PT409", "stale draft after 0051");
  assert.deepEqual(event(food), latest);
  assert.equal(sql(`select state from public.planning_pending_drafts where id=${lit(d)}`), "pending");
});

check("rollbacks run newest first and keep the events", () => {
  const e = event(food); const rows = history(food).length;
  migration("0051_darb_conflict_code.down.sql");
  fails(() => update(owner, food, 1, { languages: "English" }), "40001", "after 0051 rollback");
  migration("0050_program_library_contact_privacy.down.sql");
  assert.match(entries(other), /private@example/);
  migration("0049_darb_plan_consistency.down.sql");
  assert.deepEqual(event(food), e); assert.equal(history(food).length, rows);
  assert.equal(sql("select to_regprocedure('public.planning_apply_review(uuid,integer,jsonb,uuid[],uuid[],uuid[],uuid[])') is null"), "t");
  migration("0047_darb_decision_history.down.sql");
  migration("0047_darb_decision_history.up.sql"); migration("0049_darb_plan_consistency.up.sql"); migration("0050_program_library_contact_privacy.up.sql"); migration("0051_darb_conflict_code.up.sql");
  assert.deepEqual(event(food), e);
});
console.log(`${passed} database checks passed.`);
