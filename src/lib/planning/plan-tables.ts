/* Programme, budget and team rows as tables (F12, F13).

   A plan section is stored as text, one row per line, so that the assistant,
   the organiser and the database share one simple format. No reader should
   ever see that format: the screen, the review, the PDF and the Word file all
   take their tables from here, and the editor writes back through here. */

import { analyseBudget, analyseSchedule } from "./calculations";
import { formatMoney } from "./format";
import { westernDigits } from "./reconcile";
import type { PlanSectionKey } from "./stages";
import type { PlanningEvent } from "./types";

export type ProgrammeRow = { label: string; minutes: number | null; start: string | null; end: string | null };
export type BudgetRow = { label: string; amount: string; status: "estimate" | "confirmed" };

const CLOCK = "(?:[01]?\\d|2[0-3])[:.][0-5]\\d";
const SLOT = new RegExp(`^(${CLOCK})\\s*(?:-|–|—|to|إلى|حتى)\\s*(${CLOCK})$`, "iu");
const LEADING_SLOT = new RegExp(`^(${CLOCK})\\s*(?:-|–|—|to|إلى|حتى)\\s*(${CLOCK})\\s*(?:[:|–—-]\\s*)?(.+)$`, "iu");
/* A row still being filled in: one of the two times is not chosen yet. */
const HALF_SLOT = new RegExp(`^(${CLOCK})?-(${CLOCK})?$`);
const UNNAMED = "…";
const named = (label: string) => (label === UNNAMED ? "" : label);
const clock = (t: string) => t.replace(".", ":").padStart(5, "0");
function cellsOf(line: string): string[] {
  let text = line.trim();
  const framed = text.startsWith("|");
  if (framed) text = text.slice(1);
  // "Dinner |" is a row whose second cell is still empty.
  if (text.endsWith("|") && (framed || text.indexOf("|") < text.length - 1)) text = text.slice(0, -1);
  return text.split("|").map((c) => c.replace(/\*\*/g, "").trim());
}
const isRule = (line: string) => /^[\s|:–—-]+$/.test(line) && line.includes("-");
const usable = (text: string | undefined) => (text ?? "").split(/\r?\n/).filter((l) => l.trim() && !isRule(l));

function minutesOf(cell: string): number | null {
  const m = /^(?:~\s*)?(\d{1,4})\s*(?:min(?:ute)?s?\.?|mins?|m|دقيقة|دقائق|د)?$/iu.exec(westernDigits(cell));
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 1440 ? n : null;
}
const DURATION_HEAD = /^(?:minutes?|mins?|duration.*|length|time|الدقائق|المدة.*|الوقت)$/iu;

/* Rows of a programme, whichever of the usual shapes it was written in.
   Null when the text is prose. */
export function parseProgramme(text: string | undefined): ProgrammeRow[] | null {
  const lines = usable(text);
  if (!lines.length) return null;
  const rows: ProgrammeRow[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line.includes("|")) {
      const lead = LEADING_SLOT.exec(westernDigits(line.trim().replace(/^[-*•]\s+/, "")));
      if (!lead) return null;
      rows.push({ label: lead[3].trim(), minutes: null, start: clock(lead[1]), end: clock(lead[2]) });
      continue;
    }
    const cells = cellsOf(line);
    if (cells.length < 2 || cells.length > 5) return null;
    if (index === 0 && cells.some((c) => DURATION_HEAD.test(c)) && !cells.some((c) => minutesOf(c) || SLOT.test(westernDigits(c)))) continue;
    if (/^(?:total|المجموع|الإجمالي)\b/iu.test(cells[0])) continue;
    const half = HALF_SLOT.exec(cells[0]);
    if (half && !(half[1] && half[2])) {
      rows.push({ label: named(cells.slice(1).join(" – ")), minutes: null, start: half[1] ? clock(half[1]) : "", end: half[2] ? clock(half[2]) : "" });
      continue;
    }
    const slotAt = cells.findIndex((c) => SLOT.test(westernDigits(c)));
    const single = cells.map((c) => (new RegExp(`^${CLOCK}$`).test(westernDigits(c)) ? clock(westernDigits(c)) : null));
    if (slotAt !== -1) {
      const [, from, to] = SLOT.exec(westernDigits(cells[slotAt]))!;
      const label = cells.filter((c, i) => i !== slotAt && minutesOf(c) === null && c).join(" – ");
      rows.push({ label: named(label), minutes: null, start: clock(from), end: clock(to) });
    } else if (single.filter(Boolean).length === 2) {
      const [from, to] = single.filter((c): c is string => Boolean(c));
      rows.push({ label: cells.filter((c, i) => !single[i] && minutesOf(c) === null && c).join(" – "), minutes: null, start: from, end: to });
    } else {
      const at = cells.length === 2 && !cells[1] ? 1 : cells.findLastIndex((c) => minutesOf(c) !== null);
      if (at === -1) return null;
      const label = cells.filter((c, i) => i !== at && c && !single[i]).join(" – ");
      rows.push({ label: named(label), minutes: minutesOf(cells[at]), start: null, end: null });
    }
  }
  if (!rows.length) return null;
  // One table is either timed slots or durations, never a mixture.
  const slots = rows.filter((r) => r.start !== null).length;
  return slots === 0 || slots === rows.length ? rows : null;
}

