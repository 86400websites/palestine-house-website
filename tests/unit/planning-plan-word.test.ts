import assert from "node:assert/strict";
import test from "node:test";
import mammoth from "mammoth";
import { buildPlanText, planFileName } from "../../src/lib/planning/plan-text";
import { parseAiUpdate } from "../../src/lib/planning/updates";
import { buildModelContext, mergeAiUpdate } from "../../src/lib/planning/memory";
import { buildPlanWord } from "../../src/lib/planning/plan-word";
import { buildWordContent } from "../../src/lib/planning/plan-word-content";
import { reviewItems } from "../../src/lib/planning/review";
import { computeProgress } from "../../src/lib/planning/progress";
import { makeEvent, task } from "./planning-fixtures";

test("event type labels are localised in Word and printable content without changing the stored value", async () => {
  const event = makeEvent({ category: "supper_club" });
  for (const [language, label] of [["en", "Supper club"], ["ar", "نادي العشاء"]] as const) {
    const content = buildWordContent(event, [], new Date("2026-12-22"), language);
    assert.ok(content.summary.some(([, value]) => value === label));
    const word = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-22"), language) });
    assert.match(word.value, new RegExp(label));
    assert.doesNotMatch(word.value, /supper_club/);
  }
  assert.equal(event.category, "supper_club");
  assert.match(buildPlanText(event, []), /Supper club/);
});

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

test("accepted structured resources stay separate from the timed programme in Word and memory", async () => {
  const event = makeEvent({ startTime: "18:00", endTime: "21:00", plan: { programme: "Welcome | 30\nFilm | 90\nDiscussion | 60" },
    acceptedResources: [{ id: "film-1", title: "[Sample] Olive film", collection: "films", category: "film" }] });
  const { value } = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-22"), "en") });
  assert.match(value, /180/);
  assert.match(value, /18:00/);
  assert.match(value, /\[Sample\] Olive film/);
  assert.match(buildModelContext(event, [], computeProgress(event, [])), /\[Sample\] Olive film/);
  const absent = makeEvent({ ...event, acceptedResources: [] });
  const without = await mammoth.extractRawText({ buffer: buildPlanWord(absent, [], new Date("2026-12-22"), "en") });
  assert.doesNotMatch(without.value, /Olive film/);
});

test("Word reports an unscheduled gap, derived times and current per-person budget", async () => {
  const event = makeEvent({ startTime: "18:00", endTime: "21:00", budgetAmount: 1500, currency: "GBP", expectedAttendance: 100,
    plan: { event_day: "Welcome | 30\nStories | 25\nDinner | 60\nConversation | 35", budget_breakdown: "Food | 1000 | estimate\nVenue | 250 | confirmed" } });
  const { value } = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-22"), "en") });
  assert.match(value, /30 minutes are not scheduled yet/);
  assert.match(value, /18:00/);
  assert.match(value, /20:30/);
  assert.match(value, /Total budget per attendee\s*£15/);
  assert.match(value, /Remaining budget\s*£250/);
});

test("document preparation date does not become the unknown event date", () => {
  const event = makeEvent({ title: "New event", titleIsProvisional: true, eventDate: null });
  const content = buildWordContent(event, [], new Date("2026-12-28T12:00:00Z"), "en");
  assert.equal(content.summary.find(([label]) => label === "Date")![1], "To be confirmed");
  assert.ok(content.sections.some((section) => section.lines?.some((line) => line.text.includes("Confirm the event date"))));
});

test("current attendance and active decisions agree between saved context and Word", async () => {
  // This models the active state returned by the decision-transition RPC;
  // the separate database fixture tests that RPC and its history.
  const event = makeEvent({ expectedAttendance: 100, budgetAmount: 1500, currency: "GBP",
    purpose: "Introduce Palestinian culture through food", audience: "Local non-Palestinian community",
    decisions: [{ id: "current", text: "Expected attendance: 100 guests", stage: "audience", status: "confirmed" }] });
  const context = buildModelContext(event, [], computeProgress(event, []));
  const { value } = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-22"), "en") });
  for (const output of [context, value]) {
    assert.match(output, /100/);
    assert.doesNotMatch(output, /50 guests/);
    assert.match(output, /non-Palestinian community/);
  }
});

