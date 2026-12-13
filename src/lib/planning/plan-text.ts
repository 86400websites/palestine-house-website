/* The event plan as readable plain text (EP1) — used for Copy and for the
   .txt download. Built only from saved data; every empty section says
   "Not decided yet" rather than being filled in. Pure. */

import { formatEventDate, formatMoney, formatTimeRange } from "./format";
import { PLAN_SECTION_LABELS, stageOf, type PlanSectionKey } from "./stages";
import { STATUS_LABELS, type PlanningEvent, type PlanningTask } from "./types";

const MISSING = "Not decided yet";

const val = (v: string | number | null | undefined) =>
  v === null || v === undefined || String(v).trim() === "" ? MISSING : String(v).trim();

function heading(title: string): string {
  return `\n${title.toUpperCase()}\n${"-".repeat(title.length)}`;
}

function section(event: PlanningEvent, key: PlanSectionKey): string {
  return `${heading(PLAN_SECTION_LABELS[key])}\n${val(event.plan[key])}`;
}

export function buildPlanText(
  event: PlanningEvent,
  tasks: readonly PlanningTask[],
  generatedAt: Date = new Date(),
): string {
  const out: string[] = [];
  out.push(event.title);
  out.push("=".repeat(Math.min(event.title.length, 72)));
  out.push(`Palestine House — event plan · ${STATUS_LABELS[event.status]}`);
  out.push(`Prepared ${new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(generatedAt)}`);
  if (event.titleIsProvisional) out.push("(Working title — not confirmed yet)");

  out.push(heading("Event overview"));
  out.push(`Type of event: ${val(event.category)}`);
  out.push(`Description: ${val(event.description)}`);
  out.push(`Current stage: ${stageOf(event.currentStage).label}`);

  out.push(heading("Purpose"));
  out.push(val(event.purpose));

  out.push(heading("Audience"));
  out.push(`Who it is for: ${val(event.audience)}`);
  out.push(`Expected attendance: ${val(event.expectedAttendance)}`);
  out.push(`Languages: ${val(event.languages)}`);
  out.push(`Accessibility: ${val(event.accessibility)}`);

  out.push(heading("Date and location"));
  out.push(`Date: ${val(formatEventDate(event.eventDate))}`);
  out.push(`Time: ${val(formatTimeRange(event.startTime, event.endTime))}`);
  if (event.timezone) out.push(`Time zone: ${event.timezone}`);
  out.push(`Venue: ${val(event.venue)}`);
  out.push(`Location: ${val(event.location)}`);

  out.push(heading("Budget"));
  out.push(`Total budget: ${val(formatMoney(event.budgetAmount, event.currency))}`);
  out.push(section(event, "budget_breakdown").replace(/^\n/, ""));

  for (const key of ["logistics", "team", "programme", "promotion", "event_day"] as const) {
    out.push(section(event, key));
  }

  out.push(heading("Outstanding tasks"));
  const open = tasks.filter((t) => t.status === "todo");
  const suggested = tasks.filter((t) => t.status === "suggested");
  const done = tasks.filter((t) => t.status === "done");
  if (open.length === 0) out.push("None yet");
  for (const t of open) out.push(`[ ] ${t.title}${t.dueDate ? ` (by ${t.dueDate})` : ""}`);
  if (suggested.length > 0) {
    out.push("\nSuggested (not yet accepted):");
    for (const t of suggested) out.push(`  - ${t.title}`);
  }
  if (done.length > 0) {
    out.push("\nDone:");
    for (const t of done) out.push(`[x] ${t.title}`);
  }

  out.push(heading("Confirmed decisions"));
  const confirmed = event.decisions.filter((d) => d.status === "confirmed");
  if (confirmed.length === 0) out.push("None yet");
  for (const d of confirmed) out.push(`- ${d.text}`);
  const ideas = event.decisions.filter((d) => d.status === "suggested");
  if (ideas.length > 0) {
    out.push("\nIdeas under consideration (not decided):");
    for (const d of ideas) out.push(`- ${d.text}`);
  }

  if (event.openQuestions.length > 0) {
    out.push(heading("Open questions"));
    for (const q of event.openQuestions) out.push(`- ${q.text}`);
  }

  out.push(section(event, "evaluation"));
  if ((event.plan.notes ?? "").trim()) out.push(section(event, "notes"));

  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function planFileName(title: string): string {
  const base = title
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 60);
  return `${base || "Event plan"} - plan.txt`;
}
