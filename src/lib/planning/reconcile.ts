/* One plan, one set of facts.

   The saved facts (attendance, budget, date, times, venue …) are the single
   source of truth. Decisions, open questions and plan prose often restate
   them, so when the organiser approves a new value those restatements have to
   follow, or the plan contradicts itself. This module finds every place that
   repeats the OLD value of a changed fact and rewrites just that value,
   leaving the rest of the sentence alone. Nothing is applied here: the review
   dialog shows each rewrite, and saving it is the organiser's action.

   Pure module, unit-tested in tests/unit/planning-reconcile.test.ts. */

import { budgetPerAttendee } from "./calculations";
import { formatEventDate, formatMoney } from "./format";
import type { FactKey, PlanSectionKey } from "./stages";
import { PLAN_SECTION_KEYS } from "./stages";
import type { Decision, PlanningEvent } from "./types";

export type FactChange = { field: FactKey; from: string | number | null; to: string | number };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/* Western digits for matching only; the original text keeps its own. */
export function westernDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(EASTERN_DIGITS.indexOf(d)));
}

const PEOPLE = "(?:guests?|attendees?|people|persons?|participants?|visitors?|diners?|seats?|places?|ضيفا?ً?|ضيوف|شخصا?ً?|أشخاص|اشخاص|حاضرا?ً?|مشاركا?ً?|مقعدا?ً?)";
const ATTENDANCE_LEAD = "(?:attendance|audience|capacity|guest count|headcount|guests|الحضور|عدد الضيوف|السعة|الجمهور)";

/* Every number in the text that states how many people are coming. A group
   size ("tables of 10 guests"), a price or a time is not attendance. */
export function attendanceMentions(text: string): { value: number; start: number; end: number }[] {
  const source = westernDigits(text);
  const found: { value: number; start: number; end: number }[] = [];
  const add = (digits: string, start: number) => {
    const value = Number(digits.replace(/,/g, ""));
    const before = source.slice(Math.max(0, start - 40), start);
    if (!Number.isInteger(value) || value < 1 || value > 100000) return;
    if (/[£$€]\s?$|[\d.:]$|\b(?:gbp|usd|eur)\s?$/iu.test(before)) return;
    if (/\b(?:tables?|groups?|rows?|teams?|sets?|pairs?|each|every|per)\s+(?:of\s+|for\s+|at\s+)?(?:up to\s+|about\s+|around\s+)?(?:\d+\s*(?:-|–|to|or)\s*)?$/iu.test(before)) return;
    if (/(?:طاولات?|مجموعات?|لكل)\s+(?:من\s+|تتسع\s+(?:ل|لـ)\s*)?(?:\d+\s*(?:-|–|إلى)\s*)?$/u.test(before)) return;
    if (found.some((m) => m.start === start)) return;
    found.push({ value, start, end: start + digits.length });
  };
  for (const m of source.matchAll(new RegExp(`(?<![\\d.,:£$€])(\\d{1,3}(?:,\\d{3})+|\\d{1,6})(?![\\d:%]|[.,]\\d)(?=\\s*(?:[-–]\\s*)?(?:\\p{L}+\\s+){0,2}${PEOPLE}(?!\\p{L}))`, "giu"))) add(m[1], m.index);
  for (const m of source.matchAll(new RegExp(`${ATTENDANCE_LEAD}\\s*(?:is|was|of|for|at|to|will be|:|=|هو|يبلغ)?\\s*(?:about|around|up to|from|حوالي|نحو)?\\s*(\\d{1,3}(?:,\\d{3})+|\\d{1,6})(?![\\d:%]|[.,]\\d)`, "giu"))) {
    add(m[1], m.index + m[0].length - m[1].length);
  }
  return found.sort((a, b) => a.start - b.start);
}

/* What a room can hold does not grow because more people were invited. */
export const CAPACITY = /\bcapacity\b|\b(?:holds|seats) up to\b|السعة|سعة|يتسع/iu;

function replaceAttendance(text: string, from: number, to: number): string {
  if (CAPACITY.test(text)) return text;
  const mentions = attendanceMentions(text);
  // "from 50 to 100 guests" already tells the whole story.
  if (mentions.some((m) => m.value === to)) return text;
  let out = text;
  for (const m of mentions.filter((x) => x.value === from).reverse()) {
    const original = text.slice(m.start, m.end);
    const digits = /[٠-٩]/.test(original) ? String(to).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]) : String(to);
    out = out.slice(0, m.start) + digits + out.slice(m.end);
  }
  return out;
}

