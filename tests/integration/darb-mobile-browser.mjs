/* Local browser fixture using real Darb components with mocked data/actions.
   No Supabase, external provider, or network access is used. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
const require = createRequire(import.meta.url);
const esbuild = require(path.resolve("node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild"));
const { chromium } = require("@playwright/test");
const fixture = path.resolve("tests/fixtures/darb-mobile");
const output = path.resolve(".playwright-mcp/darb-mobile");
await mkdir(output, { recursive: true });
const shim = (name) => `export { ${name} as default } from ${JSON.stringify(path.join(fixture,"mocks.tsx"))};`;
const bundle = await esbuild.build({ entryPoints: [path.join(fixture,"entry.tsx")], bundle:true, write:false, platform:"browser", format:"iife", jsx:"automatic", target:"es2022", logLevel:"silent", plugins:[{
  name:"fixture-only-mocks", setup(build) {
    build.onResolve({ filter:/^@\/lib\/planning\/actions$/ }, () => ({ path:path.join(fixture,"actions.ts") }));
    build.onResolve({ filter:/^next\/(link|image|navigation)$/ }, (args) => ({ path:args.path, namespace:"next-fixture" }));
    build.onLoad({ filter:/.*/, namespace:"next-fixture" }, (args) => ({ contents:args.path === "next/navigation" ? `export { useRouter } from ${JSON.stringify(path.join(fixture,"mocks.tsx"))};` : shim(args.path === "next/link" ? "Link" : "Image"), loader:"tsx", resolveDir:fixture }));
  },
}] });
const css = (await Promise.all(["src/styles/workspace-v2.css","src/styles/planning.css"].map((file) => readFile(file,"utf8")))).join("\n");
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}button,input,textarea,select{font:inherit}.fixture-header{height:64px;padding:20px;background:#faf8f1}.pw-root{--pw-header-h:64px}</style><style>${css}</style></head><body><div class="fixture-header">PALESTINE HOUSE · LOCAL MOCK FIXTURE</div><div id="root"></div><script src="/fixture.js"></script></body></html>`;
const server = createServer((req,res) => {
  if (req.url === "/fixture.js") { res.writeHead(200,{"content-type":"application/javascript"}); res.end(bundle.outputFiles[0].text); return; }
  if (req.url?.startsWith("/api/planning/") && req.url.endsWith("/word")) { res.writeHead(200,{"content-type":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","content-disposition":"attachment; filename=mock-plan.docx"}); res.end("synthetic fixture only"); return; }
  if (req.url?.startsWith("/assets/")) { res.writeHead(404); res.end(); return; }
  res.writeHead(200,{"content-type":"text/html; charset=utf-8"}); res.end(html);
});
await new Promise((resolve) => server.listen(0,"127.0.0.1",resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless:true });
try {
  const page = await browser.newPage({ viewport:{ width:390,height:844 }, acceptDownloads:true });
  page.setDefaultTimeout(8000);
  await page.route("**/*", (route) => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(`${base}/my-events`);
  if (!process.argv.includes("--before")) await page.screenshot({ path:path.join(output,"after-my-events-390.png"), fullPage:true, animations:"disabled" });
  await page.getByRole("link",{ name:"Plan an Event" }).click();
  if (!process.argv.includes("--before")) await page.screenshot({ path:path.join(output,"after-new-event-390.png"), fullPage:true, animations:"disabled" });
  await page.getByLabel("Describe your event").fill("Palestinian food and storytelling for local neighbours.");
  await page.getByRole("button",{ name:"Start planning" }).click();
  await page.waitForURL(/\/my-events\/[^/?]+/);
  await page.getByText(/For your food and storytelling evening/).waitFor();
  await page.getByRole("button",{ name:"Review plan update" }).first().waitFor();
  if (process.argv.includes("--before")) {
    await page.screenshot({ path:path.join(output,"before-390.png"), fullPage:true });
    await page.getByRole("button",{ name:"Review plan update" }).first().click();
    await page.screenshot({ path:path.join(output,"before-review-390.png"), fullPage:true });
    console.log("Captured local mock baseline at 390px.");
  } else {
    const widths = [320,375,390,430,768,1440];
    for (const width of widths) {
      await page.setViewportSize({ width,height:844 });
      const sizes = await page.evaluate(() => ({ document:document.documentElement.scrollWidth, viewport:document.documentElement.clientWidth, composer:document.querySelector(".pe-composer")?.getBoundingClientRect().toJSON() }));
      assert.ok(sizes.document <= sizes.viewport, `horizontal overflow at ${width}: ${sizes.document}/${sizes.viewport}`);
      assert.ok(sizes.composer && sizes.composer.left >= 0 && sizes.composer.right <= width, `composer clipped at ${width}`);
      const badge = await page.locator(".pe-beta-badge").first().evaluate((el) => ({ text:el.textContent, width:el.getBoundingClientRect().width, scroll:el.scrollWidth }));
      assert.equal(badge.text,"Beta"); assert.ok(badge.width + 1 >= badge.scroll, `Beta label clipped at ${width}`);
      if (width <= 430) {
        for (const selector of [".pe-conversation-back", ".pe-toolbar-action", ".pe-send", ".pe-reply-choice", ".pe-reply-other", ".pe-review-card .pe-btn"]) {
          const dimensions = await page.locator(selector).first().boundingBox();
          assert.ok(dimensions && dimensions.height >= 43.5, `${selector} touch target too short at ${width}`);
        }
      }
      await page.screenshot({ path:path.join(output,`after-${width}.png`), fullPage:true, animations:"disabled" });
      await page.getByRole("button",{ name:"Review plan update" }).first().click();
      const review = page.locator("dialog[open]");
      await review.evaluate(async (el) => { await Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => undefined))); });
      const dialogBox = await review.boundingBox();
      assert.ok(dialogBox && dialogBox.x >= -1 && dialogBox.x + dialogBox.width <= width + 1, `review overflows at ${width}`);
      await page.locator("dialog[open]").getByRole("button",{ name:"Close" }).click();
    }
    await page.setViewportSize({ width:390,height:844 });
    await page.getByRole("button",{ name:"Review plan update" }).first().click();
    await page.screenshot({ path:path.join(output,"after-review-390.png"), fullPage:true, animations:"disabled" });
    // The venue suggestion is declined: the saved venue must stay.
    const venue = page.locator(".pe-review-tick", { hasText:"Venue" });
    assert.match(await venue.innerText(),/Palestine House[\s\S]*Community Hall/);
    await venue.getByRole("checkbox").uncheck();
    await page.getByRole("button",{ name:"Save to event plan" }).click();
    await page.getByText("Saved to event plan.").waitFor();
    await page.getByRole("button",{ name:"Add [Sample] Film to plan" }).click();
    await page.getByText("Added to your plan’s resources.").waitFor();
    const selected = await page.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")));
    assert.equal(selected.event.acceptedResources[0].title,"[Sample] Film");
    assert.match(selected.event.plan.programme,/Shared dinner/);
    await page.getByRole("button",{ name:"Use brief personal stories" }).click();
    await page.getByRole("button",{ name:"Review plan update" }).first().waitFor();
    await page.getByRole("button",{ name:"Review plan update" }).first().click();
    await page.getByRole("button",{ name:"Dismiss all" }).click();
    await page.locator(".pe-review").waitFor({ state:"detached" });
    await page.getByRole("button",{ name:"Other / Write my own" }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.id),"pe-chat-input");
    await page.getByLabel("Message Darb").fill("I would like table hosts.");
    await page.getByRole("button",{ name:"Send message" }).click();
    await page.getByRole("button",{ name:"Review plan update" }).first().waitFor();
    await page.getByRole("button",{ name:"Review plan update" }).first().click();
    await page.getByRole("button",{ name:"Dismiss all" }).click();
    await page.locator(".pe-review").waitFor({ state:"detached" });
    await page.reload();
    await page.getByText(/For your food and storytelling evening/).first().waitFor();
    assert.equal(await page.getByRole("button",{ name:"Review plan update" }).count(),0);
    assert.equal(await page.getByRole("button",{ name:"Use brief personal stories" }).count(),0);
    await page.getByText("Reply in your own words, or ask Darb to repeat any options.").waitFor();
    const afterReload = await page.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")));
    assert.match(afterReload.event.plan.programme,/Shared dinner/);
    assert.equal(afterReload.event.acceptedResources[0].title,"[Sample] Film");
    await page.getByRole("button",{ name:/View Progress/ }).click();
    await page.getByRole("heading",{ name:"Your Planning Journey" }).waitFor();
    await page.screenshot({ path:path.join(output,"after-progress-390.png"), fullPage:false, animations:"disabled" });
    await page.getByRole("button",{ name:"Close" }).filter({ visible:true }).first().click();
    await page.getByRole("button",{ name:"Event Details" }).click();
    await page.getByRole("heading",{ name:"Event Details" }).waitFor();
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")));
    assert.equal(kept.event.venue,"Palestine House");
    assert.equal(kept.event.proposals.length,0);
    await page.getByText("Confirmed decisions",{ exact:false }).click();
    await page.getByText("Use shared tables",{ exact:true }).waitFor();
    await page.screenshot({ path:path.join(output,"after-event-details-390.png"), fullPage:false, animations:"disabled" });
    await page.getByRole("button",{ name:"Close" }).filter({ visible:true }).first().click();
    await page.getByRole("button",{ name:"More options" }).click();
    await page.getByRole("button",{ name:"Export Event Plan" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("link",{ name:"Download Word (.docx)" }).click();
    assert.match((await download).suggestedFilename(),/mock-plan\.docx/);
    await page.getByRole("button",{ name:"Close" }).filter({ visible:true }).first().click();
    await page.getByLabel("Message Darb").fill("[fixture failure] Please continue.");
    await page.getByRole("button",{ name:"Send message" }).click();
    await page.getByText("The connection dropped. Please retry.").waitFor();
    await page.getByRole("button",{ name:"Retry" }).last().click();
    await page.getByRole("button",{ name:"Review plan update" }).first().waitFor();
    await page.getByLabel("Message Darb").fill("One more planning question.");
    await page.getByRole("button",{ name:"Send message" }).click();
    await page.getByRole("button",{ name:"Stop generating" }).waitFor();
    await page.locator(".pe-chat-scroll").evaluate((el) => { el.scrollTop=0; el.dispatchEvent(new Event("scroll")); });
    await page.getByRole("button",{ name:"Send message" }).waitFor();
    assert.ok(await page.locator(".pe-chat-scroll").evaluate((el) => el.scrollTop < 4),"reading position moved during streaming");
    await page.getByRole("button",{ name:"Latest messages" }).click();
    await page.getByLabel("Message Darb").fill("كيف ننظم الأمسية بالطعام والحكايات؟");
    await page.getByRole("button",{ name:"Send message" }).click();
    await page.getByText(/يمكن أن تجمع الأمسية/).waitFor();
    await page.goto(`${base}${new URL(page.url()).pathname}?ar=1`);
    await page.getByText(/يمكن أن تجمع الأمسية/).waitFor();
    assert.ok(await page.locator('.pe-msg-bubble[dir="rtl"]').count());
    assert.equal(await page.locator('.pe-beta-notice').getAttribute('dir'),'rtl');
    for (const width of widths) {
      await page.setViewportSize({ width,height:844 });
      const rtl = await page.evaluate(() => ({ page:document.documentElement.scrollWidth, viewport:document.documentElement.clientWidth, reply:document.querySelector('.pe-msg-bubble[dir="rtl"]')?.getAttribute('dir') }));
      assert.ok(rtl.page <= rtl.viewport, `RTL horizontal overflow at ${width}`);
      assert.equal(rtl.reply,"rtl");
      if (width === 390 || width === 1440) await page.screenshot({ path:path.join(output,`after-arabic-${width}.png`), fullPage:false, animations:"disabled" });
    }
    await page.setViewportSize({ width:390,height:844 });
    // Viewport resizing approximates reduced available space; it is not a
    // physical keyboard or mobile-device test.
    await page.evaluate(() => {
      const key = "darb-local-browser-fixture"; const state = JSON.parse(localStorage.getItem(key));
      state.pendingDrafts.push({ id:"long-local-draft", draft:{ programme:"Welcome | 30", event_day:"Dinner | 90", logistics:"Check accessible seating", budget_breakdown:"Food | 600 | estimate" }, basePlan:state.event.plan, baseVersion:state.event.version, createdAt:new Date().toISOString() });
      localStorage.setItem(key,JSON.stringify(state));
    });
    await page.reload();
    await page.setViewportSize({ width:390,height:500 });
    await page.waitForFunction(() => document.querySelector(".pe-composer")?.getBoundingClientRect().bottom <= innerHeight);
    await page.locator(".pe-review-card .pe-btn").last().click(); // Arabic conversation, Arabic labels
    const modal = page.locator("dialog[open]");
    await modal.evaluate(async (el) => { await Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => undefined))); });
    const bounds = await modal.evaluate((el) => ({ rect:el.getBoundingClientRect().toJSON(), scrollable:el.scrollHeight > el.clientHeight, viewport:innerHeight }));
    assert.ok(bounds.rect.top >= -1 && bounds.rect.bottom <= bounds.viewport + 1, `review modal exceeds reduced viewport: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.scrollable,"long review is not scrollable");
    const actions = await modal.locator(".pe-dialog-actions").boundingBox();
    assert.ok(actions && actions.y >= 0 && actions.y + actions.height <= 501, "review actions are not visible");
    await page.screenshot({ path:path.join(output,"after-review-short-390.png"), fullPage:false, animations:"disabled" });
    // Simulate a newer saved event in another tab; this fixture deliberately
    // fails closed rather than pretending the stale draft was accepted.
    await page.evaluate(() => { const key="darb-local-browser-fixture"; const state=JSON.parse(localStorage.getItem(key)); state.event.version += 1; localStorage.setItem(key,JSON.stringify(state)); });
    await page.locator(".pe-review ~ .pe-dialog-actions .pe-btn--primary, dialog[open] .pe-dialog-actions .pe-btn--primary").first().click();
    await page.getByText(/تغيّرت الخطة بعد إنشاء هذا الاقتراح/).waitFor();
    assert.equal(await page.locator("dialog[open]").count(),1);
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")).pendingDrafts.some((d) => d.id === "long-local-draft")), "conflict must preserve the pending draft");
    await page.locator("dialog[open]").locator("header button, .pe-dialog-close, .pe-icon-button").first().click();
    await page.setViewportSize({ width:390,height:844 });
    await page.getByRole("link",{ name:"Back to My Events" }).click();
    await page.getByRole("heading",{ name:"My Events" }).waitFor();
    await page.getByRole("link",{ name:"Continue Planning" }).click();
    await page.locator("#pe-chat-input").waitFor();
    await page.locator(".pe-review-card .pe-btn").last().waitFor();
    console.log(`PASS: mocked browser flow at ${widths.join(", ")}px; fixture Word download; no external services.`);
  }
  for (const surface of ["details", "plan"]) {
    const p = await browser.newPage({ viewport:{ width:1000,height:850 } });
    await p.route("**/*", (route) => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await p.goto(`${base}/my-events/00000000-0000-4000-8000-000000000001`);
    const seed = await page.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")));
    await p.evaluate((b) => {
      const key="darb-local-browser-fixture";
      b.event.expectedAttendance=50; b.event.budgetAmount=1500; b.event.currency="GBP"; b.event.category="supper_club";
      b.tasks=[{id:"a",title:"Seat 50 guests at five tables",stage:"logistics",status:"todo",source:"user",dueDate:null,completedAt:null},{id:"b",title:"Completed for 50 guests",stage:"logistics",status:"done",source:"user",dueDate:null,completedAt:"2026-12-01"},{id:"c",title:"Book photographer",stage:"logistics",status:"todo",source:"user",dueDate:null,completedAt:null}];
      localStorage.setItem(key,JSON.stringify(b));
    }, seed);
    if (surface === "plan") await p.goto(`${base}/my-events/00000000-0000-4000-8000-000000000001/plan`);
    else { await p.reload(); await p.getByRole("button",{name:"Event Details"}).click(); }
    await p.locator("#pe-f-expected_attendance").fill("100");
    await p.getByRole("button",{name:"Review attendance change"}).click();
    const review = p.getByRole("dialog",{name:"Review attendance change"});
    await review.getByLabel("Revised task").fill("Confirm suitable seating for 100 guests");
    await review.getByRole("button",{name:"Save attendance and revisions"}).click();
    await review.waitFor({state:"detached"});
    await p.reload();
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("darb-local-browser-fixture")));
    assert.equal(saved.event.expectedAttendance,100); assert.equal(saved.event.budgetAmount,1500); assert.equal(saved.event.budgetAmount/saved.event.expectedAttendance,15);
    if (surface === "plan") {
      await p.getByText(/£15 per attendee, for 100 guests/).waitFor();
      assert.equal(await p.locator("#pe-f-category").inputValue(), "Supper club");
      assert.equal(saved.event.category, "supper_club");
    }
    assert.deepEqual(saved.tasks.map((t) => t.title),["Confirm suitable seating for 100 guests","Completed for 50 guests","Book photographer"]);
    await p.close();
    console.log(`PASS: ${surface} attendance review preserves completed and unrelated tasks`);
  }
} finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
