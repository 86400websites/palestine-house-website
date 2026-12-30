/* Everything waiting for the organiser's approval, as one review (F1, F3, F8).

   Suggestions reach the database by different routes: changed details as
   proposals on the event, plan sections as pending drafts, tasks and ideas
   with the status "suggested". The organiser should not have to know that.
   This module gathers them into one list, and turns the ticked items into
   one patch that is saved in a single, version-checked step. */

import type { FeasibilityPoint } from "./feasibility";
import { assessFeasibility } from "./feasibility";
import { factValue } from "./facts";
import { reconcileDecisions, reconcileSections, type FactChange, type Rewrite } from "./reconcile";
import { sameAsk } from "./similar";
import { PLAN_SECTION_KEYS, type FactKey, type PlanSectionKey } from "./stages";
import type { Decision, EventPatch, PendingPlanDraft, PlanningEvent, PlanningTask, Proposal } from "./types";

export type ReviewItems = {
  details: { proposal: Proposal; from: string | number | null; to: string | number }[];
  sections: { key: PlanSectionKey; current: string; proposed: string }[];
  tasks: PlanningTask[];
  ideas: Decision[];
  draftIds: string[];
  /* Items that need an answer. Ideas are optional and never counted. */
  count: number;
};

export function reviewItems(event: PlanningEvent, drafts: readonly PendingPlanDraft[], tasks: readonly PlanningTask[]): ReviewItems {
  // The newest proposal for a field replaces earlier ones.
  const byField = new Map<FactKey, Proposal>();
  for (const p of event.proposals) byField.set(p.field, p);
  const details = [...byField.values()]
    .map((proposal) => ({ proposal, from: factValue(event, proposal.field), to: proposal.value }))
    .filter((d) => String(d.from ?? "").trim().toLowerCase() !== String(d.to).trim().toLowerCase());

  // Drafts arrive newest first; the newest text for each section wins, and an
  // older draft still contributes the sections the newer one did not touch.
  const newestFirst = [...drafts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sections = PLAN_SECTION_KEYS.flatMap((key) => {
    const draft = newestFirst.find((d) => d.draft[key]?.trim());
    const proposed = draft?.draft[key]?.trim();
    const current = event.plan[key]?.trim() ?? "";
    return proposed && proposed !== current ? [{ key, current, proposed }] : [];
  });
  const suggested = tasks.filter((t) => t.status === "suggested");
  return {
    details, sections, tasks: suggested, ideas: event.decisions.filter((d) => d.status === "suggested"),
    draftIds: drafts.map((d) => d.id),
    count: details.length + sections.length + suggested.length,
  };
}

export type ReviewSelection = {
  details: Partial<Record<FactKey, string | number>>;
  sections: Partial<Record<PlanSectionKey, string>>;
  ideaIds: readonly string[];
  /* Sections whose outdated wording should follow the approved change. */
  followUps: readonly PlanSectionKey[];
};

export function selectedChanges(event: PlanningEvent, details: ReviewSelection["details"]): FactChange[] {
  return (Object.entries(details) as [FactKey, string | number][])
    .map(([field, to]) => ({ field, from: factValue(event, field), to }))
    .filter((c) => String(c.from ?? "") !== String(c.to));
}

export type ReviewEffects = { changes: FactChange[]; decisions: Rewrite[]; sections: Partial<Record<PlanSectionKey, Rewrite>>; feasibility: FeasibilityPoint[] };

/* What else approving these details would change, shown before saving. */
export function reviewEffects(event: PlanningEvent, selection: Pick<ReviewSelection, "details" | "sections">, arabic = false): ReviewEffects {
  const changes = selectedChanges(event, selection.details);
  const untouched = Object.fromEntries(Object.entries(event.plan).filter(([key]) => !(key in selection.sections)));
  let n = 0;
  const plan = { ...event.plan, ...selection.sections };
  return {
    changes,
    decisions: reconcileDecisions(event.decisions, changes, event, () => `preview-${(n += 1)}`).rewrites,
    sections: reconcileSections(untouched, changes, event),
    feasibility: assessFeasibility({ ...event, plan }, changes, arabic),
  };
}

export function reviewPatch(event: PlanningEvent, selection: ReviewSelection, makeId: () => string): EventPatch {
  const patch: Record<string, unknown> = {};
  const changes = selectedChanges(event, selection.details);
  for (const c of changes) patch[c.field] = c.to;

  const plan: Partial<Record<PlanSectionKey, string>> = {};
  const outdated = reconcileSections(event.plan, changes, event);
  for (const key of selection.followUps) if (outdated[key]) plan[key] = outdated[key]!.to;
  for (const [key, text] of Object.entries(selection.sections) as [PlanSectionKey, string][]) if (text.trim()) plan[key] = text.trim();
  if (Object.keys(plan).length) patch.plan = plan;

  const reconciled = reconcileDecisions(event.decisions, changes, event, makeId);
  const ideas = new Set(selection.ideaIds);
  const decisions = reconciled.decisions.map((d) => (ideas.has(d.id) && d.status === "suggested" ? { ...d, status: "confirmed" as const } : d));
  if (JSON.stringify(decisions) !== JSON.stringify(event.decisions)) patch.decisions = decisions;

  const settled = new Set(Object.keys(selection.details));
  const proposals = event.proposals.filter((p) => !settled.has(p.field));
  if (proposals.length !== event.proposals.length) patch.proposals = proposals;

  if (changes.length) {
    const questions = event.openQuestions.filter((q) => !changes.some((c) => c.field === "event_date" && sameAsk(q.text, "Confirm the event date")));
    if (questions.length !== event.openQuestions.length) patch.open_questions = questions;
  }
  return patch as EventPatch;
}

/* An edit to the plan form goes through the same reconciliation, so typing a
   new attendance and approving one in review leave the same plan behind. */
export function reconciledFieldPatch(event: PlanningEvent, patch: EventPatch, makeId: () => string): EventPatch {
  const fields = ["expected_attendance", "budget_amount", "currency", "event_date", "start_time", "end_time", "venue", "location"] as const;
  const details = Object.fromEntries(fields.flatMap((f) => (patch[f] !== undefined && patch[f] !== null ? [[f, patch[f]]] : []))) as ReviewSelection["details"];
  const out: EventPatch = { ...patch };
  const changes = selectedChanges(event, details);
  if (changes.length && patch.decisions === undefined) {
    const next = reconcileDecisions(event.decisions, changes, event, makeId);
    if (next.rewrites.length) out.decisions = next.decisions;
  }
  if (patch.proposals === undefined) {
    // A value the organiser types settles any suggestion about that field.
    const touched = new Set(Object.keys(patch));
    const proposals = event.proposals.filter((p) => !touched.has(p.field));
    if (proposals.length !== event.proposals.length) out.proposals = proposals;
  }
  return out;
}
