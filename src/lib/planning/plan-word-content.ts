import { isRtlText } from "./format";
import { analyseBudget, analyseSchedule, budgetPerAttendee } from "./calculations";
import type { EventStatus, PlanningEvent, PlanningTask } from "./types";

const copy = {
  en: {
    brand: "Palestine House", document: "Event plan", issued: "Prepared", page: "Page",
    category: "Event type", attendance: "Expected attendance", date: "Date", time: "Time",
    location: "Venue and location", budget: "Budget limit", provisional: "Working title",
    overview: "Executive overview", purpose: "Purpose and expected impact", audience: "Target audience",
    languages: "Languages", accessibility: "Accessibility", programme: "Programme and activities",
    schedule: "Event schedule", budgetSection: "Budget breakdown", team: "Team and responsibilities", role: "Role", responsibility: "Responsibility",
    logistics: "Logistics", promotion: "Promotion and audience communication", evaluation: "Success measurement",
    notes: "Resources and recommendations", decisions: "Confirmed decisions",
    actions: "Open decisions and next actions", activity: "Activity", duration: "Minutes",
    lineItem: "Cost item", amount: "Amount", status: "Status", estimate: "Estimate",
    confirmed: "Confirmed", lineTotal: "Total of listed costs", scheduled: "Total scheduled minutes",
    estimateNote: "The listed total includes estimates.", overBudget: "The listed costs exceed the saved budget by",
    timeMismatch: "Scheduled activities exceed the event time window. Review the timings before sharing.",
    timeGap: "Minutes not yet scheduled:", timeOverlap: "Schedule slots overlap by minutes:", invalidSchedule: "Schedule durations could not be validated. Review each row.", start: "Start", end: "End", perAttendee: "Total budget per attendee", remaining: "Remaining budget after listed costs (unknown costs excluded):",
    due: "Due",
    missingDate: "Confirm the event date.", missingVenue: "Confirm the venue or location.",
    missingCurrency: "Confirm the budget currency.", missingBudget: "Confirm the budget limit.",
    empty: "Add the event purpose or audience once agreed.",
    statuses: { draft: "Draft", planning: "In planning", ready: "Ready", completed: "Completed", archived: "Archived" },
  },
  ar: {
    brand: "بيت فلسطين", document: "خطة الفعالية", issued: "تاريخ الإعداد", page: "صفحة",
    category: "نوع الفعالية", attendance: "الحضور المتوقع", date: "التاريخ", time: "الوقت",
    location: "المكان والموقع", budget: "سقف الميزانية", provisional: "عنوان مبدئي",
    overview: "الملخص التنفيذي", purpose: "الهدف والأثر المتوقع", audience: "الجمهور المستهدف",
    languages: "اللغات", accessibility: "إتاحة المشاركة", programme: "البرنامج والأنشطة",
    schedule: "الجدول الزمني", budgetSection: "تفاصيل الميزانية", team: "الفريق والمسؤوليات", role: "الدور", responsibility: "المسؤولية",
    logistics: "الترتيبات العملية", promotion: "الترويج والتواصل مع الجمهور", evaluation: "قياس الأثر",
    notes: "الموارد والتوصيات", decisions: "القرارات المؤكدة",
    actions: "القرارات المفتوحة والخطوات التالية", activity: "النشاط", duration: "الدقائق",
    lineItem: "بند التكلفة", amount: "المبلغ", status: "الحالة", estimate: "تقديري",
    confirmed: "مؤكد", lineTotal: "إجمالي البنود المدرجة", scheduled: "إجمالي الدقائق المجدولة",
    estimateNote: "يشمل الإجمالي المدرج تكاليف تقديرية.", overBudget: "تتجاوز التكاليف المدرجة سقف الميزانية بمقدار",
    timeMismatch: "تتجاوز مدة الأنشطة الوقت المخصص للفعالية. راجع التوقيت قبل مشاركة الخطة.",
    timeGap: "الدقائق غير المجدولة بعد:", timeOverlap: "دقائق تداخل الأنشطة:", invalidSchedule: "تعذر التحقق من مدد الجدول. راجع كل بند.", start: "البداية", end: "النهاية", perAttendee: "إجمالي الميزانية لكل شخص", remaining: "الميزانية المتبقية بعد التكاليف المدرجة (لا تشمل التكاليف المجهولة):",
    due: "الموعد النهائي",
    missingDate: "تأكيد تاريخ الفعالية.", missingVenue: "تأكيد مكان الفعالية أو موقعها.",
    missingCurrency: "تأكيد عملة الميزانية.", missingBudget: "تأكيد سقف الميزانية.",
    empty: "إضافة هدف الفعالية أو الجمهور المستهدف عند الاتفاق عليه.",
    statuses: { draft: "مسودة", planning: "قيد التخطيط", ready: "جاهزة", completed: "مكتملة", archived: "مؤرشفة" },
  },
} satisfies Record<string, Record<string, string | Record<EventStatus, string>>>;

