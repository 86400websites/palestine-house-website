/* Synthetic fixture only: actual Word builder and printable React component.
   No database or AI calls. Run with pnpm exec tsx scripts/darb-mock-export-samples.tsx. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildPlanWord } from "../src/lib/planning/plan-word";
import { PePlanDocument } from "../src/components/planning/pe-plan-document";
import { PwToastProvider } from "../src/components/workspace-v2/pw-toast";
import { makeEvent } from "../tests/unit/planning-fixtures";

async function main() {
  // tsx uses the repository's preserved JSX setting outside Next's compiler.
  (globalThis as typeof globalThis & { React: typeof React }).React = React;
  const output = resolve(".playwright-mcp/darb-mock-samples");
  await mkdir(output, { recursive: true });
  const event = makeEvent({
    title: "MOCK — Palestine Food Nights", titleIsProvisional: false, category: "Communal dinner",
    purpose: "Introduce Palestinian culture through food and storytelling.", audience: "Local non-Palestinian community",
    expectedAttendance: 100, budgetAmount: 1500, currency: "GBP", venue: "Palestine House", location: "London",
    startTime: "18:00", endTime: "21:00", eventDate: null,
    plan: { programme: "Shared tables, personal stories and cultural conversation.",
      event_day: "Welcome | 30\nStories | 30\nCommunal dinner | 60\nDiscussion | 30",
      budget_breakdown: "Food | 1000 | estimate\nVenue | 250 | estimate" },
    decisions: [{ id: "fixture-1", stage: "idea", status: "confirmed", text: "Preserve shared tables and storytelling." }],
    openQuestions: [{ id: "fixture-2", stage: "logistics", text: "Confirm venue capacity and accessibility." }],
  });
  const generated = new Date("2026-12-28T12:00:00Z");
  await writeFile(resolve(output, "mock-food-nights-en.docx"), buildPlanWord(event, [], generated, "en"));
  await writeFile(resolve(output, "mock-food-nights-ar.docx"), buildPlanWord(event, [], generated, "ar"));
  const markup = renderToStaticMarkup(<PwToastProvider><PePlanDocument event={event} tasks={[]} /></PwToastProvider>);
  const css = (await Promise.all(["src/styles/workspace-v2.css", "src/styles/planning.css"].map((file) => readFile(file, "utf8")))).join("\n");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}\nbody{margin:0;font-family:Arial,sans-serif}.mock-banner{padding:8px;background:#ffdf9f;color:#111;font:600 14px Arial}@media print{.mock-banner{display:none}}</style></head><body><div class="mock-banner">SYNTHETIC FIXTURE — static printable plan, not a live conversation</div><div class="pw-root">${markup}</div></body></html>`;
  const logo = `data:image/png;base64,${(await readFile("public/assets/logo/ph-logo-lockup.png")).toString("base64")}`;
  const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    await page.locator("img").first().evaluate((image, src) => { image.removeAttribute("srcset"); image.setAttribute("src", src); }, logo);
    for (const width of [375, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      if (overflow) throw new Error(`Printable fixture overflows at ${width}px`);
      await page.screenshot({ path: resolve(output, `mock-printable-plan-mobile-${width}.png`), fullPage: true });
      console.log(`PASS: synthetic printable plan has no page-level horizontal overflow at ${width}px`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: resolve(output, "mock-printable-plan-desktop.png"), fullPage: true });
    await page.pdf({ path: resolve(output, "mock-food-nights-print.pdf"), format: "A4", printBackground: true });
  } finally { await browser.close(); }
  console.log(`Synthetic samples written to ${output}`);
}
void main();
