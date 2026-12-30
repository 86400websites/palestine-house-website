/* The event plan as sections, in one language (F13). The Word file and the
   printed page both draw exactly this, so they cannot disagree. Built from
   saved data only; anything still waiting for approval is named as such. */

import { formatEventType, formatMoney, isRtlText } from "./format";
import { budgetPerAttendee } from "./calculations";
import { COLLECTION_LABELS, isSampleResource } from "./catalogue";
import { displayFact, FACT_LABELS_AR, openItems } from "./open-items";
import { sectionTable, type PlanTable } from "./plan-tables";
import type { ReviewItems } from "./review";
import { FACT_LABELS, PLAN_SECTION_LABELS, type PlanSectionKey } from "./stages";
import type { EventStatus, PlanningEvent, PlanningTask } from "./types";

const copy = {
  en: {
    brand: "Palestine House", document: "Event plan", issued: "Prepared", page: "Page",
    category: "Event type", attendance: "Expected attendance", date: "Date", time: "Time",
    location: "Venue and location", budget: "Budget limit", provisional: "Working title",
    overview: "Executive overview", purpose: "Purpose and expected impact", audience: "Target audience",
    languages: "Languages", accessibility: "Accessibility", programme: "Programme and activities",
    schedule: "Event schedule", budgetSection: "Budget breakdown", team: "Team and responsibilities",
    resources: "Accepted Program Library resources", tasks: "Outstanding tasks", done: "Completed tasks", ideas: "Ideas under consideration (not decided)",
    guest: "Guest experience and access", pending: "Not included in this plan: changes waiting for your approval.", sample: "sample entry, not a bookable resource",
    rights: "Confirm availability, expertise and rights for each resource before announcing it.", noResources: "Accepted resources could not be loaded.", to: "to",
    logistics: "Logistics", promotion: "Promotion and audience communication", evaluation: "Success measurement",
    notes: "Resources and recommendations", decisions: "Confirmed decisions",
    actions: "Open decisions and next actions",
    due: "Due",
    perAttendee: "Total budget per attendee",
    statuses: { draft: "Draft", planning: "In planning", ready: "Ready", completed: "Completed", archived: "Archived" },
  },
  ar: {
    brand: "بيت فلسطين", document: "خطة الفعالية", issued: "تاريخ الإعداد", page: "صفحة",
    category: "نوع الفعالية", attendance: "الحضور المتوقع", date: "التاريخ", time: "الوقت",
    location: "المكان والموقع", budget: "سقف الميزانية", provisional: "عنوان مبدئي",
    overview: "الملخص التنفيذي", purpose: "الهدف والأثر المتوقع", audience: "الجمهور المستهدف",
    languages: "اللغات", accessibility: "إتاحة المشاركة", programme: "البرنامج والأنشطة",
    schedule: "الجدول الزمني", budgetSection: "تفاصيل الميزانية", team: "الفريق والمسؤوليات",
    resources: "موارد مكتبة البرامج المختارة", tasks: "المهام المتبقية", done: "المهام المنجزة", ideas: "أفكار قيد الدراسة (لم تُحسم)",
    guest: "تجربة الضيوف وإتاحة المشاركة", pending: "لا تشمل هذه الخطة تغييرات بانتظار موافقتكم.", sample: "مثال تجريبي وليس مورداً للحجز",
    rights: "أكّدوا التوفر والخبرة والحقوق لكل مورد قبل الإعلان عنه.", noResources: "تعذر تحميل الموارد المختارة.", to: "إلى",
    logistics: "الترتيبات العملية", promotion: "الترويج والتواصل مع الجمهور", evaluation: "قياس الأثر",
    notes: "الموارد والتوصيات", decisions: "القرارات المؤكدة",
    actions: "القرارات المفتوحة والخطوات التالية",
    due: "الموعد النهائي",
    perAttendee: "إجمالي الميزانية لكل شخص",
    statuses: { draft: "مسودة", planning: "قيد التخطيط", ready: "جاهزة", completed: "مكتملة", archived: "مؤرشفة" },
  },
} satisfies Record<string, Record<string, string | Record<EventStatus, string>>>;

export type WordLanguage = keyof typeof copy;
export type PlanLine = { text: string; mark?: "bullet" | "todo" | "done"; strong?: boolean };
export type PlanSection = { label: string; lines: PlanLine[]; table?: PlanTable };

