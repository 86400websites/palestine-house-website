/* Event memory (EP1): the three layers, and how they meet the model.

   1. Conversation history — planning_messages. Only a BOUNDED window of the
      most recent turns is sent with a request (selectRecentMessages).
   2. Structured memory — the facts, plan sections, decisions, open questions
      and tasks on the event. Sent as a compact, redacted block every turn
      (buildModelContext), so the assistant never has to re-read old messages
      to remember the budget.
   3. Compact contextual memory — `summary` + `next_step`, rewritten by the
      assistant as the conversation moves, read back into every request.

   mergeAiUpdate is where the assistant's validated proposal becomes a patch,
   preserving the line between what the PARTNER decided and what the
   ASSISTANT suggested:
     · a fact the partner typed in a form ('manual') is never overwritten — a
       different value becomes a Proposal they can accept or dismiss;
     · a fact stated in conversation ('conversation'/'guided') may be updated
       by a later message ("actually, 80 guests"), so the latest word wins;
     · decisions are only ever ADDED (or a suggestion upgraded to confirmed);
       confirmed decisions are never removed (the database refuses that too);
     · suggested tasks arrive as status 'suggested' and do not count toward
       progress until the partner accepts them.

   Pure module: no server or framework imports, unit-tested in
   tests/unit/planning-memory.test.ts. */

import { redactSensitive } from "./redact";
import {
  FACT_KEYS,
  FACT_LABELS,
  PLAN_SECTION_KEYS,
  PLAN_SECTION_LABELS,
  STAGES,
  stageOf,
  type FactKey,
  type StageKey,
} from "./stages";
import type { PlanProgress } from "./progress";
import type {
  Decision,
  EventPatch,
  OpenQuestion,
  PlanningEvent,
  PlanningMessage,
  PlanningTask,
  Proposal,
} from "./types";
import type { AiFactValue, AiUpdate } from "./updates";

