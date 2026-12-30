/* Validation of the assistant's proposed memory update (EP1).

   The model may END its reply with a JSON object after a marker line (see
   ai/system-instruction.ts). That object is untrusted text. It is parsed here,
   every field is checked against a strict whitelist with types and limits,
   and anything that does not pass is dropped — never "repaired" into
   something the partner did not say. Nothing in it can name a table, a user,
   another event or an operation: the result is a plain value object that
   memory.ts turns into a patch for planning_apply_ai_update, which enforces
   the same rules again in the database. */

import { canonicalSection } from "./plan-tables";
import { objectEnd } from "./ai/internal-data";
import { PLAN_SECTION_KEYS, isFactKey, isPlanSectionKey, isStageKey, type FactKey, type StageKey } from "./stages";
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

/* Punctuation-only fixes for JSON a model almost got right: typographic
   quotes used as delimiters, raw line breaks inside strings, and
   commas before a closing bracket. The words themselves are never altered. */
function repairJson(text: string): string {
  let out = "";
  let inString = false;
  const source = /"\s*:/.test(text) ? text : text.replace(/[“”„]/g, '"');
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (inString) {
      if (c === "\\") {
        out += c + (source[i + 1] ?? "");
        i += 1;
        continue;
      }
      if (c === '"') inString = false;
      out += c === "\n" ? "\\n" : c === "\r" ? "" : c === "\t" ? "\\t" : c;
      continue;
    }
    if (c === '"') inString = true;
    if (c === "," && /^\s*[}\]]/.test(source.slice(i + 1))) continue;
    out += c;
  }
  return out;
}

/* A reply that ran out of room ends mid-object. Keep only the top-level
   members that arrived whole; a half-written value is never used. */
function completeMembers(text: string): string | null {
  let depth = 0;
  let inString = false;
  let lastComma = -1;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") depth -= 1;
    else if (c === "," && depth === 1) lastComma = i;
  }
  return lastComma === -1 ? null : `${text.slice(0, lastComma)}}`;
}

function readObject(raw: string): { value: unknown; complete: boolean } {
  const start = raw.indexOf("{");
  if (start === -1) return { value: null, complete: false };
  const attempt = (text: string | null) => {
    if (text === null) return undefined;
    for (const candidate of [text, repairJson(text)]) {
      try {
        return JSON.parse(candidate) as unknown;
      } catch {
        /* try the next form */
      }
    }
    return undefined;
  };
  const end = objectEnd(raw, start);
  const last = raw.lastIndexOf("}");
  const whole = (end === -1 ? undefined : attempt(raw.slice(start, end))) ??
    (last > start ? attempt(raw.slice(start, last + 1)) : undefined);
  if (whole !== undefined) return { value: whole, complete: true };
  const partial = attempt(completeMembers(raw.slice(start)));
  return { value: partial ?? null, complete: false };
}

/* The JSON object in the text after the marker: bare, fenced or lightly
   malformed. Null when nothing usable can be read. */
export function extractJsonObject(raw: string): unknown {
  return readObject(raw).value;
}

export const PLAN_DRAFT_SECTION_MAX = 4000;

/* A reviewable copy of complete plan sections, separate from automatic memory writes. */
export function validatePlanDraft(value: unknown): PlanningEvent["plan"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const entries = PLAN_SECTION_KEYS.flatMap((key) => {
    const raw = source[key];
    if (typeof raw !== "string" || raw.length > PLAN_DRAFT_SECTION_MAX || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u202A-\u202E\u2066-\u2069]/u.test(raw)) return [];
    const text = canonicalSection(key, redactSensitive(raw.trim()).text);
    return text && text.length <= PLAN_DRAFT_SECTION_MAX ? [[key, text] as const] : [];
  });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/* How the update that came with a reply fared. "none" means the reply had
   nothing to save; "partial" that some of it was cut off or refused;
   "unreadable" that there was an update and none of it could be used. The
   last two are always told to the organiser, never swallowed. */
export type UpdateStatus = "none" | "ok" | "partial" | "unreadable";

const MAX_UPDATE_CHARS = 48000;

export function readAiUpdate(raw: string | null | undefined): { update: AiUpdate; status: UpdateStatus } {
  if (raw === null || raw === undefined) return { update: EMPTY_UPDATE, status: "none" };
  if (raw.length > MAX_UPDATE_CHARS) return { update: EMPTY_UPDATE, status: "unreadable" };
  const { value, complete } = readObject(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) return { update: EMPTY_UPDATE, status: "unreadable" };
  const update = validateUpdate(value as Record<string, unknown>);
  if (!complete) return { update, status: "partial" };
  if (Object.keys(value).length === 0) return { update, status: "none" };
  // A plan section or detail that was offered and refused must not vanish
  // without a word.
  const o = value as Record<string, unknown>;
  const offered = (v: unknown, known: (k: string) => boolean) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).filter(([k, x]) => known(k) && x !== null && x !== "").length : 0;
  const lost =
    offered(o.plan_draft, isPlanSectionKey) > Object.keys(update.planDraft ?? {}).length ||
    offered(o.facts, isFactKey) > Object.keys(update.facts).length;
  return { update, status: lost ? "partial" : "ok" };
}

export function parseAiUpdate(raw: string | null | undefined): AiUpdate {
  return readAiUpdate(raw).update;
}

function validateUpdate(o: Record<string, unknown>): AiUpdate {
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
    for (const t of o.tasks.slice(0, 8)) {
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
