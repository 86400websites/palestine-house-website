/* Memory: merge rules, bounded context, welcome-back, progress. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildModelContext,
  mergeAiUpdate,
  selectRecentMessages,
  welcomeBackMessage,
} from "../../src/lib/planning/memory";
import type { PlanningEvent } from "../../src/lib/planning/types";
import { computeProgress } from "../../src/lib/planning/progress";
import { EMPTY_UPDATE, type AiUpdate } from "../../src/lib/planning/updates";
import { idMaker, makeEvent, msg, task } from "./planning-fixtures";

const upd = (u: Partial<AiUpdate>): AiUpdate => ({ ...EMPTY_UPDATE, ...u });

test("saved venue, audience, budget and time changes remain proposals, including related decisions", () => {
  const event = makeEvent({ venue: "Palestine House", audience: "Local non-Palestinian community", budgetAmount: 1500, currency: "GBP", startTime: "18:00", fieldSources: { venue: "conversation", audience: "conversation", budget_amount: "conversation", start_time: "conversation" },
    decisions: [{ id: "original", text: "Use Palestine House", stage: "logistics", status: "confirmed" }] });
  const result = mergeAiUpdate(event, upd({ facts: { venue: "Community Hall", audience: "Students", budget_amount: 2000, start_time: "19:00" }, decisions: [{ text: "Use Community Hall", stage: "logistics", confirmed: true }, { text: "Total budget £2,000", stage: "logistics", confirmed: true }] }), idMaker(), "We decided to use Community Hall instead.");
  for (const key of ["venue", "audience", "budget_amount", "start_time"] as const) assert.equal(result.patch[key], undefined);
  assert.equal(result.newProposals.length, 4);
  assert.equal(result.patch.decisions?.find((d) => d.text === "Use Community Hall")?.status, "suggested");
  assert.equal(result.patch.decisions?.find((d) => d.text === "Total budget £2,000")?.status, "suggested");
  assert.equal(result.patch.decisions?.find((d) => d.id === "original")?.status, "confirmed");
});

test("asking for help does not confirm model suggestions, while clear English and Arabic assent can", () => {
  const idea = upd({ decisions: [{ text: "Use shared tables", stage: "idea", confirmed: true }] });
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "Can you recommend a format?").patch.decisions?.[0].status, "suggested");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "Yes, can you recommend a format?").patch.decisions?.[0].status, "suggested");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "I like this idea. How could we develop it?").patch.decisions?.[0].status, "suggested");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "كيف يمكن تنظيم الأمسية؟").patch.decisions?.[0].status, "suggested");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "Yes, let's use shared tables.").patch.decisions?.[0].status, "confirmed");
  const arabicIdea = upd({ decisions: [{ text: "طاولات مشتركة", stage: "idea", confirmed: true }] });
  assert.equal(mergeAiUpdate(makeEvent(), arabicIdea, idMaker(), "نعم، أوافق على الطاولات المشتركة").patch.decisions?.[0].status, "confirmed");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "We will host a dinner; can you suggest a format?").patch.decisions?.[0].status, "suggested");
  assert.equal(mergeAiUpdate(makeEvent(), idea, idMaker(), "Yes.").patch.decisions?.[0].status, "suggested");
  const mixed = upd({ facts: { expected_attendance: 50 }, decisions: [
    { text: "Expected attendance: 50 guests", stage: "audience", confirmed: true },
    { text: "Use Church Hall", stage: "logistics", confirmed: true },
  ] });
  const result = mergeAiUpdate(makeEvent(), mixed, idMaker(), "We are expecting 50 guests. Can you suggest a venue?");
  assert.equal(result.patch.decisions?.find((d) => d.text.includes("50 guests"))?.status, "confirmed");
  assert.equal(result.patch.decisions?.find((d) => d.text.includes("Church Hall"))?.status, "suggested");
});

test("known answers remove only matching general questions, in English and Arabic", () => {
  const event = makeEvent({ audience: "Local non-Palestinian community", eventDate: null, openQuestions: [
    { id: "en", text: "Who is the target audience?", stage: "audience" },
    { id: "ar", text: "من هو الجمهور المستهدف؟", stage: "audience" },
    { id: "specific", text: "What access needs does the audience have?", stage: "audience" },
    { id: "date", text: "What is the event date?", stage: "logistics" },
  ] });
  const result = mergeAiUpdate(event, EMPTY_UPDATE, idMaker());
  assert.deepEqual(result.patch.open_questions?.map((q) => q.id), ["specific", "date"]);
  const context = buildModelContext(event, [], computeProgress(event, []));
  assert.doesNotMatch(context, /Who is the target audience/);
  assert.match(context, /What access needs does the audience have/);
  assert.match(context, /What is the event date/);
});

test("attendance decisions exclude prices and audience descriptions and recognise Arabic numerals", () => {
  for (const text of ["Catering costs £10 per guest", "Audience: people over 50", "Expected attendance: 50–100 guests"]) {
    const event = makeEvent({ decisions: [{ id: "other", text, stage: "audience", status: "confirmed" }] });
    const result = mergeAiUpdate(event, upd({ facts: { expected_attendance: 100 }, decisions: [{ text: "Expected attendance: 100 guests", stage: "audience", confirmed: true }] }), idMaker());
    assert.equal(result.patch.expected_attendance, 100, text);
    assert.equal(result.patch.decisions?.find((d) => d.text === "Expected attendance: 100 guests")?.status, "confirmed", text);
  }
  for (const text of ["الحضور ٥٠ ضيفاً", "الحضور 50 ضيف في بيت فلسطين", "Expected attendance of 50 guests at Palestine House in London."]) {
    const event = makeEvent({ expectedAttendance: 50, decisions: [{ id: "old", text, stage: "audience", status: "confirmed" }] });
    assert.equal(mergeAiUpdate(event, upd({ facts: { expected_attendance: 100 } }), idMaker()).newProposals[0]?.value, 100, text);
  }
});

test("food-night context flags outdated attendance prose while preserving stored history and pending proposals", () => {
  const event = makeEvent({ title: "Palestine Food Nights", titleIsProvisional: false,
    purpose: "Introduce Palestinian culture through food and storytelling", audience: "Local non-Palestinian community",
    venue: "Palestine House", location: "London", startTime: "18:00", endTime: "21:00", eventDate: null,
    expectedAttendance: 100, budgetAmount: 1500, currency: "GBP",
    plan: { programme: "Communal tables and storytelling for 50 guests" },
    summary: "A dinner for 50 guests", nextStep: "Prepare food for 50 guests",
    decisions: [{ id: "current", text: "Expected attendance: 100 guests", stage: "audience", status: "confirmed", subject: "attendance", value: 100 }],
    proposals: [{ id: "pending", field: "expected_attendance", value: 75 }],
    openQuestions: [{ id: "q1", text: "Can the venue seat 50 guests?", stage: "logistics" }],
    acceptedResources: [{ id: "r1", title: "[Sample] Film", collection: "films", category: "film" }] });
  const context = buildModelContext(event, [], computeProgress(event, []));
  for (const expected of ["Local non-Palestinian community", "Palestine House", "£15", "100 guests", "[Sample] Film", "NOT confirmed", "75", "review required"]) assert.ok(context.includes(expected), expected);
  assert.doesNotMatch(context, /50 guests/);
  assert.equal(event.summary, "A dinner for 50 guests");
  assert.equal(event.plan.programme, "Communal tables and storytelling for 50 guests");
  assert.equal(event.eventDate, null);
  const history = selectRecentMessages([msg("user", "We expect 50 guests"), msg("assistant", "Plan shared tables"), msg("user", "Please suggest an invitation")], 12, 6000, 100);
  assert.match(history[0].text, /Older message may contain outdated attendance/);
  assert.equal(history.at(-1)?.text, "Please suggest an invitation");
});

test("an unrelated number and the latest request are not flagged as outdated attendance", () => {
  const event = makeEvent({ expectedAttendance: 100, summary: "Allow £50 for table decorations." });
  const context = buildModelContext(event, [], computeProgress(event, []));
  assert.match(context, /Allow £50 for table decorations/);
  const history = selectRecentMessages([msg("user", "We now need 50 guests")], 12, 6000, 100);
  assert.doesNotMatch(history[0].text, /Older message/);
});

test("an AI attendance change remains a proposal while a confirmed attendance decision exists", () => {
  const event = makeEvent({ expectedAttendance: 50, fieldSources: { expected_attendance: "conversation" },
    decisions: [{ id: "old", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed" }] });
  const result = mergeAiUpdate(event, upd({ facts: { expected_attendance: 100 },
    decisions: [{ text: "Expected attendance: 100 guests", stage: "audience", confirmed: true }] }), idMaker());
  assert.equal(result.patch.expected_attendance, undefined);
  assert.equal(result.newProposals[0]?.value, 100);
  assert.equal(result.patch.decisions?.find((d) => d.text.includes("100"))?.status, "suggested");
  assert.equal(result.patch.decisions?.find((d) => d.id === "old")?.status, "confirmed");
});

test("food-night memory preserves the organiser's purpose and audience across out-of-order discussion", () => {
  const event = makeEvent({ title: "Palestine Food Nights", titleIsProvisional: false,
    purpose: "Introduce Palestinian culture through food", audience: "Local non-Palestinian community",
    fieldSources: { purpose: "conversation", audience: "conversation" },
    decisions: [{ id: "d1", text: "Use shared tasting tables", stage: "idea", status: "confirmed" }] });
  const turns = [
    msg("user", "Introduce Palestinian culture through food to local non-Palestinian neighbours."),
    msg("assistant", "Shared tasting tables could make the evening welcoming."),
    msg("user", "Let's use shared tasting tables."),
    msg("assistant", "A host can introduce each dish in a short story."),
    msg("user", "What about the budget first?"),
    msg("assistant", "Start with food, venue and accessibility as separate cost lines."),
    msg("user", "Make room for vegetarian dishes."),
    msg("assistant", "Label a vegetarian dish at each table."),
    msg("user", "Now let's consider the programme."),
  ];
  const context = buildModelContext(event, [], computeProgress(event, []));
  assert.match(context, /Introduce Palestinian culture through food/);
  assert.match(context, /Local non-Palestinian community/);
  assert.match(context, /Use shared tasting tables/);
  const history = selectRecentMessages(turns);
  assert.match(history.at(-1)?.text ?? "", /programme/);
  assert.ok(history.some((turn) => turn.text.includes("vegetarian")));
});

test("an interrupted assistant reply stays marked in subsequent conversation context", () => {
  const turns = selectRecentMessages([msg("user", "Help with the menu"), msg("assistant", "Try a tasting", "interrupted"), msg("user", "Continue")]);
  assert.match(turns[1].text, /\[this reply was interrupted\]/);
  assert.equal(turns.at(-1)?.text, "Continue");
});

test("model context calculates the saved budget per attendee only with meaningful inputs", () => {
  const context = (overrides: Partial<PlanningEvent>) => {
    const event = makeEvent(overrides);
    return buildModelContext(event, [], computeProgress(event, []));
  };
  assert.match(context({ budgetAmount: 500, currency: "GBP", expectedAttendance: 60 }), /£8\.33 per expected attendee/);
  assert.match(context({ budgetAmount: 0, currency: "GBP", expectedAttendance: 60 }), /£0 per expected attendee/);
  assert.doesNotMatch(context({ budgetAmount: 500, currency: "GBP", expectedAttendance: 0 }), /per expected attendee/);
  assert.doesNotMatch(context({ budgetAmount: 500, expectedAttendance: 60 }), /per expected attendee/);
});

test("suggested directions do not move or start a stage", () => {
  const event = makeEvent();
  const suggestion = { text: "Suggest a community hall", stage: "logistics", confirmed: false } as const;
  const { patch } = mergeAiUpdate(event, upd({
    choices: ["Host an indoor screening", "Host an outdoor screening"],
    stage: "logistics",
    decisions: [suggestion],
  }), idMaker());
  assert.equal(patch.current_stage, undefined);
  assert.equal(computeProgress(makeEvent({ decisions: patch.decisions }), []).stages.find((s) => s.key === "logistics")?.state, "not_started");

  const confirmed = mergeAiUpdate(event, upd({
    stage: "logistics",
    facts: { venue: "Community Hall" },
  }), idMaker());
  assert.equal(confirmed.patch.current_stage, "logistics");
});

test("facts said in conversation fill empty fields", () => {
  const ev = makeEvent();
  const r = mergeAiUpdate(ev, upd({ facts: { expected_attendance: 50, budget_amount: 500, currency: "GBP" } }), idMaker());
  assert.deepEqual(r.patch, { expected_attendance: 50, budget_amount: 500, currency: "GBP" });
  assert.equal(r.newProposals.length, 0);
});

test("all four out-of-order facts in one message are recognised", () => {
  const ev = makeEvent();
  const r = mergeAiUpdate(
    ev,
    upd({ facts: { budget_amount: 300, currency: "EUR", audience: "Families", venue: "Library hall", event_date: "2027-03-14" } }),
    idMaker(),
  );
  assert.equal(r.patch.budget_amount, 300);
  assert.equal(r.patch.audience, "Families");
  assert.equal(r.patch.venue, "Library hall");
  assert.equal(r.patch.event_date, "2027-03-14");
});

test("a manual fact is never overwritten — it becomes a proposal", () => {
  const ev = makeEvent({ venue: "Community hall", fieldSources: { venue: "manual" } });
  const r = mergeAiUpdate(ev, upd({ facts: { venue: "Church hall" } }), idMaker("p"));
  assert.equal(r.patch.venue, undefined);
  assert.equal(r.newProposals.length, 1);
  assert.equal(r.newProposals[0].field, "venue");
  assert.equal(r.newProposals[0].value, "Church hall");
  assert.equal(r.patch.proposals?.length, 1);
});

test("the same proposal is not added twice", () => {
  const ev = makeEvent({
    venue: "Community hall",
    fieldSources: { venue: "manual" },
    proposals: [{ id: "p1", field: "venue", value: "Church hall" }],
  });
  const r = mergeAiUpdate(ev, upd({ facts: { venue: "church hall" } }), idMaker());
  assert.equal(r.newProposals.length, 0);
  assert.equal(r.patch.proposals, undefined);
});

test("a changed conversation fact is proposed rather than silently overwritten", () => {
  const ev = makeEvent({ expectedAttendance: 50, fieldSources: { expected_attendance: "conversation" } });
  const r = mergeAiUpdate(ev, upd({ facts: { expected_attendance: 80 } }), idMaker());
  assert.equal(r.patch.expected_attendance, undefined);
  assert.equal(r.newProposals[0]?.value, 80);
});

test("a confirmed title is not renamed by the assistant", () => {
  const ev = makeEvent({ title: "Olive Harvest Evening", titleIsProvisional: false });
  const r = mergeAiUpdate(ev, upd({ facts: { title: "Cultural Night" } }), idMaker());
  assert.equal(r.patch.title, undefined);
  assert.equal(r.newProposals[0]?.field, "title");
});

test("decisions are only added; a suggestion can be upgraded to confirmed", () => {
  const ev = makeEvent({
    decisions: [
      { id: "d1", text: "Shared meal", stage: "idea", status: "confirmed" },
      { id: "d2", text: "Live oud music", stage: "people", status: "suggested" },
    ],
  });
  const r = mergeAiUpdate(
    ev,
    upd({ decisions: [
      { text: "live oud music", stage: "people", confirmed: true },
      { text: "Storytelling corner", stage: "idea", confirmed: false },
    ] }),
    idMaker("d"),
  );
  const ds = r.patch.decisions!;
  assert.equal(ds.length, 3);
  assert.equal(ds.find((d) => d.id === "d1")?.status, "confirmed");
  assert.equal(ds.find((d) => d.id === "d2")?.status, "confirmed");
  assert.equal(ds.find((d) => d.text === "Storytelling corner")?.status, "suggested");
});

test("resolved questions are removed, ids are kept for unchanged questions", () => {
  const ev = makeEvent({
    openQuestions: [
      { id: "q1", text: "Is there a kitchen?", stage: "logistics" },
      { id: "q2", text: "Who will host?", stage: "people" },
    ],
  });
  const r = mergeAiUpdate(ev, upd({ resolvedQuestions: ["Is there a kitchen?"] }), idMaker());
  assert.deepEqual(r.patch.open_questions, [{ id: "q2", text: "Who will host?", stage: "people" }]);
});

test("an empty update produces an empty patch", () => {
  const r = mergeAiUpdate(makeEvent(), EMPTY_UPDATE, idMaker());
  assert.deepEqual(r.patch, {});
  assert.deepEqual(r.tasks, []);
});

test("model context is bounded, labelled and redacted", () => {
  const ev = makeEvent({
    title: "Cultural evening",
    titleIsProvisional: false,
    audience: "Families — contact me at organiser@example.org",
    venue: "Hall",
    fieldSources: { venue: "manual", audience: "conversation" },
    decisions: [{ id: "d1", text: "Shared meal", stage: "idea", status: "confirmed" }],
    summary: "Planning a family evening.",
  });
  const ctx = buildModelContext(ev, [task({ title: "Book hall" })], computeProgress(ev, []));
  assert.match(ctx, /Venue \[C\]: Hall/);
  assert.match(ctx, /Audience \[S\]/);
  assert.match(ctx, /Decisions the organiser confirmed:\n- Shared meal/);
  assert.match(ctx, /\[open\] Book hall/);
  assert.doesNotMatch(ctx, /organiser@example\.org/);
  assert.doesNotMatch(ctx, new RegExp(ev.id));
});

test("a selected sharing option and its acknowledgement stay distinct from a suggested format", () => {
  const suggestion = "Discuss the films in small groups.";
  const question = "How should the groups share their takeaways?";
  const choice = "A representative from each group shares the main idea.";
  const hostLine = "Ask each representative for one sentence about what stood out.";
  const event = makeEvent({
    decisions: [{ id: "format", text: suggestion, stage: "people", status: "suggested" }],
    openQuestions: [{ id: "sharing", text: question, stage: "people" }],
    nextStep: "Discuss the films in small groups.",
    summary: "The sharing format is being explored.",
  });
  const { patch } = mergeAiUpdate(event, upd({
    decisions: [{ text: choice, stage: "people", confirmed: true }],
    resolvedQuestions: [question],
  }), idMaker());

  const saved = makeEvent({ ...event, decisions: patch.decisions, openQuestions: patch.open_questions });
  const ctx = buildModelContext(saved, [], computeProgress(saved, []));
  assert.ok(ctx.includes(`Decisions the organiser confirmed:\n- ${choice}`));
  assert.ok(ctx.includes(`Ideas suggested but NOT confirmed:\n- ${suggestion}`));
  assert.ok(ctx.includes(`Assistant's suggested next step (not confirmed): ${suggestion}`));
  assert.match(ctx, /Assistant's conversation summary \(context only\)/);
  assert.equal(ctx.includes(question), false);

  assert.deepEqual(selectRecentMessages([
    msg("user", "I am planning a short-film evening."),
    msg("assistant", `${suggestion}\n${question}`),
    msg("user", choice),
    msg("assistant", hostLine),
    msg("user", "????"),
  ]).slice(-3), [
    { role: "user", text: choice },
    { role: "model", text: hostLine },
    { role: "user", text: "????" },
  ]);
});

test("recent messages: bounded, user-first, alternating", () => {
  const messages = [msg("guide", "Welcome"), ...Array.from({ length: 30 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", `turn ${i}`))];
  const turns = selectRecentMessages(messages, 12, 6000);
  assert.ok(turns.length <= 12);
  assert.equal(turns[0].role, "user");
  for (let i = 1; i < turns.length; i += 1) assert.notEqual(turns[i].role, turns[i - 1].role);
  assert.match(turns[turns.length - 1].text, /turn 29/);
});

test("recent messages: character budget is respected", () => {
  const long = "x".repeat(1900);
  const messages = Array.from({ length: 10 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", long));
  const turns = selectRecentMessages(messages, 12, 4000);
  const chars = turns.reduce((n, t) => n + t.text.length, 0);
  assert.ok(chars <= 4100, `chars=${chars}`);
});

test("welcome back uses only saved facts", () => {
  const ev = makeEvent({
    title: "Palestinian Cultural Evening",
    titleIsProvisional: false,
    expectedAttendance: 50,
    budgetAmount: 500,
    currency: "GBP",
    audience: "Families",
  });
  const text = welcomeBackMessage(ev, computeProgress(ev, []))!;
  assert.match(text, /Palestinian Cultural Evening for about 50 guests with a budget of £500/);
  assert.doesNotMatch(text, /venue/i);
});

test("welcome back is skipped when nothing has been saved", () => {
  const ev = makeEvent();
  assert.equal(welcomeBackMessage(ev, computeProgress(ev, [])), null);
});

test("progress reflects real data and ignores suggested tasks", () => {
  const empty = computeProgress(makeEvent(), []);
  assert.equal(empty.percent, 0);
  assert.equal(empty.completedStages, 0);

  const ev = makeEvent({ category: "Cultural evening", description: "An evening", purpose: "Connection", title: "Night", titleIsProvisional: false });
  const p = computeProgress(ev, [task({ stage: "idea", status: "suggested" })]);
  const idea = p.stages.find((s) => s.key === "idea")!;
  assert.equal(idea.state, "complete");
  assert.equal(idea.total, 4);
  assert.ok(p.percent > 0 && p.percent < 100);

  const withTask = computeProgress(ev, [task({ stage: "idea", status: "todo" })]);
  assert.equal(withTask.stages.find((s) => s.key === "idea")!.state, "in_progress");
});

test("a provisional title does not count toward progress", () => {
  const p = computeProgress(makeEvent({ title: "Untitled event", titleIsProvisional: true }), []);
  assert.ok(p.stages.find((s) => s.key === "idea")!.missing.includes("title"));
});
