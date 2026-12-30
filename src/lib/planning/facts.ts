/* Reads one structured fact from an event by its database key. */
import type { FactKey } from "./stages";
import type { PlanningEvent } from "./types";

export const FACT_PROP: Record<FactKey, keyof PlanningEvent> = {
  title: "title",
  category: "category",
  description: "description",
  purpose: "purpose",
  audience: "audience",
  expected_attendance: "expectedAttendance",
  budget_amount: "budgetAmount",
  currency: "currency",
  event_date: "eventDate",
  start_time: "startTime",
  end_time: "endTime",
  timezone: "timezone",
  venue: "venue",
  location: "location",
  languages: "languages",
  accessibility: "accessibility",
};

export function factValue(event: PlanningEvent, key: FactKey): string | number | null {
  const v = event[FACT_PROP[key]];
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number") return v;
  return null;
}
