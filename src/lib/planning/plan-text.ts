/* The event plan as readable plain text (EP1) — used for Copy and for the
   .txt download. Built only from saved data; every empty section says
   "Not decided yet" rather than being filled in. Pure. */

import { formatEventDate, formatEventType, formatMoney, formatTimeRange } from "./format";
import { budgetPerAttendee } from "./calculations";
import { openItems } from "./open-items";
import { sectionText } from "./plan-tables";
import { PLAN_SECTION_LABELS, stageOf, type PlanSectionKey } from "./stages";
import { STATUS_LABELS, type PlanningEvent, type PlanningTask } from "./types";

const MISSING = "Not decided yet";

const val = (v: string | number | null | undefined) =>
  v === null || v === undefined || String(v).trim() === "" ? MISSING : String(v).trim();

type PlanBlock =
  | { kind: "title" | "text"; text: string }
  | { kind: "heading"; text: string; compact: boolean };

export function buildPlanBlocks(
  event: PlanningEvent,
  tasks: readonly PlanningTask[],
  generatedAt: Date,
  includeSuggestions: boolean,
): PlanBlock[] {
  const blocks: PlanBlock[] = [{ kind: "title", text: event.title }];
  const text = (text: string) => blocks.push({ kind: "text", text });
  const heading = (text: string, compact = false) => blocks.push({ kind: "heading", text, compact });
  const section = (key: PlanSectionKey, compact = false) => {
    heading(PLAN_SECTION_LABELS[key], compact);
    text(val(sectionText(key, event.plan[key], event)));
  };

  text(`Palestine House — event plan · ${STATUS_LABELS[event.status]}`);
  text(`Prepared ${new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(generatedAt)}`);
  if (event.titleIsProvisional) text("(Working title — not confirmed yet)");

  heading("Event overview");
  text(`Type of event: ${val(formatEventType(event.category))}`);
  text(`Description: ${val(event.description)}`);
  text(`Current stage: ${stageOf(event.currentStage).label}`);

  heading("Purpose");
  text(val(event.purpose));

  heading("Audience");
  text(`Who it is for: ${val(event.audience)}`);
  text(`Expected attendance: ${val(event.expectedAttendance)}`);
  text(`Languages: ${val(event.languages)}`);
  text(`Accessibility: ${val(event.accessibility)}`);

  heading("Date and location");
  text(`Date: ${val(formatEventDate(event.eventDate))}`);
  text(`Time: ${val(formatTimeRange(event.startTime, event.endTime))}`);
  if (event.timezone) text(`Time zone: ${event.timezone}`);
  text(`Venue: ${val(event.venue)}`);
  text(`Location: ${val(event.location)}`);

  heading("Budget");
  text(`Total budget: ${val(formatMoney(event.budgetAmount, event.currency))}`);
  const each = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);
  if (each !== null && event.currency) text(`Budget per attendee: ${formatMoney(Math.round(each * 100) / 100, event.currency)}`);
  section("budget_breakdown", true);

  for (const key of ["logistics", "team", "programme", "promotion", "event_day"] as const) {
    section(key);
  }

  if (event.acceptedResources?.length) {
    heading("Accepted Program Library resources");
    for (const item of event.acceptedResources) text(`- ${item.title} — ${item.category || item.collection}`);
    text("Recheck current approval, availability, expertise and rights.");
  } else if (event.acceptedResources === undefined) {
    heading("Program Library resources");
    text("Accepted resources could not be loaded.");
  }

  heading("Outstanding tasks");
  const open = tasks.filter((t) => t.status === "todo");
  const suggested = tasks.filter((t) => t.status === "suggested");
  const done = tasks.filter((t) => t.status === "done");
  if (open.length === 0) text("None yet");
  for (const t of open) text(`[ ] ${t.title}${t.dueDate ? ` (by ${t.dueDate})` : ""}`);
  if (includeSuggestions && suggested.length > 0) {
    text("\nSuggested (not yet accepted):");
    for (const t of suggested) text(`  - ${t.title}`);
  }
  if (done.length > 0) {
    text("\nDone:");
    for (const t of done) text(`[x] ${t.title}`);
  }

  heading("Confirmed decisions");
  const confirmed = event.decisions.filter((d) => d.status === "confirmed");
  if (confirmed.length === 0) text("None yet");
  for (const d of confirmed) text(`- ${d.text}`);
  const ideas = event.decisions.filter((d) => d.status === "suggested");
  if (includeSuggestions && ideas.length > 0) {
    text("\nIdeas under consideration (not decided):");
    for (const d of ideas) text(`- ${d.text}`);
  }

  const unsettled = openItems(event, tasks);
  if (unsettled.length > 0) {
    heading("Open decisions and next actions");
    for (const item of unsettled) text(`- ${item.text}`);
  }

  section("evaluation");
  if ((event.plan.notes ?? "").trim()) section("notes");

  return blocks;
}

export function buildPlanText(
  event: PlanningEvent,
  tasks: readonly PlanningTask[],
  generatedAt: Date = new Date(),
): string {
  const out = buildPlanBlocks(event, tasks, generatedAt, true).map((block) => {
    if (block.kind === "title") return `${block.text}\n${"=".repeat(Math.min(block.text.length, 72))}`;
    if (block.kind === "heading") {
      return `${block.compact ? "" : "\n"}${block.text.toUpperCase()}\n${"-".repeat(block.text.length)}`;
    }
    return block.text;
  });
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function planFileName(title: string, extension: "txt" | "docx" = "txt"): string {
  const safeTitle = title
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, "")
    .trim()
    .replace(/\s+/g, " ");
  const base = Array.from(safeTitle).slice(0, 60).join("");
  return `${base || "Event plan"} - plan.${extension}`;
}
