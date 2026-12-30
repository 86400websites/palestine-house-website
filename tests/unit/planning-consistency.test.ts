/* One plan, one set of facts: what an approved change rewrites, what it must
   leave alone, what it means in practice, and what is still open afterwards. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileDecisions, reconcileSections, requestedChanges, rewriteText, groundedInWords } from "../../src/lib/planning/reconcile";
import { assessFeasibility, outdatedAttendance } from "../../src/lib/planning/feasibility";

test("publicity mentioning ingredients does not inflate the food budget", () => {
  const event = food({ plan: { ...food().plan, budget_breakdown: "Catering | 750 | estimate\nPublicity signage about ingredients | 50 | estimate" } });
  const points = assessFeasibility(event, [{ field: "expected_attendance", from: 50, to: 100 }]);
  assert.match(points.find((p) => p.topic === "Food")?.text ?? "", /£750/);
});
import { reconciledFieldPatch, reviewEffects, reviewItems, reviewPatch } from "../../src/lib/planning/review";
import { asksForActions, contextualIdeas, nextStep, openItems, outstandingTasks, questionAnswered } from "../../src/lib/planning/open-items";
import { computeProgress } from "../../src/lib/planning/progress";
import { sameAsk } from "../../src/lib/planning/similar";
import type { Decision, PendingPlanDraft, PlanningTask } from "../../src/lib/planning/types";
import { makeEvent } from "./planning-fixtures";

let n = 0;
const id = () => `new-${(n += 1)}`;
const confirmed = (key: string, text: string): Decision => ({ id: key, text, stage: "logistics", status: "confirmed" });
const food = (more = {}) => makeEvent({
  title: "Palestinian Food Nights", titleIsProvisional: false, expectedAttendance: 50, budgetAmount: 1500, currency: "GBP",
  startTime: "18:00", endTime: "21:00", venue: "Palestine House", location: "London",
  decisions: [confirmed("a", "50 guests at Palestine House in London from 18:00 to 21:00"), confirmed("b", "Set total budget to £1,500, which is £30 per guest"), confirmed("c", "Shared tables of 10 guests with personal stories")],
  plan: {
    programme: "Welcome & Arrival | 30\nDinner | 60",
    budget_breakdown: "Catering | 750 | estimate\nVenue | 250 | estimate",
    logistics: "Venue: Palestine House, London\nCapacity: 50 guests\nSeating for 50 guests at shared tables of 8",
  },
  ...more,
});
const to100 = [{ field: "expected_attendance" as const, from: 50, to: 100 }];
const draft = (key: string, sections: PendingPlanDraft["draft"], createdAt: string): PendingPlanDraft => ({ id: key, draft: sections, basePlan: {}, createdAt });

test("50 to 100 guests rewrites every restatement and nothing else", () => {
  const { decisions, rewrites } = reconcileDecisions(food().decisions, to100, food(), id);
  assert.deepEqual(decisions.map((d) => d.text), [
    "100 guests at Palestine House in London from 18:00 to 21:00",
    "Set total budget to £1,500, which is £15 per guest",
    "Shared tables of 10 guests with personal stories",
  ]);
  assert.deepEqual(decisions.map((d) => d.replaces), ["a", "b", undefined]);
  assert.equal(rewrites.length, 2);
});

test("a plan section follows the change, but a room does not grow with the guest list", () => {
  const { logistics, programme, budget_breakdown } = reconcileSections(food().plan, to100, food());
  assert.equal(logistics!.to, "Venue: Palestine House, London\nGuests: 100 (venue capacity to be confirmed)\nSeating for 100 guests at shared tables of 8");
  assert.equal(programme, undefined);
  assert.equal(budget_breakdown, undefined);
  for (const fixed of ["Confirmed capacity: 50 guests", "The room holds up to 50 guests"]) assert.equal(reconcileSections({ logistics: fixed }, to100, food()).logistics, undefined);
  assert.equal(outdatedAttendance("Room capacity: 120 guests", 100), false);
  assert.equal(outdatedAttendance("Seating for 50 guests", 100), true);
});

test("budget, venue, date and time changes are followed in the same way", () => {
  const e = food({ eventDate: "2027-03-12" });
  assert.equal(rewriteText("Set total budget to £1,500", [{ field: "budget_amount", from: 1500, to: 2000 }], e), "Set total budget to £2,000");
  assert.equal(rewriteText("Dinner at Palestine House", [{ field: "venue", from: "Palestine House", to: "The Community Hall" }], e), "Dinner at The Community Hall");
  assert.match(rewriteText("Doors open on 12 March 2027", [{ field: "event_date", from: "2027-03-12", to: "2027-03-19" }], e), /19 March 2027/);
  assert.equal(rewriteText("From 6:00 PM to 9:00 PM", [{ field: "start_time", from: "18:00", to: "17:30" }], e), "From 17:30 to 9:00 PM");
  assert.equal(rewriteText("عدد الضيوف ٥٠ ضيفاً", to100, e), "عدد الضيوف ١٠٠ ضيفاً");
});

test("a change is read from the organiser's words, a question about one is not a decision", () => {
  const e = food();
  const [change] = requestedChanges("Let's increase the audience from 50 to 100 guests but keep the total budget at £1,500.", e);
  assert.deepEqual([change.field, change.to, change.committed], ["expected_attendance", 100, true]);
  assert.equal(requestedChanges("Let's increase the audience from 50 to 100 guests but keep the total budget at £1,500.", e).length, 1);
  assert.equal(requestedChanges("What if we had 200 guests?", e)[0].committed, false);
  assert.deepEqual(requestedChanges("Use tables of 8 guests, and dinner costs £12 per guest", e), []);
  assert.equal(requestedChanges("نريد زيادة العدد من 50 إلى 80 ضيفاً", e)[0].to, 80);
  assert.equal(groundedInWords("event_date", "2027-03-12", "we have not chosen a date"), false);
  assert.equal(groundedInWords("event_date", "2027-03-12", "Friday 12 March 2027 works"), true);
});

test("the consequences of a change are worked out from the saved plan", () => {
  const points = assessFeasibility(food(), to100);
  const text = points.map((p) => `${p.topic}: ${p.text}`).join("\n");
  assert.match(text, /£15 per guest, was £30/);
  assert.match(text, /£7\.50 per guest, was £15/);
  assert.match(text, /seated capacity[\s\S]*Neither is confirmed/);
  for (const topic of ["Cost per guest", "Food", "Venue", "Seating", "Team", "Access and safety", "Timing"]) assert.ok(points.some((p) => p.topic === topic), topic);
  assert.deepEqual(assessFeasibility(food(), [{ field: "purpose", from: null, to: "Meet neighbours" }]), []);
  assert.match(assessFeasibility(food(), [{ field: "budget_amount", from: 1500, to: 900 }]).map((p) => p.text).join("\n"), /£100 over the limit/);
  assert.match(assessFeasibility(food({ plan: { ...food().plan, promotion: "Join us" } }), [{ field: "venue", from: "Palestine House", to: "The Hall" }]).map((p) => p.text).join("\n"), /new price[\s\S]*|Reconfirm the venue/);
  assert.match(assessFeasibility(food(), to100, true).map((p) => p.text).join("\n"), /لكل ضيف/);
});

test("one review holds everything pending, once", () => {
  const event = food({
    decisions: [...food().decisions, { id: "idea", text: "Add a live oud set", stage: "people", status: "suggested" }],
    proposals: [{ id: "p1", field: "expected_attendance", value: 80 }, { id: "p2", field: "expected_attendance", value: 100 }, { id: "p3", field: "budget_amount", value: 1500 }],
  });
  const tasks = [{ id: "t", title: "Confirm the date", stage: "logistics", status: "suggested" }] as unknown as PlanningTask[];
  const items = reviewItems(event, [draft("old", { programme: "Old | 10", team: "Hosts" }, "2026-12-01"), draft("new", { programme: "New | 20" }, "2026-12-02")], tasks);
  assert.deepEqual(items.details.map((d) => [d.from, d.to]), [[50, 100]]);
  assert.deepEqual(items.sections.map((s) => [s.key, s.proposed]).sort(), [["programme", "New | 20"], ["team", "Hosts"]]);
  assert.equal(items.count, 4);
  assert.deepEqual(items.ideas.map((d) => d.id), ["idea"]);
});

test("saving a review never confirms an idea the organiser did not tick", () => {
  const event = food({ decisions: [...food().decisions, { id: "idea", text: "Add a live oud set", stage: "people", status: "suggested" }], proposals: [{ id: "p", field: "expected_attendance", value: 100 }] });
  const patch = reviewPatch(event, { details: { expected_attendance: 100 }, sections: {}, ideaIds: [], followUps: ["logistics"] }, id);
  assert.equal(patch.expected_attendance, 100);
  assert.equal(patch.budget_amount, undefined);
  assert.equal(patch.decisions!.find((d) => d.id === "idea")!.status, "suggested");
  assert.deepEqual(patch.proposals, []);
  assert.match(patch.plan!.logistics!, /Seating for 100/);
  const ticked = reviewPatch(event, { details: {}, sections: {}, ideaIds: ["idea"], followUps: [] }, id);
  assert.equal(ticked.decisions!.find((d) => d.id === "idea")!.status, "confirmed");
  assert.equal(ticked.expected_attendance, undefined);
  assert.equal(reviewEffects(event, { details: { expected_attendance: 100 }, sections: {} }).decisions.length, 2);
});

test("typing a new value in the plan leaves the same plan as approving it", () => {
  const event = food({ proposals: [{ id: "p", field: "expected_attendance", value: 100 }] });
  const patch = reconciledFieldPatch(event, { expected_attendance: 120 }, id);
  assert.match(patch.decisions![0].text, /^120 guests/);
  assert.deepEqual(patch.proposals, []);
  assert.equal(reconciledFieldPatch(event, { purpose: "Meet neighbours" }, id).decisions, undefined);
});

test("the next step and ideas never return to something already settled", () => {
  const event = food({ purpose: "Meet neighbours", audience: "Neighbours new to Palestine", openQuestions: [
    { id: "q1", text: "What is the target budget?", stage: "logistics" }, { id: "q2", text: "What is the date of the event?", stage: "logistics" }, { id: "q3", text: "Who will host each table?", stage: "people" }] });
  assert.equal(nextStep(event, []), "Confirm the event date.");
  const items = openItems(event);
  assert.ok(!items.some((i) => /budget\?|purpose|who the event/i.test(i.text)));
  assert.equal(items.filter((i) => /date/i.test(i.text)).length, 1);
  assert.ok(items.some((i) => i.text === "Who will host each table?"));
  assert.ok(contextualIdeas(event, []).every((i) => !/purpose|venue for/i.test(i)));
  assert.equal(questionAnswered("What is the target budget?", event), true);
  assert.equal(questionAnswered("How should the budget be adjusted for 100 guests within the £1,500 limit?", event), false);
  assert.match(nextStep(event, [], { pendingReview: 1 }), /Review the suggested plan update/);
});

test("outstanding actions become tasks once, whatever their wording", () => {
  const tasks = outstandingTasks(food(), [{ title: "Confirm event date with Palestine House", status: "done" }]);
  assert.ok(!tasks.some((t) => /date/i.test(t.title)));
  assert.ok(tasks.some((t) => /seat 50 guests/.test(t.title)));
  assert.equal(sameAsk("Confirm the event date", "What is the date of the event?"), true);
  assert.equal(sameAsk("Confirm the event date", "Confirm the budget currency"), false);
  assert.equal(asksForActions("Consolidate everything into the final event plan with outstanding actions"), true);
  assert.equal(asksForActions("Write the invitation"), false);
});

test("progress needs substance: one field never completes a stage", () => {
  const one = computeProgress(makeEvent({ purpose: "Meet neighbours" }), []);
  assert.ok(one.stages.every((s) => s.state !== "complete"));
  assert.ok(one.percent < 15, String(one.percent));
  const more = computeProgress(food({ purpose: "Meet neighbours", audience: "Neighbours" }), []);
  assert.ok(more.percent > one.percent);
  const pending = computeProgress(makeEvent({ purpose: "Meet neighbours", proposals: [{ id: "p", field: "venue", value: "Hall" }] }), []);
  assert.equal(pending.percent, one.percent);
});