const plainNumber = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function replaceMoney(text: string, from: number, to: number, currency: string | null, guard?: RegExp): string {
  if (guard && !guard.test(text)) return text;
  const grouped = from.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const forms = [...new Set([grouped, plainNumber(from), from.toFixed(2)])].map(escape).join("|");
  const code = currency ? escape(currency) : "[A-Z]{3}";
  const next = formatMoney(to, currency) ?? plainNumber(to);
  if (new RegExp(`(?<![\\d.,])${escape(plainNumber(to))}(?![\\d]|[.,]\\d)`).test(text.replace(/(?<=\d),(?=\d{3})/g, ""))) return text;
  return text.replace(new RegExp(`(?:[£$€]\\s?|${code}\\s?)(?:${forms})(?:\\.0{1,2})?(?![\\d]|[.,]\\d)|(?<![\\d.,])(?:${forms})(?![\\d]|[.,]\\d)\\s?(?:${code}|pounds)`, "gu"), next);
}

function clockForms(value: string): string[] {
  const [h, m] = value.slice(0, 5).split(":").map(Number);
  const hour = h % 12 || 12;
  const half = h < 12 ? "a" : "p";
  const minutes = String(m).padStart(2, "0");
  const twelve = [`${hour}:${minutes}`, ...(m === 0 ? [String(hour)] : [])].map((t) => `${t}\\s?${half}\\.?m\\.?`);
  return [`${String(h).padStart(2, "0")}:${minutes}(?!\\d)`, ...twelve];
}

/* The new value for one text, given the approved changes. */
export function rewriteText(text: string, changes: readonly FactChange[], event: PlanningEvent): string {
  let out = text;
  const get = (field: FactKey) => changes.find((c) => c.field === field);
  const attendance = get("expected_attendance");
  const budget = get("budget_amount");
  const currency = String(get("currency")?.to ?? event.currency ?? "") || null;
  if (attendance || budget) {
    const before = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);
    const after = budgetPerAttendee(budget ? Number(budget.to) : event.budgetAmount, attendance ? Number(attendance.to) : event.expectedAttendance);
    if (before !== null && after !== null && before !== after) {
      out = replaceMoney(out, Math.round(before * 100) / 100, Math.round(after * 100) / 100, currency, /\b(?:per|a|each|every)\s+(?:guest|head|person|attendee)|لكل\s+(?:ضيف|شخص)/iu);
    }
  }
  if (attendance && attendance.from !== null) out = replaceAttendance(out, Number(attendance.from), Number(attendance.to));
  if (budget && budget.from !== null) out = replaceMoney(out, Number(budget.from), Number(budget.to), currency, /budget|spend|cost|limit|ميزانية|تكلفة/iu);
  for (const field of ["start_time", "end_time"] as const) {
    const change = get(field);
    if (change?.from) out = out.replace(new RegExp(`(?<![\\d:])(?:${clockForms(String(change.from)).join("|")})`, "giu"), String(change.to).slice(0, 5));
  }
  const date = get("event_date");
  if (date?.from) {
    const d = new Date(`${date.from}T12:00:00Z`);
    const parts = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(d);
    const forms = [String(date.from), formatEventDate(String(date.from)), parts({ day: "numeric", month: "long", year: "numeric" }), parts({ day: "numeric", month: "long" }), parts({ day: "numeric", month: "short" })]
      .filter((x): x is string => Boolean(x));
    out = out.replace(new RegExp(`(?<!\\d)(?:${[...new Set(forms)].map(escape).join("|")})(?!\\p{L})`, "giu"), formatEventDate(String(date.to)) ?? String(date.to));
  }
  for (const field of ["venue", "location"] as const) {
    const change = get(field);
    const from = String(change?.from ?? "").trim();
    if (change && from.length >= 3 && !out.toLowerCase().includes(String(change.to).toLowerCase())) {
      out = out.replace(new RegExp(`(?<!\\p{L})${escape(from)}(?!\\p{L})`, "giu"), String(change.to));
    }
  }
  return out;
}

