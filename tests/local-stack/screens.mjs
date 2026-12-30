/* Layout on every width of the brief, plus short windows, measured in a real
   browser on a long conversation (run food-nights.mjs first). */
import { BASE, SHOTS, launch, open, queueReplies, rows, settled } from "./browser.mjs";

const SIZES = [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1024, 768], [1440, 900], [390, 420], [844, 390], [1280, 520]];
const [event] = rows("select id from planning_events where title='Palestinian Food Nights' order by created_at desc limit 1");
const chat = `${BASE}/my-events/${event.id}`;
const browser = await launch();
const problems = [];

/* Text and controls that stick out sideways, and controls under 44px. */
const measure = (scope) => {
  const root = document.querySelector(scope) ?? document.body;
  const small = [...root.querySelectorAll("button, a[href], input:not([type=checkbox]), select, summary, textarea")].filter((el) => {
    const r = el.getBoundingClientRect();
    const inline = el.tagName === "A" && el.closest("p, li:not(.pe-row)") && getComputedStyle(el).display === "inline";
    return r.width && r.height && !inline && getComputedStyle(el).visibility !== "hidden" && !el.closest(".pw-sr-only") && !el.classList.contains("pw-sr-only") && (r.height < 43.5 || r.width < 43.5);
  }).map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} “${(el.innerText || el.ariaLabel || "").trim().slice(0, 30)}”`);
  return { sideways: document.documentElement.scrollWidth - innerWidth, small: [...new Set(small)] };
};

const contexts = await Promise.all([0, 1, 2].map(() => open(browser, { width: 390, height: 844, hasTouch: true })));
async function run(page, [width, height]) {
  const name = `${width}x${height}`;
  const bad = (text) => problems.push(`${name}: ${text}`);
  const check = async (where, scope) => {
    const m = await page.evaluate(measure, scope);
    if (m.sideways > 0) bad(`${where} is ${m.sideways}px too wide`);
    if (m.small.length) bad(`${where} small targets: ${m.small.join(" ; ")}`);
  };
  const shot = (what, full = false) => page.screenshot({ path: `${SHOTS}/screen-${name}-${what}.png`, fullPage: full });
  await page.setViewportSize({ width, height });

  await page.goto(chat);
  await settled(page);
  await page.waitForTimeout(250);
  const layout = await page.evaluate(() => {
    const list = document.querySelector(".pe-chat-scroll");
    const composer = document.querySelector(".pe-composer").getBoundingClientRect();
    return { pageScroll: document.documentElement.scrollHeight - innerHeight, list: list.clientHeight, overflow: list.scrollHeight > list.clientHeight, fromEnd: list.scrollHeight - list.scrollTop - list.clientHeight, top: composer.top, bottom: composer.bottom, inner: innerHeight };
  });
  if (layout.pageScroll > 1) bad(`page itself scrolls ${layout.pageScroll}px (blank space)`);
  if (!layout.overflow || layout.list < 90) bad(`conversation area ${layout.list}px`);
  if (layout.fromEnd > 4) bad(`opened ${Math.round(layout.fromEnd)}px above the latest message`);
  if (layout.top < 0 || layout.bottom > layout.inner + 0.5) bad("composer outside the window");
  await check("conversation", ".pe-conversation");
  if (await page.evaluate(() => { const h = document.querySelector(".pe-beta-shell"); return [...h.querySelectorAll("a, button")].some((el) => el.getBoundingClientRect().bottom > h.getBoundingClientRect().bottom + 1); })) bad("header wraps");
  await shot("chat");

  await page.evaluate(() => { document.querySelector(".pe-chat-scroll").scrollTop = 0; });
  await page.locator(".pe-scroll-latest").click();
  await page.waitForTimeout(350);
  if (await page.evaluate(() => { const l = document.querySelector(".pe-chat-scroll"); return l.scrollHeight - l.scrollTop - l.clientHeight > 4; })) bad("“Latest messages” does not reach the end");

  for (const [label, panel] of [["View Progress", "progress"], ["Event Details", "details"]]) {
    await page.getByRole("button", { name: new RegExp(label) }).first().click();
    const dialog = page.locator("dialog[open]");
    await dialog.waitFor();
    await page.waitForTimeout(150);
    const box = await dialog.boundingBox();
    if (box.x < 0 || box.y < -1 || box.x + box.width > width + 1 || box.y + box.height > height + 1) bad(`${panel} dialog outside the window ${JSON.stringify(box)}`);
    const reach = await dialog.evaluate((d) => {
      const scroller = [d, ...d.querySelectorAll("*")].find((el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY));
      return scroller ? true : d.scrollHeight <= d.clientHeight + 1;
    });
    if (!reach) bad(`${panel} dialog content cannot be scrolled`);
    for (const b of await dialog.locator(".pe-dialog-actions button").all()) {
      const r = await b.boundingBox();
      if (r && (r.y < 0 || r.y + r.height > height)) bad(`${panel} action below the window`);
    }
    await check(`${panel} dialog`, "dialog[open]");
    await shot(panel);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" }).catch(() => page.locator("dialog[open]").waitFor({ state: "hidden" }));
  }
  for (const [where, url, scope] of [["plan", `${chat}/plan`, ".pw-main"], ["editor", `${chat}/plan?edit=1`, ".pw-main"], ["list", `${BASE}/my-events`, ".pw-main"], ["new", `${BASE}/my-events/new`, ".pw-main"]]) {
    await page.goto(url);
    await settled(page);
    await check(where, scope);
    await shot(where, where === "plan" || where === "editor");
  }
  console.log("measured", name);
}
const queue = [...SIZES];
await Promise.all(contexts.map(async (page) => { while (queue.length) await run(page, queue.shift()); }));

// A reply arriving must not move what the reader is looking at, nor pull a
// reader who has scrolled up back down.
const page = contexts[0];
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(chat);
await settled(page);
await queueReplies({ text: "One more idea for the welcome table. ".repeat(120), chunk: 12, delayMs: 15 });
await page.locator(".pe-composer textarea").fill("Any idea for the welcome table?");
await page.locator(".pe-send").click();
await page.locator(".pe-send--stop").waitFor();
const seen = await page.evaluate(async () => {
  const list = document.querySelector(".pe-chat-scroll");
  const composer = document.querySelector(".pe-composer");
  const tops = new Set();
  let shift = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) shift += e.value; }).observe({ type: "layout-shift", buffered: false });
  const until = performance.now() + 900;
  while (performance.now() < until) { tops.add(Math.round(composer.getBoundingClientRect().top)); await new Promise(requestAnimationFrame); }
  const following = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  return { composerPositions: tops.size, following, shift };
});
await page.mouse.move(195, 400);
await page.mouse.wheel(0, -60);
await page.waitForTimeout(150);
const reading = await page.evaluate(() => document.querySelector(".pe-chat-scroll").scrollTop);
await page.waitForTimeout(500);
seen.stayed = Math.abs(await page.evaluate(() => document.querySelector(".pe-chat-scroll").scrollTop) - reading) < 3 && await page.locator(".pe-send--stop").isVisible();
console.log("streaming", seen);
if (seen.composerPositions > 1 || !seen.following || !seen.stayed || seen.shift > 0.1) problems.push(`streaming: ${JSON.stringify(seen)}`);
const errors = contexts.flatMap((p) => p.problems).filter((x) => !/400 \(Bad Request\)|net::ERR_ABORTED/.test(x));
if (errors.length) problems.push(`console: ${[...new Set(errors)].join(" | ")}`);
console.log(problems.length ? problems.join("\n") : "no layout problems");
await browser.close();
process.exitCode = problems.length ? 1 : 0;