/* A section's prose without its Markdown. */
function prose(text: string): PlanLine[] {
  return text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*(?:-{3,}|\*{3,})\s*$/.test(l)).map((line) => {
    const plain = line.replace(/\*{2,}|`/g, "").trim();
    const heading = /^#{1,6}\s+(.*)$/.exec(plain);
    if (heading) return { text: heading[1], strong: true };
    const bullet = /^[-*•–]\s+(.*)$/.exec(plain);
    return bullet ? { text: bullet[1], mark: "bullet" as const } : { text: plain };
  });
}

export function planWordLanguage(event: PlanningEvent): WordLanguage {
  const prose = [event.title, event.description, event.purpose, event.audience, ...Object.values(event.plan)].join(" ");
  return isRtlText(prose) || isRtlText(event.title) ? "ar" : "en";
}

/* What the review is still waiting for, by name, for the notice at the top. */
function pendingLines(pending: ReviewItems | undefined, event: PlanningEvent, language: WordLanguage): string[] {
  if (!pending?.count) return [];
  const t = copy[language];
  const ar = language === "ar";
  return [
    ...pending.details.map((d) => `${ar ? FACT_LABELS_AR[d.proposal.field] : FACT_LABELS[d.proposal.field]}: ${displayFact(d.proposal.field, d.from, event.currency, ar) ?? "—"} ${t.to} ${displayFact(d.proposal.field, d.to, event.currency, ar)}`),
    ...pending.sections.map((x) => (ar ? { programme: t.programme, event_day: t.schedule, budget_breakdown: t.budgetSection, team: t.team, logistics: t.logistics, promotion: t.promotion, evaluation: t.evaluation, notes: t.notes }[x.key] : PLAN_SECTION_LABELS[x.key])),
    ...pending.tasks.map((x) => x.title),
  ];
}

export function buildWordContent(event: PlanningEvent, tasks: readonly PlanningTask[], generatedAt: Date, language: WordLanguage, pending?: ReviewItems) {
  const t = copy[language];
  const ar = language === "ar";
  const dates = new Intl.DateTimeFormat(ar ? "ar-u-nu-latn" : "en-GB", { dateStyle: "long", timeZone: "UTC" });
  const date = (saved: string | null) => {
    const value = saved ? new Date(saved + "T12:00:00Z") : null;
    return value && Number.isFinite(value.valueOf()) ? dates.format(value) : "";
  };
  const perAttendee = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);
  // The essentials are always listed, so a gap reads as a gap.
  const tbc = ar ? "يُؤكد لاحقاً" : "To be confirmed";
  const summary = [
    [t.category, formatEventType(event.category, ar)],
    [t.attendance, event.expectedAttendance === null ? tbc : String(event.expectedAttendance)],
    [t.date, date(event.eventDate) || tbc],
    [t.time, [event.startTime, event.endTime].filter(Boolean).map((time) => time?.slice(0, 5)).join("–") + (event.startTime && event.timezone ? ` (${event.timezone})` : "") || tbc],
    [t.location, [...new Set([event.venue, event.location].filter(Boolean))].join(ar ? "، " : ", ") || tbc],
    [t.budget, formatMoney(event.budgetAmount, event.currency) || tbc],
    [t.perAttendee, perAttendee !== null && event.currency ? formatMoney(Math.round(perAttendee * 100) / 100, event.currency) : ""],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));

  const sections: PlanSection[] = [];
  const add = (label: string, ...lines: (string | PlanLine | null | undefined | false)[]) => {
    const present = lines.flatMap((line) => (!line ? [] : typeof line === "string" ? prose(line) : line.text.trim() ? [line] : []));
    if (present.length) sections.push({ label, lines: present });
  };
  const section = (label: string, key: PlanSectionKey) => {
    const text = event.plan[key];
    if (!text?.trim()) return;
    const table = sectionTable(key, text, event, ar);
    if (table) sections.push({ label, table, lines: table.notes.map((n) => ({ text: n, strong: table.attention })) });
    else add(label, text);
  };
  const bullets = (texts: string[]) => texts.map((text) => ({ text, mark: "bullet" as const }));

  add(t.overview, event.description);
  add(t.purpose, event.purpose);
  add(t.audience, event.audience);
  add(t.guest, event.languages && `${t.languages}: ${event.languages}`, event.accessibility && `${t.accessibility}: ${event.accessibility}`);
  section(t.programme, "programme");
  section(t.schedule, "event_day");
  section(t.budgetSection, "budget_breakdown");
  section(t.logistics, "logistics");
  section(t.team, "team");
  if (event.acceptedResources?.length) {
    add(t.resources, ...event.acceptedResources.map((r): PlanLine => {
      const kind = COLLECTION_LABELS[r.collection]?.[language] ?? r.collection;
      const detail = [kind, r.category && r.category.toLowerCase() !== kind.toLowerCase() ? r.category : "", isSampleResource(r) ? t.sample : ""].filter(Boolean).join(ar ? "، " : ", ");
      return { text: `${r.title} (${detail})`, mark: "bullet" };
    }), t.rights);
  }
  if (event.acceptedResources === undefined) add(t.resources, t.noResources);
  section(t.promotion, "promotion");
  section(t.evaluation, "evaluation");
  section(t.notes, "notes");
  add(t.decisions, ...bullets(event.decisions.filter((d) => d.status === "confirmed").map((d) => d.text)));
  add(t.tasks, ...tasks.filter((x) => x.status === "todo").map((x) => ({ text: x.title + (x.dueDate ? ` (${t.due}: ${date(x.dueDate)})` : ""), mark: "todo" as const })));
  add(t.done, ...tasks.filter((x) => x.status === "done").map((x) => ({ text: x.title, mark: "done" as const })));
  // Changes waiting for approval have their own notice, above.
  add(t.actions, ...bullets(openItems(event, tasks, { arabic: ar }).filter((i) => i.kind !== "pending").map((i) => i.text)));

  const waiting = pendingLines(pending, event, language);
  return {
    t, language, summary, sections, date: dates.format(generatedAt),
    notice: waiting.length ? { title: t.pending, lines: waiting } : null,
    status: t.statuses[event.status], provisional: event.titleIsProvisional ? t.provisional : "",
  };
}
