import assert from "node:assert/strict";
import test from "node:test";
import mammoth from "mammoth";
import { buildPlanText, planFileName } from "../../src/lib/planning/plan-text";
import { parseAiUpdate } from "../../src/lib/planning/updates";
import { mergeAiUpdate } from "../../src/lib/planning/memory";
import { buildPlanWord } from "../../src/lib/planning/plan-word";
import { makeEvent, task } from "./planning-fixtures";

test("accepted catalogue text appears in both Word languages; unsaved suggestions do not", async () => {
  const accepted = "Palestine House Program Library: Olive film (films). Availability and rights to be confirmed.";
  const saved = makeEvent({ plan: { programme: accepted } });
  const unsaved = makeEvent({ plan: {} });
  for (const language of ["en", "ar"] as const) {
    const output = await mammoth.extractRawText({ buffer: buildPlanWord(saved, [], new Date("2026-12-22"), language) });
    const before = await mammoth.extractRawText({ buffer: buildPlanWord(unsaved, [], new Date("2026-12-22"), language) });
    assert.match(output.value, /Olive film/);
    assert.doesNotMatch(before.value, /Olive film/);
  }
});

test("Word opens as editable text, with Arabic direction and saved decisions only", async () => {
  const title = "أمسية أفلام فلسطينية";
  const programme = "عرض قصير ثم نقاش & أسئلة <مختارة>";
  const event = makeEvent({
    title,
    titleIsProvisional: false,
    plan: { programme },
    decisions: [
      { id: "1", text: "يقدّم النقاش مضيف الأمسية", stage: "people", status: "confirmed" },
      { id: "2", text: "Unapproved opening line", stage: "people", status: "suggested" },
    ],
    openQuestions: [{ id: "3", text: "Who will provide subtitles?", stage: "people" }],
  });
  const tasks = [
    task({ title: "Confirm the host" }),
    task({ title: "Unapproved task", status: "suggested" }),
  ];
  const date = new Date("2026-12-22T12:00:00Z");
  const doc = buildPlanWord(event, tasks, date);
  const { value } = await mammoth.extractRawText({ buffer: doc });
  assert.ok(value.includes(title));
  assert.ok(value.includes(programme));
  assert.ok(value.includes("يقدّم النقاش مضيف الأمسية"));
  assert.match(value, /Confirm the host/);
  assert.match(value, /القرارات المفتوحة والخطوات التالية\s+.*Who will provide subtitles\?/);
  assert.doesNotMatch(value, /Not decided yet|Event plan|Budget breakdown/);
  assert.doesNotMatch(value, /Unapproved/);
  assert.match(doc.toString("utf8"), /<w:pStyle w:val="Title"\/><w:bidi\/><w:jc w:val="left"\/>/);
  assert.match(doc.toString("utf8"), /<w:rtl w:val="1"\/>.*عرض قصير/);
  assert.match(doc.toString("utf8"), /w:instr=" PAGE "/);
  const plain = buildPlanText(event, tasks, date);
  assert.match(plain, /Unapproved opening line/);
  assert.match(plain, /Unapproved task/);
  assert.equal(planFileName(title, "docx"), `${title} - plan.docx`);
  assert.equal(planFileName(title), `${title} - plan.txt`);
  assert.doesNotThrow(() => encodeURIComponent(planFileName("a".repeat(59) + "𐐀", "docx")));
});

test("saved schedule and budget rows become editable tables with checked totals", async () => {
  const event = makeEvent({
    title: "Workshop", budgetAmount: 100, currency: "GBP",
    startTime: "18:00:00", endTime: "19:00:00",
    plan: { event_day: "Welcome | 15\nHands-on activity | 50", budget_breakdown: "Room | 90.10 | confirmed\nMaterials | 15.20 | estimate" },
  });
  const doc = buildPlanWord(event, []);
  const { value } = await mammoth.extractRawText({ buffer: doc });
  assert.match(value, /Total scheduled minutes\s+65/);
  assert.match(value, /Total of listed costs\s+GBP\s+105\.30/);
  assert.match(value, /exceed the saved budget by GBP\s+5\.30/);
  assert.match(value, /exceed the event time window/);
  assert.match(value, /includes estimates/);
  assert.doesNotMatch(value, /Promotion and audience communication/);
  assert.match(doc.toString("utf8"), /<w:tblHeader\/>/);

  const corrected = makeEvent({ ...event, plan: { event_day: "Welcome | 10\nHands-on activity | 40", budget_breakdown: "Room | 70.10 | confirmed\nMaterials | 15.20 | estimate" } });
  const { value: latest } = await mammoth.extractRawText({ buffer: buildPlanWord(corrected, []) });
  assert.match(latest, /Total scheduled minutes\s+50/);
  assert.match(latest, /Total of listed costs\s+GBP\s+85\.30/);
  assert.doesNotMatch(latest, /105\.30|exceed/);
});

test("forced Arabic uses right-to-left tables and missing values stay open", async () => {
  const event = makeEvent({ title: "Story workshop", budgetAmount: 200, plan: { budget_breakdown: "Materials | 44 | estimate" } });
  const doc = buildPlanWord(event, [], new Date(), "ar");
  const { value } = await mammoth.extractRawText({ buffer: doc });
  assert.match(value, /خطة الفعالية/);
  assert.match(value, /Story workshop/);
  assert.match(value, /تأكيد عملة الميزانية/);
  assert.doesNotMatch(value, /إجمالي البنود المدرجة|Programme and activities/);
  assert.match(doc.toString("utf8"), /<w:bidiVisual\/>/);
});

test("AI plan drafts preserve table rows and require separate organiser approval", () => {
  const update = parseAiUpdate(JSON.stringify({
    plan_draft: { event_day: "Welcome | 10\nScreening | 35", owner_id: "ignored", notes: "Ask organiser@example.org" },
  }));
  assert.deepEqual(update.planDraft, { event_day: "Welcome | 10\nScreening | 35", notes: "Ask [email removed]" });
  const event = makeEvent({ plan: { event_day: "Welcome | 20" } });
  assert.deepEqual(mergeAiUpdate(event, update, () => "test").patch, {});
  assert.equal(parseAiUpdate('{"plan_draft":{"event_day":null}}').planDraft, undefined);
});