export type WordLanguage = keyof typeof copy;
type Words = (typeof copy)[WordLanguage];
type Table = { headings: string[]; rows: string[][]; widths: number[]; totals?: string[]; numericColumn?: number };
type Section = { label: string; lines?: string[]; table?: Table; checklist?: boolean };

export function planWordLanguage(event: PlanningEvent): WordLanguage {
  const prose = [event.title, event.description, event.purpose, event.audience, ...Object.values(event.plan)].join(" ");
  return isRtlText(prose) || isRtlText(event.title) ? "ar" : "en";
}

function rowParts(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
}

function rowsOf<T>(value: string | undefined, parse: (parts: string[]) => T | null): T[] | null {
  if (!value) return null;
  const rows = value.split(/\r?\n/).filter((line) => line.trim()).map((line) => parse(rowParts(line)));
  return rows.length > 0 && rows.every((row) => row !== null) ? rows as T[] : null;
}

function scheduleTable(value: string | undefined, t: Words, event: PlanningEvent): Pick<Section, "table" | "lines"> {
  const analysis = analyseSchedule(value, event.startTime, event.endTime);
  if (analysis.kind !== "structured") return { lines: [...(value ? [value] : []), ...(analysis.kind === "invalid" ? [t.invalidSchedule] : [])] };
  const timed = analysis.rows[0]?.start !== null;
  return {
    table: {
      headings: timed ? [t.activity, t.duration, t.start, t.end] : [t.activity, t.duration], widths: timed ? [40, 20, 20, 20] : [78, 22], numericColumn: 1,
      rows: analysis.rows.map(({ label, minutes, start, end }) => timed ? [label, String(minutes), start ?? "", end ?? ""] : [label, String(minutes)]),
      totals: timed ? [t.scheduled, String(analysis.total), "", ""] : [t.scheduled, String(analysis.total)],
    },
    lines: [ ...(analysis.overlapMinutes > 0 ? [`${t.timeOverlap} ${analysis.overlapMinutes}`] : []), ...(analysis.outsideMinutes > 0 ? [t.timeMismatch] : []), ...(analysis.difference !== null && analysis.difference > 0 ? [`${t.timeGap} ${analysis.difference}`] : []) ],
  };
}

function budgetTable(value: string | undefined, event: PlanningEvent, t: Words): Pick<Section, "table" | "lines"> {
  if (!event.currency || !/^[A-Z]{3}$/.test(event.currency)) return { lines: value ? [value] : [] };
  const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: event.currency, currencyDisplay: "code" });
  const result = analyseBudget(value, event.currency, event.budgetAmount);
  if (!result) return { lines: value ? [value] : [] };
  const lines: string[] = [];
  if (result.estimated) lines.push(t.estimateNote);
  if (result.remaining !== null && result.remaining < 0) lines.push(t.overBudget + " " + money.format(-result.remaining) + ".");
  else if (result.remaining !== null) lines.push(t.remaining + " " + money.format(result.remaining));
  return {
    table: {
      headings: [t.lineItem, t.amount, t.status], widths: [57, 23, 20], numericColumn: 1,
      rows: result.rows.map(({ label, amount, status }) => [label, money.format(amount), status === "estimate" ? t.estimate : t.confirmed]),
      totals: [t.lineTotal, money.format(result.total), ""],
    },
    lines,
  };
}

