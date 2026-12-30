/* Saving, leaving, conflicts, lost connections and interrupted replies, in a
   real browser against the built app and a real database (start.sh first). */
import assert from "node:assert/strict";
import { BASE, event, launch, newEvent, open, queueReplies, rows, say, seed, settled } from "./browser.mjs";

let count = 0;
const failures = [];
const check = async (name, run) => {
  try { await run(); count += 1; console.log("ok", name); } catch (e) { failures.push(name); console.log("FAIL", name, String(e.message ?? e).slice(0, 500)); }
};
await seed();
const browser = await launch();
const page = await open(browser);
const first = await newEvent(page);
const plan = `${BASE}/my-events/${first.id}/plan?edit=1`;
const current = () => rows(`select * from planning_events where id='${first.id}'`)[0];
const field = (key, p = page) => p.locator(`#pe-f-${key}`);
const ready = async (p = page) => { await settled(p); await field("purpose", p).waitFor(); };
const saved = (p = page) => p.locator(".pe-save-bar", { hasText: /(?:^|\s)Saved/ }).waitFor({ timeout: 10000 });

await check("eleven fields typed without pausing are all saved", async () => {
  await page.goto(plan); await ready();
  const values = { purpose: "Introduce neighbours to Palestinian food", audience: "Neighbours new to Palestine", description: "A shared dinner", expected_attendance: "50", budget: "1500", currency: "GBP", start_time: "18:00", end_time: "21:00", venue: "Palestine House", location: "London", languages: "English, Arabic" };
  assert.ok((await field("budget").boundingBox()).width > 120, "the budget amount is readable");
  for (const [k, v] of Object.entries(values)) await (k === "currency" ? field(k).selectOption(v) : field(k).fill(v));
  await saved();
  const e = current();
  assert.deepEqual([e.purpose, e.audience, e.description, e.expected_attendance, e.budget_amount, e.currency, e.start_time, e.end_time, e.venue, e.location, e.languages],
    ["Introduce neighbours to Palestinian food", "Neighbours new to Palestine", "A shared dinner", 50, 1500, "GBP", "18:00:00", "21:00:00", "Palestine House", "London", "English, Arabic"]);
});
await check("following a link straight after typing saves first", async () => {
  await field("purpose").fill("Welcome neighbours through food");
  await page.locator(".pe-back").click();
  await page.waitForURL((u) => !u.pathname.endsWith("/plan"));
  assert.equal(current().purpose, "Welcome neighbours through food");
});
await check("programme and budget are edited as rows, never as pipe text", async () => {
  await page.goto(plan); await ready();
  const programme = page.getByRole("group", { name: "Programme" });
  await programme.getByLabel("Activity").first().fill("Welcome");
  await programme.getByLabel("Minutes").first().fill("30");
  await programme.getByRole("button", { name: "Add activity" }).click();
  await programme.getByLabel("Activity").nth(1).fill("Dinner");
  await programme.getByLabel("Minutes").nth(1).fill("150");
  await saved();
  assert.equal(current().plan.programme, "Welcome | 30\nDinner | 150");
  assert.match(await programme.innerText(), /18:00–18:30[\s\S]*18:30–21:00[\s\S]*180/);
});
await check("two windows, two different fields: both kept", async () => {
  const other = await page.context().newPage();
  await other.goto(plan); await ready(other);
  await field("audience", other).fill("Local families"); await saved(other);
  await field("languages").fill("English"); await saved();
  assert.deepEqual([current().audience, current().languages], ["Local families", "English"]);
  await other.close();
});
await check("two windows, the same field: the organiser chooses", async () => {
  await page.reload(); await ready();
  const other = await page.context().newPage();
  await other.goto(plan); await ready(other);
  await field("purpose", other).fill("Version from window two"); await saved(other);
  await field("purpose").fill("Version from window one");
  await page.getByText("Changed in another window too").waitFor({ timeout: 10000 });
  assert.equal(current().purpose, "Version from window two");
  await page.getByRole("button", { name: "Save mine" }).click(); await saved();
  assert.equal(current().purpose, "Version from window one");
  await other.close();
});
await check("a lost connection is reported, kept and recovered", async () => {
  await page.context().setOffline(true);
  await field("description").fill("Typed while offline");
  await page.locator(".pe-save-bar").getByRole("button", { name: /try again|retry/i }).waitFor({ timeout: 15000 });
  assert.equal(current().description, "A shared dinner");
  await page.context().setOffline(false);
  const retry = page.locator(".pe-save-bar").getByRole("button", { name: /try again|retry/i });
  if (await retry.isVisible()) await retry.click();
  await saved();
  assert.equal(current().description, "Typed while offline");
});
await check("closing the tab mid-edit asks first, and the text is offered again", async () => {
  const refuse = (route) => (route.request().method() === "POST" ? route.abort() : route.continue());
  await page.route("**/plan?edit=1", refuse);
  await field("description").fill("Typed just before closing");
  let asked = false;
  page.once("dialog", (d) => { asked = d.type() === "beforeunload"; void d.accept(); });
  await page.reload(); await page.unroute("**/plan?edit=1", refuse); await ready();
  assert.equal(asked, true);
  await saved();
  assert.equal(current().description, "Typed just before closing");
});

