/* Planning progress (EP1) — derived only from what is actually saved.

   No percentage is ever invented, and it measures planning work, not filled
   boxes (F7):
     · every item carries a weight, so a confirmed date or a costed budget
       counts for more than a category label;
     · a plan section counts by its substance: one sentence about promotion is
       a start, not a finished promotion plan;
     · accepted tasks belong to their stage; suggestions never count until the
       partner accepts them;
     · a stage is complete only when every item in it is complete.
   The overall figure is the weighted sum of the stages, so the number, the
   ring and the stage list always tell the same story. A provisional title
   (the placeholder given at creation) does not count as a decided title. */

import { analyseBudget, analyseSchedule } from "./calculations";
import { STAGES, type PlanSectionKey, type StageKey } from "./stages";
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

/* Share of the whole plan carried by each stage. Adds up to 100. */
export const STAGE_WEIGHT: Record<StageKey, number> = {
  idea: 15, audience: 15, logistics: 30, people: 20, promotion: 10, event_day: 7, follow_up: 3,
};

/* Relative weight of the items inside their stage. */
const ITEM_WEIGHT: Record<string, number> = {
  title: 1, category: 1, description: 2, purpose: 3,
  audience: 3, expected_attendance: 3, languages: 1.5, accessibility: 2,
  budget_amount: 3, currency: 0.5, event_date: 4, start_time: 1.5, end_time: 1.5, venue: 3, location: 1, "plan.budget_breakdown": 3, "plan.logistics": 2,
  "plan.team": 2, "plan.programme": 3, "plan.promotion": 1, "plan.event_day": 1, "plan.evaluation": 1,
};

const lineCount = (text: string) => text.split(/\r?\n|[;؛]/).filter((l) => l.trim()).length;

/* 0 (nothing) to 1 (usable), judged by what the section has to contain. */
export function sectionSubstance(event: FactReader, key: PlanSectionKey): number {
  const text = event.plan[key]?.trim() ?? "";
  if (!text) return 0;
  const grade = (...met: boolean[]) => Math.max(0.25, met.filter(Boolean).length / met.length);
  switch (key) {
    case "budget_breakdown": {
      const budget = analyseBudget(text, event.currency, event.budgetAmount);
      return budget ? grade(true, budget.rows.length >= 2, budget.remaining === null || budget.remaining >= 0) : grade(lineCount(text) >= 2, /\d/.test(text), false);
    }
    case "programme":
    case "event_day": {
      const schedule = analyseSchedule(text, event.startTime, event.endTime);
      if (schedule.kind === "structured") return grade(true, schedule.rows.length >= 2, schedule.overlapMinutes === 0 && schedule.outsideMinutes === 0);
      return grade(lineCount(text) >= 2 || text.length >= 80, text.length >= 40);
    }
    case "team":
      return grade(lineCount(text) >= 2 || (text.match(/[,،]|\band\b/gu) ?? []).length >= 2, text.length >= 30);
    case "promotion":
      return grade(
        text.length >= 80,
        /regist|rsvp|ticket|book|sign.?up|reply|تسجيل|تذاكر|حجز|تأكيد الحضور/iu.test(text),
        /email|newsletter|poster|flyer|social|instagram|facebook|website|whatsapp|word of mouth|partner|network|mailing|local press|بريد|ملصق|تواصل|موقع|شركاء/iu.test(text),
      );
    default:
      return grade(text.length >= 30);
  }
}

export function computeProgress(
  event: FactReader,
  tasks: readonly Pick<PlanningTask, "stage" | "status">[],
): PlanProgress {
  const stages: StageProgress[] = STAGES.map((stage) => {
    let satisfied = 0;
    let total = 0;
    let earned = 0;
    let possible = 0;
    let begun = false;
    const missing: string[] = [];
    const count = (key: string, amount: number) => {
      const weight = ITEM_WEIGHT[key] ?? 1;
      total += 1;
      possible += weight;
      earned += weight * amount;
      if (amount > 0) begun = true;
      if (amount >= 1) satisfied += 1;
      else missing.push(key);
    };

    for (const fact of stage.facts) count(fact, factIsSet(event, fact) ? 1 : 0);
    for (const section of stage.planSections) count(`plan.${section}`, sectionSubstance(event, section));
    // Accepted tasks share one item's worth of weight between them, so a long
    // to-do list does not drown out the plan itself.
    const accepted = tasks.filter((t) => t.stage === stage.key && t.status !== "suggested");
    if (accepted.length) {
      const done = accepted.filter((t) => t.status === "done").length;
      const weight = possible * 0.2;
      total += accepted.length;
      satisfied += done;
      possible += weight;
      earned += weight * (done / accepted.length);
    }

    const touched = begun || accepted.length > 0 ||
      event.decisions.some((d) => d.stage === stage.key && d.status === "confirmed");
    const complete = total > 0 && satisfied === total;
    return {
      key: stage.key,
      satisfied,
      total,
      // Rounding must never show 100% for a stage that is not finished.
      percent: complete ? 100 : Math.min(99, Math.round((earned / Math.max(possible, 1)) * 100)),
      state: complete ? "complete" : touched ? "in_progress" : "not_started",
      missing,
    };
  });

  const completedStages = stages.filter((s) => s.state === "complete").length;
  const weighted = stages.reduce((n, s) => n + STAGE_WEIGHT[s.key] * s.percent, 0) / 100;
  return {
    percent: completedStages === stages.length ? 100 : Math.min(99, Math.round(weighted)),
    satisfied: stages.reduce((n, s) => n + s.satisfied, 0),
    total: stages.reduce((n, s) => n + s.total, 0),
    stages,
    completedStages,
  };
}

/* The stage worth attention now: the saved one while it is unfinished, else
   the first unfinished stage in journey order. */
export function focusStage(current: StageKey, progress: PlanProgress): StageKey {
  const open = progress.stages.filter((s) => s.state !== "complete").map((s) => s.key);
  return open.includes(current) ? current : open[0] ?? current;
}
