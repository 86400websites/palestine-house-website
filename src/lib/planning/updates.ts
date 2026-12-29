/* Validation of the assistant's proposed memory update (EP1).

   The model may END its reply with a JSON object after a marker line (see
   ai/system-instruction.ts). That object is untrusted text. It is parsed here,
   every field is checked against a strict whitelist with types and limits,
   and anything that does not pass is dropped — never "repaired" into
   something the partner did not say. Nothing in it can name a table, a user,
   another event or an operation: the result is a plain value object that
   memory.ts turns into a patch for planning_apply_ai_update, which enforces
   the same rules again in the database. */

import { PLAN_SECTION_KEYS, isFactKey, isStageKey, type FactKey, type StageKey } from "./stages";
import { redactSensitive } from "./redact";
import type { PlanningEvent } from "./types";

export type AiFactValue = string | number;

export type AiUpdate = {
  facts: Partial<Record<FactKey, AiFactValue>>;
  decisions: { text: string; stage: StageKey; confirmed: boolean }[];
  openQuestions: { text: string; stage: StageKey }[] | null; // null = leave as is
  resolvedQuestions: string[];
  tasks: { title: string; stage: StageKey }[];
  stage: StageKey | null;
  summary: string | null;
  nextStep: string | null;
  choices: string[];
  planDraft?: PlanningEvent["plan"];
};

export const EMPTY_UPDATE: AiUpdate = {
  facts: {},
  decisions: [],
  openQuestions: null,
  resolvedQuestions: [],
  tasks: [],
  stage: null,
  summary: null,
  nextStep: null,
  choices: [],
};

/* One decision menu, with labels and the free-text action owned by the UI. */
export function validateReplyChoices(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) return [];
  const choices: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || item.length > 220 || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(item)) return [];
    const choice = item.trim();
    const key = choice.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
    if (choice.length < 3 || !/\p{L}/u.test(choice) || seen.has(key)) return [];
    seen.add(key);
    choices.push(choice);
  }
  return choices;
}

/* Choices must answer a visible, final question; otherwise keep the prose and
   discard the buttons rather than showing an unexplained decision menu. */
export function choicesForReply(reply: string, choices: string[]): string[] {
  const lastLine = reply.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1) ?? "";
  return /[?؟]["'”’*\s]*$/u.test(lastLine) ? choices : [];
}

const TEXT_LIMITS: Partial<Record<FactKey, number>> = {
  title: 120,
  category: 80,
  description: 2000,
  purpose: 1500,
  audience: 1500,
  timezone: 64,
  venue: 300,
  location: 300,
  languages: 200,
  accessibility: 1000,
};

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  if (t.length === 0 || t.length > max) return null;
  return t;
}

function validDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  const year = d.getUTCFullYear();
  return year >= 2000 && year <= 2100 ? v : null;
}

function validTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(v.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

export function validateFact(key: FactKey, value: unknown): AiFactValue | null {
  switch (key) {
    case "expected_attendance": {
      const n = typeof value === "string" ? Number(value.replace(/[, ]/g, "")) : value;
      return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100000 ? n : null;
    }
    case "budget_amount": {
      const n = typeof value === "string" ? Number(value.replace(/[, ]/g, "")) : value;
      return typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e10
        ? Math.round(n * 100) / 100
        : null;
    }
    case "currency": {
      if (typeof value !== "string") return null;
      const c = value.trim().toUpperCase();
      return /^[A-Z]{3}$/.test(c) ? c : null;
    }
    case "event_date":
      return validDate(value);
    case "start_time":
    case "end_time":
      return validTime(value);
    default:
      return cleanText(value, TEXT_LIMITS[key] ?? 300);
  }
}

/* Extract the JSON object from the text after the marker. Accepts a bare
   object or one wrapped in a ```json fence; anything else yields null. */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

/* A reviewable copy of complete plan sections, separate from automatic memory writes. */
export function validatePlanDraft(value: unknown): PlanningEvent["plan"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const entries = PLAN_SECTION_KEYS.flatMap((key) => {
    const raw = source[key];
    if (typeof raw !== "string" || raw.length > 1600 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u202A-\u202E\u2066-\u2069]/u.test(raw)) return [];
    const text = redactSensitive(raw.trim()).text;
    return text && text.length <= 1600 ? [[key, text] as const] : [];
  });
  return entries.length > 0 && entries.length <= 4 ? Object.fromEntries(entries) : undefined;
}

export function parseAiUpdate(raw: string | null | undefined): AiUpdate {
  if (!raw || raw.length > 20000) return EMPTY_UPDATE;
  const obj = extractJsonObject(raw);
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return EMPTY_UPDATE;
  const o = obj as Record<string, unknown>;

  const facts: AiUpdate["facts"] = {};
  if (o.facts && typeof o.facts === "object" && !Array.isArray(o.facts)) {
    for (const [k, v] of Object.entries(o.facts as Record<string, unknown>)) {
      if (!isFactKey(k)) continue;
      const valid = validateFact(k, v);
      if (valid !== null) facts[k] = valid;
    }
  }

  const decisions: AiUpdate["decisions"] = [];
  if (Array.isArray(o.decisions)) {
    for (const d of o.decisions.slice(0, 6)) {
      if (!d || typeof d !== "object") continue;
      const r = d as Record<string, unknown>;
      const text = cleanText(r.text, 500);
      if (text && isStageKey(r.stage)) {
        decisions.push({ text, stage: r.stage, confirmed: r.confirmed === true });
      }
    }
  }

  let openQuestions: AiUpdate["openQuestions"] = null;
  if (Array.isArray(o.open_questions)) {
    openQuestions = [];
    for (const q of o.open_questions.slice(0, 8)) {
      if (!q || typeof q !== "object") continue;
      const r = q as Record<string, unknown>;
      const text = cleanText(r.text, 300);
      if (text && isStageKey(r.stage)) openQuestions.push({ text, stage: r.stage });
    }
  }

  const resolvedQuestions: string[] = [];
  if (Array.isArray(o.resolved_questions)) {
    for (const q of o.resolved_questions.slice(0, 8)) {
      const text = cleanText(q, 300);
      if (text) resolvedQuestions.push(text);
    }
  }

  const tasks: AiUpdate["tasks"] = [];
  if (Array.isArray(o.tasks)) {
    for (const t of o.tasks.slice(0, 5)) {
      if (!t || typeof t !== "object") continue;
      const r = t as Record<string, unknown>;
      const title = cleanText(r.title, 300);
      if (title && isStageKey(r.stage)) tasks.push({ title, stage: r.stage });
    }
  }

  return {
    facts,
    decisions,
    openQuestions,
    resolvedQuestions,
    tasks,
    stage: isStageKey(o.stage) ? o.stage : null,
    summary: cleanText(o.summary, 1200),
    nextStep: cleanText(o.next_step, 400),
    choices: validateReplyChoices(o.choices),
    planDraft: validatePlanDraft(o.plan_draft),
  };
}