const chat = `${BASE}/my-events/${first.id}`;
await check("a reply cut off mid-way keeps what arrived and offers a retry", async () => {
  await page.goto(chat); await settled(page);
  await say(page, "How should we greet people?", { text: "Greet everyone at the door with tea and a short welcome in both languages. Then show them to a table with a host.", chunk: 20, delayMs: 5, cutAfter: 3 });
  const shown = await page.locator(".pe-messages .pe-msg").last().innerText().catch(() => "");
  const all = await page.locator(".pe-messages").innerText();
  assert.match(all, /Greet everyone at the door/);
  assert.match(all, /interrupted|try again/i, shown);
});
await check("a cut-off update never leaks and is reported", async () => {
  await say(page, "Change it to 80 guests", { text: 'I have noted 80 guests.\n\n*PH_PLAN_UPDATE*\n{"facts":{"expected_attendance":80},"decisions":[{"text":"Ei', chunk: 9, finish: "MAX_TOKENS" });
  assert.deepEqual(await page.evaluate(() => window.__leaks), []);
  assert.ok(!/PLAN_UPDATE|expected_attendance/.test(await page.locator(".pe-messages").innerText()));
  await page.locator(".pe-review-card").waitFor();
  assert.match(await page.locator(".pe-review-card").innerText(), /50 to 80/);
  assert.equal(current().expected_attendance, 50);
});
await check("dismissing the update clears it for good", async () => {
  await page.locator(".pe-review-card .pe-btn").first().click();
  await page.getByRole("button", { name: "Dismiss all" }).click();
  await page.locator(".pe-review").waitFor({ state: "detached" });
  await page.reload(); await settled(page);
  assert.equal(await page.locator(".pe-review-card").count(), 0);
  assert.equal(current().expected_attendance, 50);
});
await check("Gemini being busy leaves the message in place with a retry", async () => {
  await queueReplies({ status: 503 }, { status: 503 }, "Three hosts would be comfortable.");
  await page.locator(".pe-composer textarea").fill("How many hosts do we need?");
  await page.locator(".pe-send").click();
  const again = page.getByRole("button", { name: /try again|retry/i }).last();
  await again.waitFor({ timeout: 20000 }); await again.click();
  await page.getByText("Three hosts would be comfortable.").waitFor({ timeout: 20000 });
  assert.equal(rows(`select count(*) c from planning_messages where event_id='${first.id}' and role='user' and content='How many hosts do we need?'`)[0].c, 1);
});
await check("stop ends the reply and the composer is ready again", async () => {
  await queueReplies({ text: "word ".repeat(400), chunk: 10, delayMs: 30 });
  await page.locator(".pe-composer textarea").fill("Tell me everything");
  await page.locator(".pe-send").click();
  await page.locator(".pe-send--stop").waitFor(); await page.waitForTimeout(400);
  await page.locator(".pe-send--stop").click();
  await page.locator(".pe-send:not(.pe-send--stop)").waitFor({ timeout: 5000 });
});
await check("rename: focus goes to the field, the list updates, no console errors", async () => {
  await page.goto(`${BASE}/my-events`); await settled(page); page.problems.length = 0;
  await page.getByRole("button", { name: /rename|options|more/i }).first().click();
  const item = page.getByRole("button", { name: /^rename/i }).last();
  if (await item.isVisible()) await item.click();
  const input = page.locator("dialog input, [role=dialog] input").first(); await input.waitFor();
  assert.equal(await input.evaluate((el) => el === document.activeElement), true);
  await input.fill("Neighbours’ Table"); await input.press("Enter");
  await page.getByText("Neighbours’ Table").first().waitFor();
  assert.equal(current().title, "Neighbours’ Table");
  assert.deepEqual(page.problems, []);
});
await check("no update-depth or page errors in the whole run", async () => {
  assert.deepEqual(page.problems.filter((x) => /depth|Minified|Hydration|TypeError/i.test(x)), []);
});
void event;
console.log(`${count} passed, ${failures.length} failed`);
await browser.close();
process.exitCode = failures.length ? 1 : 0;