const FACT_PROP: Record<FactKey, keyof PlanningEvent> = {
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

function sameValue(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export type MergeResult = {
  patch: EventPatch;
  tasks: { title: string; stage: StageKey }[];
  newProposals: Proposal[];
};

export function mergeAiUpdate(
  event: PlanningEvent,
  update: AiUpdate,
  makeId: () => string,
): MergeResult {
  const patch: EventPatch = {};
  const proposals: Proposal[] = [...event.proposals];
  const newProposals: Proposal[] = [];

  for (const key of FACT_KEYS) {
    const incoming = update.facts[key];
    if (incoming === undefined) continue;
    const current = factValue(event, key);
    if (sameValue(current, incoming)) continue;

    const lockedByPartner =
      event.fieldSources[key] === "manual" || (key === "title" && !event.titleIsProvisional);

    if (lockedByPartner && current !== null) {
      const already = proposals.some((p) => p.field === key && sameValue(p.value, incoming));
      if (!already && proposals.length < 20) {
        const proposal: Proposal = {
          id: makeId(),
          field: key,
          value: incoming,
          note: `You set ${FACT_LABELS[key].toLowerCase()} yourself; the conversation suggests a different value.`,
        };
        proposals.push(proposal);
        newProposals.push(proposal);
      }
      continue;
    }
    (patch as Record<string, AiFactValue>)[key] = incoming;
  }
  if (newProposals.length > 0) patch.proposals = proposals;

  if (update.decisions.length > 0) {
    const decisions: Decision[] = event.decisions.map((d) => ({ ...d }));
    let changed = false;
    for (const d of update.decisions) {
      const existing = decisions.find((x) => norm(x.text) === norm(d.text));
      if (existing) {
        if (d.confirmed && existing.status === "suggested") {
          existing.status = "confirmed";
          changed = true;
        }
        continue;
      }
      decisions.push({
        id: makeId(),
        text: d.text,
        stage: d.stage,
        status: d.confirmed ? "confirmed" : "suggested",
      });
      changed = true;
    }
    // Keep within the 60-item cap by dropping the OLDEST suggestions only.
    while (decisions.length > 60) {
      const idx = decisions.findIndex((x) => x.status === "suggested");
      if (idx === -1) break;
      decisions.splice(idx, 1);
    }
    if (changed && decisions.length <= 60) patch.decisions = decisions;
  }

  if (update.openQuestions !== null || update.resolvedQuestions.length > 0) {
    const resolved = new Set(update.resolvedQuestions.map(norm));
    const base: OpenQuestion[] =
      update.openQuestions !== null
        ? update.openQuestions.map((q) => {
            const prior = event.openQuestions.find((p) => norm(p.text) === norm(q.text));
            return { id: prior?.id ?? makeId(), text: q.text, stage: q.stage };
          })
        : event.openQuestions;
    const next = base.filter((q) => !resolved.has(norm(q.text))).slice(0, 12);
    const unchanged =
      next.length === event.openQuestions.length &&
      next.every((q, i) => q.text === event.openQuestions[i]?.text);
    if (!unchanged) patch.open_questions = next;
  }

  if (update.stage && update.stage !== event.currentStage) {
    const stage = update.stage;
    const newFact = stageOf(stage).facts.some((key) => Object.hasOwn(patch, key));
    const newDecision = patch.decisions?.some((d) =>
      d.stage === stage && d.status === "confirmed" &&
      !event.decisions.some((prior) => prior.id === d.id && prior.status === "confirmed"),
    );
    if (newFact || newDecision) patch.current_stage = stage;
  }
  if (update.summary && update.summary !== event.summary) patch.summary = update.summary;
  if (update.nextStep && update.nextStep !== event.nextStep) patch.next_step = update.nextStep;

  return { patch, tasks: update.tasks, newProposals };
}

/* ------------------------------------------------------------------------ */
/* Context for the model                                                     */
/* ------------------------------------------------------------------------ */

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/* The structured memory block, as plain labelled text. Contains planning
   information only — never the partner's name, email, account id, the event
   id, or anything from protected guides and templates — and is redacted. */
export function buildModelContext(
  event: PlanningEvent,
  tasks: readonly PlanningTask[],
  progress: PlanProgress,
): string {
  const lines: string[] = [];
  lines.push("CURRENT EVENT MEMORY (saved in the organiser's private plan)");
  lines.push(
    `Title: ${event.title}${event.titleIsProvisional ? " (working title, not yet confirmed)" : ""}`,
  );
  lines.push(`Current stage: ${stageOf(event.currentStage).label}`);
  lines.push(
    `Stages: ${progress.stages
      .map((s) => `${stageOf(s.key).label} — ${s.state.replace("_", " ")}`)
      .join("; ")}`,
  );

  lines.push("Confirmed details (C = typed by organiser in the plan form; S = said in conversation or guided steps):");
  let anyFact = false;
  for (const key of FACT_KEYS) {
    if (key === "title") continue;
    const v = factValue(event, key);
    if (v === null || v === "") continue;
    anyFact = true;
    const tag = event.fieldSources[key] === "manual" ? "C" : "S";
    lines.push(`- ${FACT_LABELS[key]} [${tag}]: ${clip(String(v), 400)}`);
  }
  if (!anyFact) lines.push("- (nothing confirmed yet)");

  const { budgetAmount, currency, expectedAttendance } = event;
  if (budgetAmount !== null && Number.isFinite(budgetAmount) && budgetAmount >= 0 &&
      currency && expectedAttendance !== null && Number.isInteger(expectedAttendance) && expectedAttendance > 0) {
    const perGuest = formatMoney(budgetAmount / expectedAttendance, currency);
    lines.push(`Calculated from saved budget and attendance: about ${perGuest} per expected attendee (total event budget, not a venue allowance).`);
  }

  const missing = FACT_KEYS.filter(
    (k) => k !== "title" && k !== "timezone" && factValue(event, k) === null,
  ).map((k) => FACT_LABELS[k]);
  if (missing.length > 0) lines.push(`Not decided yet: ${missing.join(", ")}`);

  const sections = PLAN_SECTION_KEYS.filter((k) => (event.plan[k] ?? "").trim().length > 0);
  if (sections.length > 0) {
    lines.push("Plan sections written so far:");
    for (const k of sections) {
      lines.push(`- ${PLAN_SECTION_LABELS[k]}: ${clip((event.plan[k] ?? "").replace(/\s+/g, " "), 500)}`);
    }
  }

  const confirmed = event.decisions.filter((d) => d.status === "confirmed");
  const suggested = event.decisions.filter((d) => d.status === "suggested");
  if (confirmed.length > 0) {
    lines.push("Decisions the organiser confirmed:");
    for (const d of confirmed.slice(-20)) lines.push(`- ${clip(d.text, 200)}`);
  }
  if (suggested.length > 0) {
    lines.push("Ideas suggested but NOT confirmed:");
    for (const d of suggested.slice(-10)) lines.push(`- ${clip(d.text, 200)}`);
  }
  if (event.openQuestions.length > 0) {
    lines.push("Open questions:");
    for (const q of event.openQuestions) lines.push(`- ${clip(q.text, 200)}`);
  }

  const openTasks = tasks.filter((t) => t.status === "todo").slice(0, 12);
  const doneTasks = tasks.filter((t) => t.status === "done").length;
  if (openTasks.length > 0 || doneTasks > 0) {
    lines.push(`Tasks: ${doneTasks} done, ${openTasks.length} open`);
    for (const t of openTasks) lines.push(`- [open] ${clip(t.title, 160)}`);
  }

  if (event.summary) lines.push(`Assistant's conversation summary (context only): ${event.summary}`);
  if (event.nextStep) lines.push(`Assistant's suggested next step (not confirmed): ${event.nextStep}`);

  return redactSensitive(lines.join("\n")).text;
}

export type ModelTurn = { role: "user" | "model"; text: string };

/* The bounded recent window: at most `maxMessages` turns and `maxChars`
   characters, newest kept, oldest dropped. Guided-planning prompts are sent
   as model turns so the model sees what was asked. Interrupted assistant
   replies are included (marked) so a retry does not repeat itself. */
export function selectRecentMessages(
  messages: readonly PlanningMessage[],
  maxMessages = 12,
  maxChars = 6000,
): ModelTurn[] {
  const picked: ModelTurn[] = [];
  let chars = 0;
  for (let i = messages.length - 1; i >= 0 && picked.length < maxMessages; i -= 1) {
    const m = messages[i];
    const text =
      m.role === "assistant" && m.status === "interrupted"
        ? `${m.content}\n[this reply was interrupted]`
        : m.content;
    const clipped = clip(redactSensitive(text).text, 2000);
    if (chars + clipped.length > maxChars && picked.length > 0) break;
    chars += clipped.length;
    picked.push({ role: m.role === "user" ? "user" : "model", text: clipped });
  }
  picked.reverse();
  // Gemini expects the conversation to open with a user turn.
  while (picked.length > 0 && picked[0].role === "model") picked.shift();
  // And roles must alternate: merge consecutive same-role turns.
  const merged: ModelTurn[] = [];
  for (const t of picked) {
    const last = merged[merged.length - 1];
    if (last && last.role === t.role) last.text = `${last.text}\n\n${t.text}`;
    else merged.push({ ...t });
  }
  return merged;
}

/* ------------------------------------------------------------------------ */
/* Welcome back — built from saved memory, no AI request                     */
/* ------------------------------------------------------------------------ */

function formatMoney(amount: number, currency: string | null): string {
  if (!currency) return amount.toLocaleString("en-GB");
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount.toLocaleString("en-GB")} ${currency}`;
  }
}

export function welcomeBackMessage(
  event: PlanningEvent,
  progress: PlanProgress,
): string | null {
  const facts: string[] = [];
  if (event.expectedAttendance) facts.push(`for about ${event.expectedAttendance} guests`);
  if (event.budgetAmount !== null) facts.push(`with a budget of ${formatMoney(event.budgetAmount, event.currency)}`);
  if (event.venue) facts.push(`at ${event.venue}`);
  else if (event.location) facts.push(`in ${event.location}`);

  const touched = progress.stages.filter((s) => s.state !== "not_started");
  if (facts.length === 0 && touched.length === 0 && !event.summary) return null;

  const name = event.titleIsProvisional ? "your event" : event.title;
  const parts: string[] = ["Welcome back."];
  parts.push(
    facts.length > 0
      ? `Last time, we were planning ${name} ${facts.join(" ")}.`
      : `Last time, we started planning ${name}.`,
  );

  const discussed = touched.map((s) => stageOf(s.key).label.toLowerCase());
  if (discussed.length > 0) {
    parts.push(`We've already worked on ${listJoin(discussed)}.`);
  }

  const next = nextSuggestedStages(event, progress);
  if (event.nextStep) {
    parts.push(`The next step we noted was: ${event.nextStep}`);
  } else if (next.length > 0) {
    parts.push(
      `Would you like to continue with ${listJoin(
        next.map((k) => stageOf(k).label.toLowerCase()),
        "or",
      )}?`,
    );
  }
  return parts.join("\n\n");
}

/* Up to two stages worth doing next: the current one if unfinished, then the
   first unfinished stages in journey order. */
export function nextSuggestedStages(event: PlanningEvent, progress: PlanProgress): StageKey[] {
  const unfinished = progress.stages.filter((s) => s.state !== "complete").map((s) => s.key);
  const ordered = [
    ...(unfinished.includes(event.currentStage) ? [event.currentStage] : []),
    ...STAGES.map((s) => s.key).filter((k) => unfinished.includes(k) && k !== event.currentStage),
  ];
  return ordered.slice(0, 2);
}

function listJoin(items: string[], word = "and"): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
}
