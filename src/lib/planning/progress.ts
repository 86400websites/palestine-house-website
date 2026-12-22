/* Planning progress (EP1) — derived only from what is actually saved.

   No percentage is ever invented. Each stage has a fixed set of "items":
     · its structured facts (the date, the venue, the budget …) — an item is
       satisfied when the fact has a value;
     · its plan sections (programme, event-day schedule …) — satisfied when the
       section has text;
     · its accepted tasks (status todo/done; assistant SUGGESTIONS do not count
       until the partner accepts them) — satisfied when done.
   Overall progress is satisfied items over all items. A provisional title
   (the placeholder given at creation) does not count as a decided title. */

import { STAGES, type StageKey } from "./stages";
import type { PlanningEvent, PlanningTask } from "./types";

export type StageState = "not_started" | "in_progress" | "complete";

export type StageProgress = {
  key: StageKey;
  satisfied: number;
  total: number;
  percent: number;
  state: StageState;
  missing: string[];
};

export type PlanProgress = {
  percent: number;
  satisfied: number;
  total: number;
  stages: StageProgress[];
  completedStages: number;
};

type FactReader = Pick<
  PlanningEvent,
  | "title"
  | "titleIsProvisional"
  | "category"
  | "description"
  | "purpose"
  | "audience"
  | "expectedAttendance"
  | "budgetAmount"
  | "currency"
  | "eventDate"
  | "startTime"
  | "endTime"
  | "timezone"
  | "venue"
  | "location"
  | "languages"
  | "accessibility"
  | "plan"
  | "decisions"
>;

const FACT_VALUE: Record<string, (e: FactReader) => unknown> = {
  title: (e) => (e.titleIsProvisional ? null : e.title),
  category: (e) => e.category,
  description: (e) => e.description,
  purpose: (e) => e.purpose,
  audience: (e) => e.audience,
  expected_attendance: (e) => e.expectedAttendance,
  budget_amount: (e) => e.budgetAmount,
  currency: (e) => e.currency,
  event_date: (e) => e.eventDate,
  start_time: (e) => e.startTime,
  end_time: (e) => e.endTime,
  timezone: (e) => e.timezone,
  venue: (e) => e.venue,
  location: (e) => e.location,
  languages: (e) => e.languages,
  accessibility: (e) => e.accessibility,
};

function hasValue(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim().length > 0;
  return true;
}

export function factIsSet(event: FactReader, key: string): boolean {
  const read = FACT_VALUE[key];
  return read ? hasValue(read(event)) : false;
}

export function computeProgress(
  event: FactReader,
  tasks: readonly Pick<PlanningTask, "stage" | "status">[],
): PlanProgress {
  const stages: StageProgress[] = STAGES.map((stage) => {
    let satisfied = 0;
    let total = 0;
    const missing: string[] = [];

    for (const fact of stage.facts) {
      total += 1;
      if (factIsSet(event, fact)) satisfied += 1;
      else missing.push(fact);
    }
    for (const section of stage.planSections) {
      total += 1;
      if (hasValue(event.plan[section])) satisfied += 1;
      else missing.push(`plan.${section}`);
    }
    const accepted = tasks.filter((t) => t.stage === stage.key && t.status !== "suggested");
    total += accepted.length;
    satisfied += accepted.filter((t) => t.status === "done").length;

    const touched =
      satisfied > 0 ||
      accepted.length > 0 ||
      event.decisions.some((d) => d.stage === stage.key && d.status === "confirmed");

    const state: StageState =
      total > 0 && satisfied === total ? "complete" : touched ? "in_progress" : "not_started";

    return {
      key: stage.key,
      satisfied,
      total,
      percent: total === 0 ? 0 : Math.round((satisfied / total) * 100),
      state,
      missing,
    };
  });

  const satisfied = stages.reduce((n, s) => n + s.satisfied, 0);
  const total = stages.reduce((n, s) => n + s.total, 0);

  return {
    percent: total === 0 ? 0 : Math.round((satisfied / total) * 100),
    satisfied,
    total,
    stages,
    completedStages: stages.filter((s) => s.state === "complete").length,
  };
}
