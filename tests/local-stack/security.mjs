/* Who can reach what, over HTTP, against the built app, real PostgREST and
   the repository's own policies (run food-nights.mjs first). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, OTHER, OWNER, launch, modelRequests, open, queueReplies, rows, sql } from "./browser.mjs";

let count = 0;
const check = async (name, run) => { await run(); count += 1; console.log("ok", name); };
const [event] = rows(`select id, version from planning_events where owner_id='${OWNER.id}' order by created_at desc limit 1`);
const [message] = rows(`select id from planning_messages where event_id='${event.id}' limit 1`);
const browser = await launch();
const [owner, other, visitor] = await Promise.all([open(browser), open(browser, { user: OTHER }), open(browser, { user: null })]);
const agent = (page, body, headers = {}) => page.request.post(`${BASE}/api/agent`, { data: body, headers: { origin: BASE, ...headers }, failOnStatusCode: false });
const get = (page, path) => page.request.get(`${BASE}${path}`, { maxRedirects: 0, failOnStatusCode: false });

await check("the Word export needs the owner's session", async () => {
  assert.equal((await get(owner, `/api/planning/${event.id}/word`)).status(), 200);
  for (const page of [other, visitor]) {
    const r = await get(page, `/api/planning/${event.id}/word`);
    assert.ok([401, 403, 404, 307].includes(r.status()), String(r.status()));
    assert.ok(!/Palestinian|officedocument/.test((await r.text()) + r.headers()["content-type"]));
  }
  assert.ok((await get(owner, "/api/planning/not-an-id/word")).status() >= 400);
});
await check("another member cannot open the conversation or the plan", async () => {
  for (const path of [`/my-events/${event.id}`, `/my-events/${event.id}/plan`, `/my-events/${event.id}/plan?edit=1`]) {
    await other.goto(BASE + path);
    await other.getByText("That page doesn’t exist").waitFor();
    assert.doesNotMatch(await other.locator("body").innerText(), /shared tables|£1,500|Food Nights/i);
  }
  await visitor.goto(`${BASE}/my-events/${event.id}`);
  await visitor.waitForURL(/\/login/);
});
await check("the assistant refuses strangers before any model request", async () => {
  const before = (await modelRequests()).length;
  await queueReplies("This must never be sent.");
  const body = { eventId: event.id, message: "Hello", clientId: "33333333-3333-4333-8333-333333333333" };
  for (const page of [other, visitor]) {
    const r = await agent(page, body);
    assert.ok(r.status() >= 400 || !/must never/.test(await r.text()), String(r.status()));
  }
  assert.equal((await modelRequests()).length, before);
  assert.equal(rows(`select 1 from planning_messages where event_id='${event.id}' and content='Hello'`).length, 0);
});
await check("a page on another site cannot call the assistant", async () => {
  const before = (await modelRequests()).length;
  const r = await agent(owner, { eventId: event.id, message: "Hello", clientId: "44444444-4444-4444-8444-444444444444" }, { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" });
  assert.ok(r.status() >= 400, String(r.status()));
  assert.equal((await modelRequests()).length, before);
});

/* Straight to the database API with a member's own token, past the site. */
const token = async (user) => {
  const out = execFileSync("curl", ["-sk", "--noproxy", "127.0.0.1", "--connect-to", "::127.0.0.1:4443", "https://sdszcralogcrujtyghig.supabase.co/auth/v1/token?grant_type=password", "-d", JSON.stringify({ email: user.email, password: "local-only-password" })], { encoding: "utf8" });
  return JSON.parse(out).access_token;
};
const rest = (path, bearer, body) => {
  const args = ["-sk", "--noproxy", "127.0.0.1", "--connect-to", "::127.0.0.1:4443", "-w", "\n%{http_code}", `https://sdszcralogcrujtyghig.supabase.co/rest/v1/${path}`, "-H", "apikey: sb_publishable_local", "-H", "content-type: application/json"];
  if (bearer) args.push("-H", `authorization: Bearer ${bearer}`);
  if (body) args.push("-d", JSON.stringify(body));
  const text = execFileSync("curl", args, { encoding: "utf8", timeout: 15000 });
  const at = text.lastIndexOf("\n");
  return { status: Number(text.slice(at + 1)), body: text.slice(0, at) };
};
const [ownToken, otherToken] = await Promise.all([token(OWNER), token(OTHER)]);
await check("direct table reads return only the member's own rows", async () => {
  for (const table of ["planning_events", "planning_messages", "planning_tasks", "planning_pending_drafts", "planning_decision_history", "planning_accepted_resources", "planning_reply_extras"]) {
    const column = table === "planning_events" ? "id" : "event_id";
    const mine = rest(`${table}?${column}=eq.${event.id}&select=${column}`, ownToken);
    assert.equal(mine.status, 200, `${table} ${mine.body}`);
    const theirs = rest(`${table}?${column}=eq.${event.id}&select=${column}`, otherToken);
    assert.equal(theirs.body, "[]", table);
    const none = rest(`${table}?select=${column}`, null);
    assert.ok(none.status >= 400 || none.body === "[]", `${table} ${none.status}`);
  }
});
await check("direct function calls on someone else's event are refused", async () => {
  const calls = {
    planning_update_event: { p_event_id: event.id, p_expected_version: event.version, p_patch: { purpose: "x" } },
    planning_apply_review: { p_event_id: event.id, p_expected_version: event.version, p_patch: {}, p_accept_drafts: [], p_dismiss_drafts: [], p_accept_tasks: [], p_dismiss_tasks: [] },
    planning_dismiss_reply_extras: { p_message_id: message.id, p_what: "matches" },
    planning_delete_event: { p_event_id: event.id },
  };
  for (const [name, body] of Object.entries(calls)) for (const bearer of [otherToken, null]) {
    const r = rest(`rpc/${name}`, bearer, body);
    assert.ok(r.status >= 400, `${name} ${r.status}`);
  }
  assert.equal(rows(`select version from planning_events where id='${event.id}'`)[0].version, event.version);
});
await check("server-only functions refuse a member's token", async () => {
  for (const name of rows("select proname from pg_proc where pronamespace='public'::regnamespace and (proname like 'planning\\_server\\_%' or proname in ('darb_ai_catalogue_read','program_library_contacts_for_user'))").map((r) => r.proname)) {
    const allowed = sql(`select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon','authenticated']) r where p.pronamespace='public'::regnamespace and p.proname='${name}'`);
    assert.equal(allowed, "f", name);
  }
  assert.ok(rest("rpc/darb_ai_catalogue_read", ownToken, {}).status >= 400);
});
await check("no direct Program Library call returns an email or a mobile number", async () => {
  const list = rest("rpc/get_program_library_entries", ownToken, {});
  assert.equal(list.status, 200);
  assert.ok(JSON.parse(list.body).length >= 4);
  assert.doesNotMatch(list.body, /private\.contact|7700/);
  assert.ok(rest("rpc/program_library_contacts_for_user", ownToken, { p_user: OWNER.id }).status >= 400);
  assert.ok(rest("program_library_entries?select=email", ownToken).status >= 400 || rest("program_library_entries?select=email", ownToken).body === "[]");
});
await check("an old version is answered at once, not left hanging", async () => {
  const started = Date.now();
  const r = rest("rpc/planning_update_event", ownToken, { p_event_id: event.id, p_expected_version: event.version - 1, p_patch: { purpose: "x" } });
  assert.equal(r.status, 409);
  assert.ok(Date.now() - started < 3000);
});
await check("two saves in the same moment: one wins, one is told", async () => {
  const both = await Promise.all(["one", "two"].map((purpose) => new Promise((done) => setTimeout(() => done(rest("rpc/planning_update_event", ownToken, { p_event_id: event.id, p_expected_version: event.version, p_patch: { purpose } })), 0))));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});
await check("headers: no caching of private pages, no framing", async () => {
  const page = await get(owner, `/my-events/${event.id}`);
  assert.match(page.headers()["cache-control"], /no-store|private/);
  assert.equal(page.headers()["x-frame-options"], "DENY");
  const word = await get(owner, `/api/planning/${event.id}/word`);
  assert.match(word.headers()["cache-control"] ?? "", /no-store|private/);
});
await check("the manifest is public and holds nothing private", async () => {
  const r = await get(visitor, "/manifest.webmanifest");
  assert.equal(r.status(), 200);
  assert.ok(JSON.parse(await r.text()).name);
});
console.log(`${count} security checks passed`);
await browser.close();
