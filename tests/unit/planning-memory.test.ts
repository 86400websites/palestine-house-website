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

test("a conversation fact can be corrected by a later message", () => {
  const ev = makeEvent({ expectedAttendance: 50, fieldSources: { expected_attendance: "conversation" } });
  const r = mergeAiUpdate(ev, upd({ facts: { expected_attendance: 80 } }), idMaker());
  assert.equal(r.patch.expected_attendance, 80);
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
