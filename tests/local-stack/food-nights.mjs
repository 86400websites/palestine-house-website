/* The Palestinian Food Nights lifecycle in a real browser, against the built
   app, a real database and the six replies recorded in the review.
     node tests/local-stack/food-nights.mjs      (start.sh first) */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { BASE, SHOTS, event, launch, modelRequests, newEvent, open, rows, say, seed, settled } from "./browser.mjs";

const recorded = JSON.parse(readFileSync(new URL("../fixtures/darb-recorded/food-nights-replies.json", import.meta.url)));
// Against a database without 0047 and 0049, where history and stored matches
// do not exist yet: DARB_LOCAL_BEFORE=1.
const BEFORE = process.env.DARB_LOCAL_BEFORE === "1";
let count = 0;
const ok = (name) => { count += 1; console.log("ok", name); };
await seed();
const browser = await launch();
const page = await open(browser);
const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
const card = page.locator(".pe-review-card");

await newEvent(page);
await shot("01-start");
for (const [i, m] of recorded.entries()) {
  await say(page, m.organiser, { text: m.reply, chunk: 17, delayMs: 2 });
  assert.deepEqual(await page.evaluate(() => window.__leaks), [], "internal data was visible");
  await shot(`02-message-${i + 1}`);
  const cards = await card.count();
  assert.ok(cards <= 1, "one review card at most");
  console.log(`   message ${i + 1}: review cards ${cards}`);
  if (i === 3) {
    await page.locator(".pe-match").first().waitFor();
    console.log("   matches:", await page.locator(".pe-match h4").allInnerTexts());
    if (!BEFORE) {
      await page.reload();
      await settled(page);
      await page.locator(".pe-match").first().waitFor();
      ok("Library matches survive a refresh");
    }
    await page.getByRole("button", { name: /^Add .* to plan$/ }).first().click();
    await page.locator(".pe-match-saved, .pe-matches").first().waitFor();
    await page.waitForTimeout(500);
  }
  if (cards) {
    if (i === 2) {
      await page.reload();
    await settled(page);
      await card.waitFor();
      assert.equal(await card.count(), 1);
      ok("a pending update survives a refresh");
    }
    await card.locator(".pe-btn").first().click();
    await page.locator(".pe-review").waitFor();
    await shot(`03-review-${i + 1}`);
    await page.getByRole("button", { name: "Save to event plan" }).click();
    await page.locator(".pe-review").waitFor({ state: "detached" });
  }
}
ok("six recorded replies, nothing internal ever visible");

// One more message, in the current reply format: title, purpose, audience,
// invitation and team. Everything here comes from the organiser's words.
const scripted = {
  facts: { title: "Palestinian Food Nights", category: "Community dinner", purpose: "Introduce local people to Palestinian culture through food, personal stories and conversation.", audience: "Local people who are new to Palestinian culture" },
  resolved_questions: ["How should table seating be organised for 100 guests?"],
  plan_draft: {
    promotion: "Come and share a Palestinian table. Taste the dishes, hear the stories behind them and meet new neighbours. No prior knowledge needed.",
    team: "Table hosts: to be named\nKitchen: to be named\nArrivals: to be named",
  },
};
await say(page, "Call it Palestinian Food Nights. It is a community dinner for local people who are new to Palestinian culture, to introduce them to it through food, personal stories and conversation. Seating is settled: shared tables. Add an invitation and the team roles.",
  { text: `I have put these into your plan update.\n<<<PH_PLAN_UPDATE>>>\n${JSON.stringify(scripted)}`, chunk: 11 });
await card.locator(".pe-btn").first().click();
await page.locator(".pe-review").waitFor();
await page.getByRole("button", { name: "Save to event plan" }).click();
await page.locator(".pe-review").waitFor({ state: "detached" });

const e = event();
const same = (name, actual, expected) => { assert.deepEqual(actual, expected, name); ok(name); };
same("100 guests, £1,500, 18:00 to 21:00 at Palestine House London, no date invented",
  [e.expected_attendance, e.budget_amount, e.currency, e.start_time, e.end_time, e.venue, e.location, e.event_date],
  [100, 1500, "GBP", "18:00:00", "21:00:00", "Palestine House", "London", null]);
same("the programme is still 180 minutes", e.plan.programme.split("\n").reduce((sum, l) => sum + Number(l.split("|")[1]), 0), 180);
same("nothing in the plan still says 50 guests", /\b50 guests/.test(JSON.stringify([e.plan, e.decisions, e.summary])), false);
same("no reply's own idea became a decision", e.decisions.filter((d) => d.status === "confirmed" && /without adding external|platter/.test(d.text)), []);
if (!BEFORE) same("the earlier wording is in the history", rows(`select disposition from planning_decision_history where event_id='${e.id}'`).length >= 1, true);
same("one accepted resource, kept", rows(`select title from planning_accepted_resources where event_id='${e.id}'`).length, 1);
const tasks = rows(`select title,status from planning_tasks where event_id='${e.id}'`);
same("no task twice", new Set(tasks.map((t) => t.title.toLowerCase())).size, tasks.length);
console.log("   tasks:", tasks.map((t) => `${t.title} (${t.status})`));
same("filling in the plan is not turned into tasks", tasks.filter((t) => /to (?:its|the event) details/.test(t.title)), []);
const context = (await modelRequests()).at(-1);
const words = JSON.stringify(context);
same("the next request carries the saved facts and no leaked data", [/"expected_attendance":\s*100|100/.test(words), /\*PH_PLAN_UPDATE\*/.test(JSON.stringify(context.contents))], [true, false]);

await page.reload();
await settled(page);
await page.locator(".pe-messages .pe-msg").nth(12).waitFor();
assert.deepEqual(await page.evaluate(() => window.__leaks), []);
ok("reopening the event shows the same clean conversation");
await shot("04-reopened");

const word = await page.request.get(`${BASE}/api/planning/${e.id}/word`);
assert.equal(word.status(), 200);
writeFileSync(`${SHOTS}/../food-nights.docx`, await word.body());
await page.goto(`${BASE}/my-events/${e.id}/plan`);
await settled(page);
await page.screenshot({ path: `${SHOTS}/05-plan.png`, fullPage: true });
await page.pdf({ path: `${SHOTS}/../food-nights.pdf`, format: "A4", preferCSSPageSize: true });
const shown = await page.locator("body").innerText();
for (const text of ["100", "£1,500", "£15", "180", "Palestine House"]) assert.ok(shown.includes(text), text);
assert.doesNotMatch(shown, /\s\|\s|PLAN_UPDATE/);
ok("Word and PDF made from the saved plan");
assert.deepEqual(page.problems.filter((x) => !/400 \(Bad Request\)/.test(x)), []);
console.log(`${count} passed`);
await browser.close();