test("a restored 50-guest decision uses its current value in context and Word", async () => {
  const event = makeEvent({ expectedAttendance: 50, budgetAmount: 1500, currency: "GBP",
    decisions: [{ id: "current", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed", subject: "attendance", value: 50 }] });
  const context = buildModelContext(event, [], computeProgress(event, []));
  const { value } = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-22"), "en") });
  for (const output of [context, value]) {
    assert.match(output, /50 guests/);
    assert.doesNotMatch(output, /100 guests/);
    assert.match(output, /£30/);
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
  assert.match(value, /القرارات المفتوحة والخطوات التالية\s[\s\S]*Who will provide subtitles\?/);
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
  assert.match(value, /Total of listed costs\s+£105\.30/);
  assert.match(value, /exceed the saved budget by £5\.30/);
  assert.match(value, /5 minutes outside the event times/);
  assert.match(value, /includes estimates/);
  assert.doesNotMatch(value, /Promotion and audience communication/);
  assert.match(doc.toString("utf8"), /<w:tblHeader\/>/);

  const corrected = makeEvent({ ...event, plan: { event_day: "Welcome | 10\nHands-on activity | 40", budget_breakdown: "Room | 70.10 | confirmed\nMaterials | 15.20 | estimate" } });
  const { value: latest } = await mammoth.extractRawText({ buffer: buildPlanWord(corrected, []) });
  assert.match(latest, /Total scheduled minutes\s+50/);
  assert.match(latest, /Total of listed costs\s+£85\.30/);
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

test("an English plan and an Arabic plan each keep every paragraph in its own direction", () => {
  const event = makeEvent({ title: "ليالي الطعام الفلسطيني", purpose: "تعريف الجيران بالمطبخ الفلسطيني", plan: { logistics: "Doors open at 18:00 at Palestine House." } });
  const xml = buildPlanWord(event, []).toString("utf8");
  const para = (words: string) => [...xml.matchAll(/<w:p>(?:(?!<\/w:p>).)*<\/w:p>/gs)].map((m) => m[0]).find((p) => p.includes(words))!;
  assert.match(para("تعريف الجيران"), /<w:bidi\/><w:jc w:val="left"\/>/);
  assert.doesNotMatch(para("Doors open"), /<w:bidi\/>/);
});

test("changes still waiting for approval are named in the export and never applied to it", async () => {
  const event = makeEvent({ expectedAttendance: 50, budgetAmount: 1500, currency: "GBP", proposals: [{ id: "p", field: "expected_attendance", value: 100 }] });
  const pending = reviewItems(event, [{ id: "d", draft: { programme: "Dinner | 60" }, basePlan: {}, createdAt: "2026-12-29" }], []);
  const { value } = await mammoth.extractRawText({ buffer: buildPlanWord(event, [], new Date("2026-12-29"), "en", { pending }) });
  assert.match(value, /Not included in this plan: changes waiting for your approval/);
  assert.match(value, /Expected attendance: 50 to 100/);
  assert.match(value, /£30/); assert.doesNotMatch(value, /£15|Dinner/);
});

test("a logo is embedded when there is one, and the file opens without it", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const withLogo = buildPlanWord(makeEvent({}), [], new Date(), "en", { logo: png });
  assert.match(withLogo.toString("latin1"), /word\/media\/logo\.png/);
  await mammoth.extractRawText({ buffer: withLogo });
  assert.doesNotMatch(buildPlanWord(makeEvent({}), [], new Date(), "en", { logo: Buffer.from("not an image") }).toString("latin1"), /media/);
});
