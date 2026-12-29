/* Calculations use only saved or explicitly reviewed plan data. A free-text
   plan is never interpreted as a complete table. */
export type ScheduleRow = { label: string; minutes: number; start: string | null; end: string | null };
export type ScheduleAnalysis = { kind: "empty" | "unstructured" | "invalid" | "structured"; rows: ScheduleRow[]; total: number; window: number | null; difference: number | null; overlapMinutes: number; outsideMinutes: number };

function clock(value: string | null): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function display(minutes: number): string {
  const n = minutes % 1440;
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}

export function analyseSchedule(value: string | undefined, startTime: string | null, endTime: string | null): ScheduleAnalysis {
  const empty: ScheduleAnalysis = { kind: "empty", rows: [], total: 0, window: null, difference: null, overlapMinutes: 0, outsideMinutes: 0 };
  if (!value?.trim()) return empty;
  if (!value.includes("|")) return { ...empty, kind: "unstructured" };
  const start = clock(startTime); const end = clock(endTime);
  const window = start !== null && end !== null && start !== end ? (end - start + 1440) % 1440 : null;
  const lines = value.split(/\r?\n/).filter((s) => s.trim());
  // Explicit slots: HH:MM-HH:MM | activity. Do not infer a date.
  const slots = lines.map((line) => {
    const match = /^\s*((?:[01]\d|2[0-3]):[0-5]\d)\s*[-–]\s*((?:[01]\d|2[0-3]):[0-5]\d)\s*\|\s*([^|]+?)\s*$/.exec(line);
    if (!match) return null;
    const from = clock(match[1])!; const to = clock(match[2])!;
    return from === to ? null : { label: match[3], from, to, minutes: (to - from + 1440) % 1440 };
  });
  if (slots.every((slot) => slot !== null)) {
    const valid = slots as NonNullable<(typeof slots)[number]>[];
    const anchor = start ?? valid[0].from;
    const overnight = start !== null && end !== null && end < start;
    const intervals = valid.map((slot) => {
      let from = slot.from - anchor;
      if (from < 0 && overnight) from += 1440;
      return { from, to: from + slot.minutes };
    }).sort((a, b) => a.from - b.from);
    let overlapMinutes = 0; let previousEnd = -Infinity;
    for (const interval of intervals) {
      if (interval.from < previousEnd) overlapMinutes += Math.max(0, Math.min(interval.to, previousEnd) - interval.from);
      previousEnd = Math.max(previousEnd, interval.to);
    }
    let difference: number | null = null; let outsideMinutes = 0;
    if (window !== null) {
      let covered = 0; let coveredEnd = 0;
      for (const interval of intervals) {
        const from = Math.max(0, interval.from); const to = Math.min(window, interval.to);
        outsideMinutes += Math.max(0, Math.min(interval.to, 0) - interval.from) + Math.max(0, interval.to - Math.max(interval.from, window));
        if (to > from) { covered += Math.max(0, to - Math.max(from, coveredEnd)); coveredEnd = Math.max(coveredEnd, to); }
      }
      difference = window - covered;
    }
    return { kind: "structured", rows: valid.map((s) => ({ label: s.label, minutes: s.minutes, start: display(s.from), end: display(s.to) })), total: valid.reduce((sum, s) => sum + s.minutes, 0), window, difference, overlapMinutes, outsideMinutes };
  }
  const parsed: { label: string; minutes: number }[] = [];
  for (const line of lines) {
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((s) => s.trim());
    if (cells.length !== 2 || !cells[0] || !/^\d{1,4}$/.test(cells[1]) || Number(cells[1]) < 1 || Number(cells[1]) > 1440) return { ...empty, kind: "invalid", window };
    parsed.push({ label: cells[0], minutes: Number(cells[1]) });
  }
  let cursor = start;
  const rows = parsed.map(({ label, minutes }) => {
    const from = cursor; if (cursor !== null) cursor += minutes;
    return { label, minutes, start: from === null ? null : display(from), end: cursor === null ? null : display(cursor) };
  });
  const total = parsed.reduce((sum, row) => sum + row.minutes, 0);
  return { kind: "structured", rows, total, window, difference: window === null ? null : window - total, overlapMinutes: 0, outsideMinutes: window === null ? 0 : Math.max(0, total - window) };
}

export function budgetPerAttendee(budget: number | null, attendance: number | null): number | null {
  return budget !== null && Number.isFinite(budget) && budget >= 0 && attendance !== null && Number.isInteger(attendance) && attendance > 0 ? budget / attendance : null;
}

export function scheduleWarning(analysis: ScheduleAnalysis, arabic = false): string | null {
  if (analysis.kind === "invalid") return arabic ? "تعذر التحقق من مدد الجدول. راجع كل بند." : "Schedule durations could not be validated. Review each row.";
  const issues: string[] = [];
  if (analysis.overlapMinutes > 0) issues.push(arabic ? `تتداخل الأنشطة بمقدار ${analysis.overlapMinutes} دقيقة.` : `Schedule slots overlap by ${analysis.overlapMinutes} minutes.`);
  if (analysis.outsideMinutes > 0) issues.push(arabic ? `تتجاوز الأنشطة وقت الفعالية بمقدار ${analysis.outsideMinutes} دقيقة.` : `Scheduled activities extend outside the event window by ${analysis.outsideMinutes} minutes.`);
  if (issues.length) {
    if (analysis.difference !== null && analysis.difference > 0) issues.push(arabic ? `الدقائق غير المجدولة بعد: ${analysis.difference}` : `${analysis.difference} minutes remain unscheduled.`);
    return issues.join(" ");
  }
  if (analysis.kind !== "structured" || analysis.difference === null || analysis.difference === 0) return null;
  if (analysis.difference > 0) return arabic ? `الدقائق غير المجدولة بعد: ${analysis.difference}` : `${analysis.difference} minutes remain unscheduled. Add a labelled break or adjust the plan if intended.`;
  return arabic ? `تتجاوز الأنشطة وقت الفعالية بمقدار ${-analysis.difference} دقيقة.` : `Scheduled activities exceed the event window by ${-analysis.difference} minutes.`;
}

export type BudgetAnalysis = { rows: { label: string; amount: number; status: "estimate" | "confirmed" }[]; total: number; remaining: number | null; estimated: boolean };
export function analyseBudget(value: string | undefined, currency: string | null, limit: number | null): BudgetAnalysis | null {
  if (!value?.trim() || !currency || !/^[A-Z]{3}$/.test(currency)) return null;
  const digits = new Intl.NumberFormat("en-GB", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const scale = 10 ** digits;
  const rows: BudgetAnalysis["rows"] = [];
  let totalMinor = 0;
  for (const line of value.split(/\r?\n/).filter((s) => s.trim())) {
    const [label, amount, status, ...extra] = line.trim().replace(/^\||\|$/g, "").split("|").map((s) => s.trim());
    const match = /^(\d{1,10})(?:\.(\d{1,3}))?$/.exec(amount ?? "");
    if (!label || !match || extra.length || (status && status !== "estimate" && status !== "confirmed") || (match[2]?.length ?? 0) > digits) return null;
    const minor = Number(match[1]) * scale + Number((match[2] ?? "").padEnd(digits, "0"));
    totalMinor += minor;
    rows.push({ label, amount: minor / scale, status: status === "confirmed" ? "confirmed" : "estimate" });
  }
  if (!rows.length || !Number.isSafeInteger(totalMinor)) return null;
  return { rows, total: totalMinor / scale, remaining: limit === null ? null : (Math.round(limit * scale) - totalMinor) / scale, estimated: rows.some((r) => r.status === "estimate") };
}