export function buildWordContent(event: PlanningEvent, tasks: readonly PlanningTask[], generatedAt: Date, language: WordLanguage) {
  const t = copy[language];
  const dates = new Intl.DateTimeFormat(language === "ar" ? "ar-u-nu-latn" : "en-GB", {
    dateStyle: "long", timeZone: "UTC",
  });
  const date = (saved: string | null) => {
    const value = saved ? new Date(saved + "T12:00:00Z") : null;
    return value && Number.isFinite(value.valueOf()) ? dates.format(value) : "";
  };
  const summary = [
    [t.category, event.category],
    [t.attendance, event.expectedAttendance === null ? "" : String(event.expectedAttendance)],
    [t.date, date(event.eventDate)],
    [t.time, [event.startTime, event.endTime].filter(Boolean).map((time) => time?.slice(0, 5)).join(" – ")],
    [t.location, [...new Set([event.venue, event.location].filter(Boolean))].join(language === "ar" ? "، " : ", ")],
    [t.budget, event.budgetAmount === null ? "" : [event.currency, event.budgetAmount.toLocaleString("en-GB")].filter(Boolean).join(" ")],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));
  const perAttendee = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);
  if (perAttendee !== null && event.currency && /^[A-Z]{3}$/.test(event.currency)) {
    summary.push([t.perAttendee, new Intl.NumberFormat("en-GB", { style: "currency", currency: event.currency }).format(perAttendee)]);
  }

  const sections: Section[] = [];
  const add = (label: string, ...lines: (string | null | undefined)[]) => {
    const present = lines.flatMap((line) => line?.trim() ? [line.trim()] : []);
    if (present.length) sections.push({ label, lines: present });
  };
  add(t.overview, event.description);
  add(t.purpose, event.purpose);
  add(t.audience, event.audience, event.languages && t.languages + " — " + event.languages,
    event.accessibility && t.accessibility + " — " + event.accessibility);
  const programmeSchedule = !event.plan.event_day?.trim() && analyseSchedule(event.plan.programme, event.startTime, event.endTime).kind === "structured";
  if (programmeSchedule) sections.push({ label: t.programme, ...scheduleTable(event.plan.programme, t, event) });
  else add(t.programme, event.plan.programme);
  if (event.plan.event_day?.trim()) sections.push({ label: t.schedule, ...scheduleTable(event.plan.event_day, t, event) });
  if (event.plan.budget_breakdown?.trim()) sections.push({ label: t.budgetSection, ...budgetTable(event.plan.budget_breakdown, event, t) });
  const team = rowsOf(event.plan.team, ([role, responsibility, ...extra]) =>
    role && responsibility && !extra.length ? [role, responsibility] : null);
  if (team) sections.push({ label: t.team, table: { headings: [t.role, t.responsibility], rows: team, widths: [34, 66] } });
  else add(t.team, event.plan.team);
  add(t.logistics, event.plan.logistics);
  add(t.notes, event.plan.notes);
  if (event.acceptedResources?.length) add(language === "ar" ? "موارد مكتبة البرامج المختارة" : "Accepted Program Library resources", ...event.acceptedResources.map((r) => `${r.title} — ${r.category || r.collection}`), language === "ar" ? "يجب إعادة تأكيد الموافقة والتوفر والخبرة والحقوق." : "Recheck current approval, availability, expertise and rights.");
  if (event.acceptedResources === undefined) add(language === "ar" ? "موارد المكتبة" : "Program Library resources", language === "ar" ? "تعذر تحميل الموارد المختارة." : "Accepted resources could not be loaded.");
  add(t.promotion, event.plan.promotion);
  add(t.evaluation, event.plan.evaluation);
  const decisions = event.decisions.filter((d) => d.status === "confirmed").map((d) => d.text);
  add(t.decisions, ...decisions);

  const open = event.openQuestions.map((q) => q.text);
  const next = tasks.filter((task) => task.status === "todo").map((task) =>
    task.title + (task.dueDate ? " — " + t.due + " " + date(task.dueDate) : ""));
  // An explicit open list takes precedence over generic reminders. Unknown cost currency
  // is the exception because the budget could otherwise be read as a verified amount.
  if (!open.length && event.status !== "completed" && event.status !== "archived") {
    if (!event.eventDate) open.push(t.missingDate);
    if (!event.venue && !event.location) open.push(t.missingVenue);
    if (event.plan.budget_breakdown && event.budgetAmount === null) open.push(t.missingBudget);
    if (!sections.length) open.push(t.empty);
  }
  if (event.budgetAmount !== null && !event.currency) open.push(t.missingCurrency);
  const outstanding = [...new Set([...open, ...next])];
  if (outstanding.length) sections.push({ label: t.actions, lines: outstanding, checklist: true });
  return {
    t, summary, sections, date: dates.format(generatedAt),
    status: t.statuses[event.status], provisional: event.titleIsProvisional ? t.provisional : "",
  };
}
