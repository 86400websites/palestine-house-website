/* Shared helpers for the local browser journeys. Local addresses only. */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

export const BASE = process.env.DARB_LOCAL_APP || "http://127.0.0.1:3100";
export const SHOTS = process.env.DARB_LOCAL_SHOTS || "/tmp/darb-local-run/shots";
mkdirSync(SHOTS, { recursive: true });
export const OWNER = { id: "11111111-1111-4111-8111-111111111111", email: "organiser@example.test", name: "Layla Example" };
export const OTHER = { id: "22222222-2222-4222-8222-222222222222", email: "other@example.test", name: "Other Example" };
export const sql = (text) =>
  execFileSync("psql", ["-h", "127.0.0.1", "-p", process.env.DARB_LOCAL_PGPORT || "55432", "-U", "postgres", "-qXtA", "-v", "ON_ERROR_STOP=1", "darb"], { input: text, encoding: "utf8" }).trim();
export const rows = (query) => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (${query}) t`));
const control = async (path, value) => {
  const options = value === undefined ? {} : { method: "POST", body: JSON.stringify(value) };
  return (await fetch(`http://127.0.0.1:4480${path}`, options)).json();
};
export const queueReplies = (...replies) => control("/replies", replies.map((r) => (typeof r === "string" ? { text: r } : r)));
export const modelRequests = () => control("/requests");

/* Two approved accounts and a small catalogue, added once. The "(Sample)"
   records are those of the recorded review; the others are test entries. */
export async function seed() {
  sql("update public.planning_ai_policy set per_minute=20, per_day=500, project_daily_cap=5000; update public.planning_ai_turns set created_at = created_at - interval '2 minutes';");
  await control("/user", OWNER);
  await control("/user", OTHER);
  if (sql("select count(*) from public.darb_ai_catalogue") !== "0") return;
  const add = (collection, category, title, minutes, languages, city, keywords) => {
    const film = collection === "films";
    const own = film
      ? `'Test Maker','link','https://example.test/film',null,${minutes},null,null`
      : `null,null,null,'${city}',null,'private.contact@example.test','+44 7700 900123'`;
    sql(`with e as (
      insert into public.program_library_entries(collection,title,category_id,languages,is_published,published_at,creator,source,external_url,city,duration_minutes,email,mobile)
      select '${collection}','${title}',c.id,'${languages}',true,now(),${own}
      from public.program_library_categories c where c.collection='${collection}' and c.name='${category}'
      returning id, updated_at)
    insert into public.darb_ai_catalogue(entry_id,approved,source_updated_at,expires_at,title,category,languages,city,duration_minutes,keywords)
    select id,true,updated_at,now()+interval '90 days','${title}','${category}','${languages}','${city}',${minutes},'${keywords}' from e;`);
  };
  add("speakers", "Oral history", "Dr. Nabil Zahr (Sample)", null, "English, Arabic", "London", "sample, oral history, storytelling");
  add("films", "Documentary", "Songs for the Love of Palestine (Sample)", 52, "Arabic, English", "", "sample, music, heritage");
  add("artists", "Musician", "Oud Evenings (Local test entry)", null, "Arabic, English", "London", "oud, live music, dinner, storytelling");
  add("speakers", "Educator", "Recipes and Memory Circle (Local test entry)", null, "English", "London", "food, recipes, family stories");
}

export const launch = () => chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

/* Everything the organiser can see while a reply arrives, sampled per frame. */
function watchForLeaks() {
  window.__leaks = [];
  const bad = /PLAN_UPDATE|"(?:facts|decisions|open_questions|plan_draft|next_step|resolved_questions)"\s*:|\[Choice/i;
  const look = () => {
    for (const node of document.querySelectorAll(".pe-messages .pe-msg:not(.pe-msg--user)")) {
      const found = node.innerText.match(bad);
      if (found) window.__leaks.push(node.innerText.slice(Math.max(0, found.index - 40), found.index + 80));
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

export async function open(browser, { width = 1440, height = 900, user = OWNER, locale = "en-GB", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale, reducedMotion: "reduce", ...more });
  context.setDefaultTimeout(10000);
  const page = await context.newPage();
  page.problems = [];
  page.on("console", (m) => { if (m.type() === "error" && !/\/assets\/|\/favicon\.ico$/.test(m.location().url)) page.problems.push(`${m.text()} ${m.location().url}`); }); // public/ is not in every copy, and the browser guesses favicon.ico although the page names icon.svg
  page.on("pageerror", (e) => page.problems.push(`${String(e)} on ${page.url()}`));
  await page.addInitScript(watchForLeaks);
  if (user) {
    await page.goto(`${BASE}/login?next=/my-events`);
    await page.waitForLoadState("networkidle");
    const form = page.locator("form:visible").filter({ has: page.locator('input[type="password"]') }).first();
    await form.locator('input[type="email"]').fill(user.email);
    await form.locator('input[type="password"]').fill("local-only-password");
    await form.locator('button[type="submit"]').click();
    await page.waitForURL((u) => u.pathname.startsWith("/my-events"), { timeout: 10000 });
  }
  return page;
}

/* React keeps a hidden streamed copy for a moment before it takes its place. */
export const settled = async (page) => {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'));
};
export const idle = (page) =>
  page.waitForFunction(() => document.querySelector(".pe-send") && !document.querySelector(".pe-send--stop") && !document.querySelector(".pe-messages [aria-busy='true']"), null, { timeout: 20000 });

export async function say(page, text, ...replies) {
  await queueReplies(...replies);
  const bubbles = ".pe-messages .pe-msg-bubble";
  const before = await page.locator(bubbles).count();
  await page.locator(".pe-composer textarea").fill(text);
  await page.locator(".pe-send").click();
  await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length > n || document.querySelector(".pe-consent"), [bubbles, before]);
  const consent = page.locator(".pe-consent .pe-btn--primary");
  if (await consent.isVisible()) await consent.click();
  await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length >= n + 2, [bubbles, before], { timeout: 20000 });
  await idle(page);
}

export const event = () => rows("select * from public.planning_events order by created_at desc limit 1")[0];
export async function newEvent(page) {
  await page.goto(`${BASE}/my-events/new`);
  await settled(page);
  await page.locator(".pe-start-skip").click();
  await page.waitForURL(/my-events\/[0-9a-f-]{36}/);
  await settled(page);
  return event();
}
