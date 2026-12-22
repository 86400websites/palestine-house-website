/* Guided fallback, plan export, and the curated resource links. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  findQuestion,
  nextGuidedQuestion,
  nextGuidedStage,
  parseGuidedAnswer,
} from "../../src/lib/planning/guided";
import { buildPlanText, planFileName } from "../../src/lib/planning/plan-text";
import { RESOURCES, STAGES } from "../../src/lib/planning/stages";
import { isRtlText } from "../../src/lib/planning/format";
import { makeEvent, task } from "./planning-fixtures";

const ROOT = join(__dirname, "..", "..");

test("guided mode asks the first unanswered question of the stage", () => {
  const ev = makeEvent({ description: "An evening of food and music" });
  assert.equal(nextGuidedQuestion(ev, "idea")?.id, "idea-category");
  assert.equal(nextGuidedQuestion(ev, "idea", new Set(["idea-category"]))?.id, "idea-purpose");
});

test("guided mode moves on to the next stage with open questions", () => {
  const ev = makeEvent({
    category: "Cultural evening",
    description: "x",
    purpose: "y",
    title: "Night",
    titleIsProvisional: false,
  });
  assert.equal(nextGuidedStage(ev), "audience");
});

test("answers are validated by type", () => {
  const count = findQuestion("aud-count")!;
  assert.deepEqual(parseGuidedAnswer(count, "50"), { ok: true, patch: { expected_attendance: 50 }, display: "50" });
  assert.equal(parseGuidedAnswer(count, "about fifty").ok, false);

  const budget = findQuestion("log-budget")!;
  const b = parseGuidedAnswer(budget, "1,200", { currency: "gbp" });
  assert.ok(b.ok && b.patch.budget_amount === 1200 && b.patch.currency === "GBP");
  assert.equal(parseGuidedAnswer(budget, "500", { currency: "" }).ok, false);

  assert.equal(parseGuidedAnswer(findQuestion("log-start")!, "25:00").ok, false);
  assert.equal(parseGuidedAnswer(findQuestion("log-date")!, "2027-03-14").ok, true);
  assert.equal(parseGuidedAnswer(findQuestion("idea-title")!, "   ").ok, false);
});

test("plan-section answers append to existing text", () => {
  const q = findQuestion("ppl-programme")!;
  const r = parseGuidedAnswer(q, "Closing song", { existingPlanText: "Welcome\nDinner" });
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.patch.plan, { programme: "Welcome\nDinner\nClosing song" });
});

test("plan text marks every missing section instead of inventing it", () => {
  const ev = makeEvent({ title: "Olive Evening", titleIsProvisional: false, expectedAttendance: 50 });
  const text = buildPlanText(ev, [task({ title: "Book the hall" }), task({ title: "Idea", status: "suggested" })], new Date("2026-12-12T00:00:00Z"));
  assert.match(text, /^Olive Evening\n=+/);
  assert.match(text, /Expected attendance: 50/);
  assert.match(text, /Venue: Not decided yet/);
  assert.match(text, /Total budget: Not decided yet/);
  assert.match(text, /\[ \] Book the hall/);
  assert.match(text, /Suggested \(not yet accepted\):\n  - Idea/);
  assert.match(text, /CONFIRMED DECISIONS\n-+\nNone yet/);
});

test("download file names are safe", () => {
  assert.equal(planFileName('Olive / Harvest: "Night"'), "Olive Harvest Night - plan.txt");
  assert.equal(planFileName("أمسية ثقافية"), "أمسية ثقافية - plan.txt");
  assert.equal(planFileName("///"), "Event plan - plan.txt");
});

test("Arabic text is detected for RTL rendering", () => {
  assert.equal(isRtlText("أريد تنظيم أمسية ثقافية"), true);
  assert.equal(isRtlText("A cultural evening for 50 people"), false);
  assert.equal(isRtlText("أمسية Palestine House ثقافية فلسطينية"), true);
});

test("every resource link is a verified internal guide route", () => {
  const seed = readFileSync(join(ROOT, "supabase/sql/migrations/0030_content_v2_cutover.up.sql"), "utf8");
  for (const r of Object.values(RESOURCES)) {
    const m = /^\/(setup|operate|program|support)\/([a-z0-9-]+)\/guide$/.exec(r.href);
    assert.ok(m, `${r.href} is not a guide route`);
    const [, section, slug] = m!;
    assert.ok(
      new RegExp(`'${slug}', '${section}-focus-areas'`).test(seed),
      `${slug} is not a ${section} topic in the 0030 manifest`,
    );
    assert.ok(
      existsSync(join(ROOT, "src/app/(platform)", section, "[topic]", "guide", "page.tsx")),
      `no guide route for ${section}`,
    );
  }
});

test("every stage has questions, checklist starters and at least one resource", () => {
  assert.equal(STAGES.length, 7);
  for (const s of STAGES) {
    assert.ok(s.questions.length > 0, s.key);
    assert.ok(s.checklist.length > 0, s.key);
    assert.ok(s.resources.length > 0, s.key);
    for (const q of s.questions) assert.ok(Boolean(q.field) !== Boolean(q.plan), q.id);
  }
});