export function serialiseProgramme(rows: readonly ProgrammeRow[]): string {
  const clean = (s: string) => s.replace(/[|\r\n]+/g, " ").trim() || UNNAMED;
  return rows.filter((r) => r.label.trim() || r.minutes || r.start || r.end).map((r) =>
    r.start !== null || r.end !== null ? `${r.start ?? ""}-${r.end ?? ""} | ${clean(r.label)}` : `${clean(r.label)} | ${r.minutes ?? ""}`).join("\n");
}

function amountOf(cell: string): string | null {
  const bare = westernDigits(cell).replace(/(?:[£$€₪]|\b[A-Z]{3}\b|\bJD\b|جنيه|شيكل|دينار|دولار|يورو|~|approx\.?|about)/giu, "").replace(/(?<=\d),(?=\d{3})/g, "").trim();
  return /^\d{1,10}(?:\.\d{1,3})?$/.test(bare) ? bare : null;
}
const AMOUNT_HEAD = /^(?:amount|cost|estimated? cost|price|allocation|budget|المبلغ|التكلفة|القيمة).*$/iu;

export function parseBudget(text: string | undefined): BudgetRow[] | null {
  const lines = usable(text);
  if (!lines.length || !lines.every((l) => l.includes("|"))) return null;
  const rows: BudgetRow[] = [];
  for (const [index, line] of lines.entries()) {
    const cells = cellsOf(line);
    if (cells.length < 2 || cells.length > 4) return null;
    const at = cells.findIndex((c, i) => i > 0 && (amountOf(c) !== null || c === ""));
    if (at === -1 && index === 0 && cells.some((c) => AMOUNT_HEAD.test(c))) continue;
    if (/^(?:total|sub-?total|المجموع|الإجمالي)\b/iu.test(cells[0]) || /^(?:المجموع|الإجمالي)/u.test(cells[0])) continue;
    if (at === -1) return null;
    const rest = cells.filter((_, i) => i > 0 && i !== at).join(" ").trim();
    // Only the word itself makes a cost confirmed; anything else is an estimate.
    const confirmed = /^(?:confirmed|quoted?|paid|مؤكد|مدفوع)$/iu.test(rest);
    rows.push({ label: named(cells[0]), amount: amountOf(cells[at]) ?? "", status: confirmed ? "confirmed" : "estimate" });
  }
  return rows.length ? rows : null;
}

export function serialiseBudget(rows: readonly BudgetRow[]): string {
  return rows.filter((r) => r.label.trim() || r.amount.trim()).map((r) => `${r.label.replace(/[|\r\n]+/g, " ").trim() || UNNAMED} | ${r.amount.trim()} | ${r.status}`).join("\n");
}

/* Drafts are put into the stored shape on arrival, so a Markdown table from
   the assistant and a table typed by hand are saved the same way. */
export function canonicalSection(key: PlanSectionKey, text: string): string {
  if (key === "programme" || key === "event_day") {
    const rows = parseProgramme(text);
    return rows && rows.every((r) => r.label && (r.minutes || r.start)) ? serialiseProgramme(rows) : text;
  }
  if (key === "budget_breakdown") {
    const rows = parseBudget(text);
    return rows && rows.every((r) => r.label && r.amount) ? serialiseBudget(rows) : text;
  }
  return text;
}

export type PlanTable = {
  headings: string[];
  rows: string[][];
  totals?: string[][];
  /* Columns of numbers and times, aligned to the end of the cell. */
  numeric: number[];
  /* Relative widths, for print and Word. */
  widths: number[];
  notes: string[];
  /* True when a note asks for attention rather than explaining. */
  attention: boolean;
};