export type Rewrite = { from: string; to: string };

/* Confirmed decisions that restate an old value are superseded by a new
   decision that says the same with the new value. `replaces` ties the two
   together; the database keeps the old one in the decision history. */
export function reconcileDecisions(
  decisions: readonly Decision[],
  changes: readonly FactChange[],
  event: PlanningEvent,
  makeId: () => string,
): { decisions: Decision[]; rewrites: Rewrite[] } {
  const rewrites: Rewrite[] = [];
  const attendance = changes.find((c) => c.field === "expected_attendance");
  const next = decisions.map((d) => {
    const text = rewriteText(d.text, changes, event).slice(0, 500);
    if (text === d.text) return d;
    if (d.status === "suggested") return { ...d, text };
    rewrites.push({ from: d.text, to: text });
    const { replaces: _old, ...rest } = d;
    void _old;
    return { ...rest, id: makeId(), text, replaces: d.id, ...(d.subject === "attendance" && attendance ? { value: Number(attendance.to) } : {}) };
  });
  const seen = new Set<string>();
  return {
    decisions: next.filter((d) => {
      const key = d.text.replace(/\s+/g, " ").trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    rewrites,
  };
}

/* "Capacity: 50 guests" in a draft usually only repeats the guest count, so
   it becomes the guest count, with the capacity named as unconfirmed. */
function capacityLine(line: string, changes: readonly FactChange[]): string {
  const change = changes.find((c) => c.field === "expected_attendance");
  if (!change || !CAPACITY.test(line) || /confirm|maximum|\bmax\b|مؤكد|الأقصى/iu.test(line)) return line;
  const plain = /^(\s*[-*•]?\s*)(?:venue |room |seating )?(?:capacity|السعة|سعة المكان)\s*[:：]\s*(\d[\d,]*)\s*\p{L}*\s*$/iu.exec(westernDigits(line));
  if (!plain || Number(plain[2].replace(/,/g, "")) !== Number(change.from)) return line;
  return /[\u0600-\u06ff]/u.test(line) ? `${plain[1]}عدد الضيوف: ${change.to} (يلزم تأكيد سعة المكان)` : `${plain[1]}Guests: ${change.to} (venue capacity to be confirmed)`;
}

/* Plan sections whose prose still states an old value. Structured rows such
   as "Dinner | 60" are durations and amounts, not restated facts. */
export function reconcileSections(
  plan: PlanningEvent["plan"],
  changes: readonly FactChange[],
  event: PlanningEvent,
): Partial<Record<PlanSectionKey, Rewrite>> {
  const out: Partial<Record<PlanSectionKey, Rewrite>> = {};
  for (const key of PLAN_SECTION_KEYS) {
    const text = plan[key];
    if (!text?.trim()) continue;
    const to = text.split("\n").map((line) => (/\|/.test(line) ? line : rewriteText(capacityLine(line, changes), changes, event))).join("\n");
    if (to !== text) out[key] = { from: text, to };
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* What the organiser's own words ask to change                              */
/* ------------------------------------------------------------------------ */

export type RequestedChange = FactChange & {
  /* false while the organiser is only wondering ("what if we had 200?"). */
  committed: boolean;
};

const HYPOTHETICAL = /\b(?:what if|what would|if we|if i|suppose|imagine|hypothetical|could we|can we|should we|would it|might)\b|(?:ماذا لو|لو كان|هل يمكن|إذا كان)/iu;

/* Reads an explicit new attendance or budget out of a message, so that a
   change the organiser clearly asked for is never lost because the model
   left it out of its update. Ambiguous wording yields nothing. */
export function requestedChanges(message: string, event: PlanningEvent): RequestedChange[] {
  const out: RequestedChange[] = [];
  const text = westernDigits(message);
  const committed = !HYPOTHETICAL.test(text);
  const values = attendanceMentions(text).filter((m) => !/\b(?:from|instead of|not|rather than)\s*$|(?:من|بدلاً من|بدلا من)\s*$/iu.test(text.slice(0, m.start)));
  const range = /(?:from|من)\s+(\d{1,6})\s+(?:to|إلى|الى)\s+(\d{1,6})(?=\s*(?:\p{L}+\s+){0,2}(?:guests?|people|attendees?|ضيف|ضيوف|شخص))/iu.exec(text);
  const attendance = new Set(range ? [Number(range[2])] : values.map((m) => m.value));
  attendance.delete(event.expectedAttendance ?? -1);
  if (attendance.size === 1) out.push({ field: "expected_attendance", from: event.expectedAttendance, to: [...attendance][0], committed });

  if (/budget|ميزانية/iu.test(text)) {
    const amounts = new Set<number>();
    for (const m of text.matchAll(/(?:[£$€]\s?|\b(?:GBP|USD|EUR|CAD|AUD|JOD)\s?)(\d{1,3}(?:,\d{3})+|\d{1,8})(?:\.(\d{1,2}))?(k)?(?!\d)/giu)) {
      const context = text.slice(Math.max(0, m.index - 60), m.index);
      if (/\b(?:from|instead of|not)\s*$/iu.test(context)) continue;
      if (!/budget[^.!?؟]{0,60}$|ميزانية[^.!?؟]{0,60}$/iu.test(context) && !/^[^.!?؟]{0,20}(?:budget|ميزانية)/iu.test(text.slice(m.index + m[0].length))) continue;
      if (/^\s*(?:per|a|each|لكل)\s/iu.test(text.slice(m.index + m[0].length))) continue;
      amounts.add(Number(`${m[1].replace(/,/g, "")}.${m[2] ?? "0"}`) * (m[3] ? 1000 : 1));
    }
    amounts.delete(event.budgetAmount ?? -1);
    if (amounts.size === 1) out.push({ field: "budget_amount", from: event.budgetAmount, to: [...amounts][0], committed });
  }
  return out;
}

/* Whether a value the model reported can be traced to what the organiser
   wrote. Checked for the facts a wrong guess would damage; an untraceable
   one goes to review instead of straight into the plan. */
export function groundedInWords(field: FactKey, value: string | number, words: string): boolean {
  const text = westernDigits(words).toLowerCase();
  const compact = text.replace(/(?<=\d),(?=\d{3})/g, "");
  const hasNumber = (n: number) => new RegExp(`(?<![\\d.])${escape(plainNumber(n))}(?:\\.0+)?(?![\\d]|\\.\\d)`).test(compact);
  switch (field) {
    case "expected_attendance":
      return hasNumber(Number(value)) || /\b(?:dozen|hundred|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|thousand)\b|عشر|مئة|مائة|خمس|ست|سبع|ثمان|تسع|ثلاث/u.test(text);
    case "budget_amount":
      return hasNumber(Number(value)) || (Number(value) % 1000 === 0 && new RegExp(`(?<!\\d)${Number(value) / 1000}\\s?k\\b`).test(compact)) || /\b(?:hundred|thousand)\b|ألف|مئة|مائة|no budget|free/u.test(text);
    case "event_date": {
      const d = new Date(`${value}T12:00:00Z`);
      const day = d.getUTCDate();
      const months = ["en-GB", "ar"].flatMap((locale) => (["long", "short"] as const).map((month) => new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" }).format(d).toLowerCase()));
      return text.includes(String(value)) || (new RegExp(`(?<!\\d)0?${day}(?!\\d)`).test(text) && (months.some((m) => text.includes(m)) || new RegExp(`(?<!\\d)0?${d.getUTCMonth() + 1}(?!\\d)`).test(text.replace(new RegExp(`(?<!\\d)0?${day}(?!\\d)`), ""))));
    }
    case "start_time":
    case "end_time": {
      const [h, m] = String(value).split(":").map(Number);
      const hour = h % 12 || 12;
      if (new RegExp(`(?<![\\d:])(?:${clockForms(String(value)).join("|")})`, "iu").test(text)) return true;
      if (m === 0 && ((h === 12 && /\bnoon\b|ظهر/u.test(text)) || (h === 0 && /midnight|منتصف الليل/u.test(text)))) return true;
      return new RegExp(`(?<![\\d:.,£$€])0?(?:${h}|${hour})${m === 0 ? "(?::00)?" : `[:.]${String(m).padStart(2, "0")}`}(?![\\d:%]|[.,]\\d)`).test(text);
    }
    case "venue":
    case "location": {
      const tokens = String(value).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
      return tokens.length === 0 || tokens.some((t) => text.includes(t));
    }
    default:
      return true;
  }
}