export function sectionTable(key: PlanSectionKey, text: string | undefined, event: Pick<PlanningEvent, "startTime" | "endTime" | "currency" | "budgetAmount">, arabic = false): PlanTable | null {
  const t = (en: string, ar: string) => (arabic ? ar : en);
  if (key === "programme" || key === "event_day") {
    const rows = parseProgramme(text);
    if (!rows) return null;
    const a = analyseSchedule(serialiseProgramme(rows), event.startTime, event.endTime);
    const notes: string[] = [];
    const timed = a.kind === "structured" ? a.rows : rows;
    const showTimes = timed.some((r) => r.start);
    const total = timed.reduce((sum, r) => sum + (r.minutes ?? 0), 0);
    if (a.kind !== "structured") notes.push(t("Some rows still need a duration, so the total is not complete.", "بعض البنود بلا مدة، لذا فالإجمالي غير مكتمل."));
    if (a.overlapMinutes > 0) notes.push(t(`Activities overlap by ${a.overlapMinutes} minutes.`, `تتداخل الأنشطة بمقدار ${a.overlapMinutes} دقيقة.`));
    if (a.outsideMinutes > 0) notes.push(t(`The programme runs ${a.outsideMinutes} minutes outside the event times.`, `يتجاوز البرنامج وقت الفعالية بمقدار ${a.outsideMinutes} دقيقة.`));
    if (a.difference !== null && a.difference > 0) notes.push(t(`${a.difference} minutes are not scheduled yet.`, `${a.difference} دقيقة غير مجدولة بعد.`));
    const cells = (start: string | null, end: string | null, label: string, minutes: string) => (showTimes ? [start ?? "", end ?? "", label, minutes] : [label, minutes]);
    return {
      headings: showTimes ? [t("Start", "البداية"), t("End", "النهاية"), t("Activity", "النشاط"), t("Minutes", "الدقائق")] : [t("Activity", "النشاط"), t("Minutes", "الدقائق")],
      rows: timed.map((r) => cells(r.start, r.end, named(r.label) || t("Not named", "بلا اسم"), r.minutes ? String(r.minutes) : t("Not set", "غير محددة"))),
      totals: [cells("", "", t("Total scheduled minutes", "إجمالي الدقائق المجدولة"), String(total))],
      numeric: showTimes ? [3] : [1], widths: showTimes ? [14, 14, 54, 18] : [78, 22], notes, attention: notes.length > 0,
    };
  }
  if (key === "budget_breakdown") {
    const rows = parseBudget(text);
    if (!rows) return null;
    const known = rows.filter((r) => r.amount);
    const money = (n: number) => formatMoney(n, event.currency) ?? "";
    const a = analyseBudget(serialiseBudget(known), event.currency, event.budgetAmount);
    const total = a?.total ?? known.reduce((sum, r) => sum + Math.round(Number(r.amount) * 1000), 0) / 1000;
    const remaining = event.budgetAmount === null ? null : a ? a.remaining : Math.round((event.budgetAmount - total) * 1000) / 1000;
    // Amounts in an unknown currency are listed but never added up.
    const totals = !event.currency ? [] : [[t("Total of listed costs", "إجمالي البنود المدرجة"), money(total), ""]];
    const notes: string[] = [];
    if (totals.length && remaining !== null && remaining >= 0) totals.push([t("Remaining budget", "الميزانية المتبقية"), money(remaining), ""]);
    if (totals.length && remaining !== null && remaining < 0) {
      totals.push([t("Over budget by", "تجاوز الميزانية بمقدار"), money(-remaining), ""]);
      notes.push(t(`The listed costs exceed the saved budget by ${money(-remaining)}.`, `تتجاوز التكاليف المدرجة الميزانية المحفوظة بمقدار ${money(-remaining)}.`));
    }
    if (known.length < rows.length) notes.push(t("Costs without an amount are not included in the total.", "البنود بلا مبلغ غير مشمولة في الإجمالي."));
    const attention = notes.length > 0;
    if (rows.some((r) => r.status === "estimate")) notes.push(t("The total includes estimates, not confirmed quotes.", "يشمل الإجمالي تقديرات وليست عروض أسعار مؤكدة."));
    if (!event.currency) notes.push(t("Confirm the budget currency.", "تأكيد عملة الميزانية."));
    return {
      headings: [t("Cost item", "بند التكلفة"), t("Amount", "المبلغ"), t("Status", "الحالة")],
      rows: rows.map((r) => [r.label || t("Not named", "بلا اسم"), r.amount ? money(Number(r.amount)) : t("Not known", "غير معروف"), r.status === "confirmed" ? t("Confirmed", "مؤكد") : t("Estimate", "تقديري")]),
      totals, numeric: [1], widths: [57, 23, 20], notes, attention,
    };
  }
  const lines = usable(text);
  if (!lines.length || !lines.every((l) => l.includes("|"))) return null;
  const cells = lines.map(cellsOf);
  const width = cells[0].length;
  if (width < 2 || width > 5 || !cells.every((r) => r.length === width)) return null;
  const headed = /\n[\s|:–—-]*-[\s|:–—-]*\n/.test(`${text}\n`) && cells.length > 1;
  const headings = headed ? cells[0] : key === "team" && width === 2 ? [t("Role", "الدور"), t("Responsibility", "المسؤولية")] : Array.from({ length: width }, () => "");
  return { headings, rows: headed ? cells.slice(1) : cells, numeric: [], widths: width === 2 ? [34, 66] : Array.from({ length: width }, () => 100 / width), notes: [], attention: false };
}

/* A section as plain text for Copy and .txt, without the storage format. */
export function sectionText(key: PlanSectionKey, text: string | undefined, event: PlanningEvent, arabic = false): string {
  const table = sectionTable(key, text, event, arabic);
  if (!table) return (text ?? "").trim();
  const line = (cells: string[]) => {
    if (table.headings.length === 4 && table.numeric[0] === 3) return `${cells[0] ? `${cells[0]}–${cells[1]}  ` : ""}${cells[2]}: ${cells[3]}`;
    const [first, ...rest] = cells.filter(Boolean);
    return rest.length ? `${first}: ${rest.join(" · ")}` : first ?? "";
  };
  return [...table.rows.map((r) => `- ${line(r)}`), ...(table.totals ?? []).map(line), ...table.notes].join("\n");
}
