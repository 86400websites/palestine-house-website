/* The one list of what is still open (F6, F8, F13).

   The plan page, Word, PDF, plain text, the next recommended step, the ideas
   shortcuts and the suggested tasks all read this list, so they can never
   disagree about what is missing. It is derived from saved data only. */

import { outdatedAttendance } from "./feasibility";
import { analyseBudget, analyseSchedule } from "./calculations";
import { formatEventDate, formatEventType, formatMoney } from "./format";
import { factIsSet } from "./progress";
import { sameAsk } from "./similar";
import { FACT_LABELS, PLAN_SECTION_LABELS, type FactKey, type StageKey } from "./stages";
import type { PlanningEvent, PlanningTask } from "./types";

export type OpenItemKind = "pending" | "missing" | "check" | "question" | "idea";
export type OpenItem = {
  key: string;
  kind: OpenItemKind;
  stage: StageKey;
  text: string;
  /* An idea for the message box that moves this item forward. */
  prompt?: string;
};

type Words = { en: string; ar: string };

export const FACT_LABELS_AR: Record<FactKey, string> = {
  title: "عنوان الفعالية", category: "نوع الفعالية", description: "الوصف", purpose: "الهدف", audience: "الجمهور",
  expected_attendance: "الحضور المتوقع", budget_amount: "الميزانية", currency: "العملة", event_date: "التاريخ", start_time: "وقت البدء",
  end_time: "وقت الانتهاء", timezone: "المنطقة الزمنية", venue: "المكان", location: "الموقع", languages: "اللغات", accessibility: "إتاحة المشاركة",
};

export function displayFact(field: FactKey, value: string | number | null, currency: string | null, arabic = false): string | null {
  if (value === null || value === "") return null;
  if (field === "category") return formatEventType(String(value), arabic);
  if (field === "budget_amount") return formatMoney(Number(value), currency);
  if (field === "event_date") return formatEventDate(String(value), arabic) ?? String(value);
  return String(value);
}

export function openItems(
  event: PlanningEvent,
  tasks: readonly Pick<PlanningTask, "title" | "status">[] = [],
  options: { arabic?: boolean; ideas?: boolean } = {},
): OpenItem[] {
  if (event.status === "completed" || event.status === "archived") return [];
  const ar = options.arabic === true;
  const w = ({ en, ar: arabic }: Words) => (ar ? arabic : en);
  const items: OpenItem[] = [];
  const missing = (key: string, stage: StageKey, text: Words, prompt?: Words) => items.push({ key, kind: "missing", stage, text: w(text), prompt: prompt && w(prompt) });
  const set = (key: FactKey) => factIsSet(event, key);
  const section = (key: keyof PlanningEvent["plan"]) => Boolean(event.plan[key]?.trim());
  const place = event.venue ?? event.location;
  const guests = event.expectedAttendance;

  for (const p of event.proposals) {
    const value = displayFact(p.field, p.value, event.currency, ar);
    items.push({ key: `pending:${p.id}`, kind: "pending", stage: "logistics", text: ar
      ? `${FACT_LABELS_AR[p.field]}: التغيير إلى ${value} بانتظار موافقتكم.`
      : `${FACT_LABELS[p.field]}: a change to ${value} is waiting for your approval.` });
  }

  if (!set("purpose")) missing("purpose", "idea", { en: "Add the event’s purpose to its details.", ar: "إضافة هدف الفعالية إلى تفاصيلها." }, { en: "Help me put the purpose of this event into two sentences", ar: "ساعدني في صياغة هدف الفعالية في جملتين" });
  if (!set("audience")) missing("audience", "audience", { en: "Add the intended audience to the event details.", ar: "إضافة الجمهور المستهدف إلى تفاصيل الفعالية." }, { en: "Who would benefit most from this event?", ar: "من الجمهور الأنسب لهذه الفعالية؟" });
  if (!set("event_date")) missing("event_date", "logistics", { en: "Confirm the event date.", ar: "تأكيد تاريخ الفعالية." }, { en: "What should I weigh up when choosing the date?", ar: "ما الذي يجب مراعاته عند اختيار التاريخ؟" });
  if (!set("start_time") || !set("end_time")) missing("times", "logistics", { en: "Confirm the start and finish times.", ar: "تأكيد وقت البدء والانتهاء." });
  if (!place) missing("venue", "logistics", { en: "Confirm the venue or location.", ar: "تأكيد مكان الفعالية أو موقعها." }, { en: "What should I look for in a venue for this event?", ar: "ما مواصفات المكان المناسب لهذه الفعالية؟" });
  if (!set("expected_attendance")) missing("expected_attendance", "audience", { en: "Confirm how many guests to expect.", ar: "تأكيد عدد الضيوف المتوقع." });
  if (event.budgetAmount === null) missing("budget_amount", "logistics", { en: "Confirm the budget limit.", ar: "تأكيد سقف الميزانية." }, { en: "What would a realistic budget look like?", ar: "ما الميزانية الواقعية لهذه الفعالية؟" });
  else if (!set("currency")) missing("currency", "logistics", { en: "Confirm the budget currency.", ar: "تأكيد عملة الميزانية." });
  if (!section("programme") && !section("event_day")) missing("programme", "people", { en: "Agree the programme and timings.", ar: "الاتفاق على البرنامج والتوقيت." }, { en: "Draft a programme with timings from what we have agreed", ar: "اقترح برنامجاً بالتوقيت بناءً على ما اتفقنا عليه" });
  if (event.budgetAmount !== null && !section("budget_breakdown")) missing("budget_breakdown", "logistics", { en: "Break the budget down into costs.", ar: "تفصيل بنود الميزانية." }, { en: `Suggest an itemised budget within ${formatMoney(event.budgetAmount, event.currency)}`, ar: `اقترح ميزانية مفصلة ضمن ${formatMoney(event.budgetAmount, event.currency)}` });
  if (!section("team")) missing("team", "people", { en: "Assign team roles and responsibilities.", ar: "توزيع أدوار الفريق ومسؤولياته." }, { en: `Suggest team roles${guests ? ` for ${guests} guests` : ""}`, ar: `اقترح أدوار الفريق${guests ? ` لعدد ${guests} من الضيوف` : ""}` });
  if (!set("languages")) missing("languages", "audience", { en: "Decide which languages the event will use.", ar: "تحديد لغات الفعالية." }, { en: "Which languages should we use, and where?", ar: "ما اللغات التي نستخدمها وأين؟" });
  if (!set("accessibility")) missing("accessibility", "audience", { en: "Confirm accessibility needs and arrangements.", ar: "تأكيد احتياجات الوصول وترتيباتها." }, { en: `What accessibility arrangements should we make${event.venue ? ` at ${event.venue}` : ""}?`, ar: "ما ترتيبات الوصول التي نحتاجها؟" });
  if (!section("promotion")) missing("promotion", "promotion", { en: "Plan the invitation and how guests register.", ar: "إعداد الدعوة وطريقة تسجيل الضيوف." }, { en: `Write an invitation for ${event.titleIsProvisional ? "this event" : event.title}`, ar: "اكتب دعوة لهذه الفعالية" });

  const check = (key: string, stage: StageKey, text: Words, prompt?: Words) => items.push({ key, kind: "check", stage, text: w(text), prompt: prompt && w(prompt) });
  const capacityKnown = /(?:capacity|holds?|seats)\D{0,20}\d|(?:السعة|يتسع)\D{0,20}\d/iu.test(event.plan.logistics ?? "") && /confirmed|مؤكد/iu.test(event.plan.logistics ?? "");
  if (event.venue && guests && !capacityKnown) check("capacity", "logistics", { en: `Confirm that ${event.venue} can seat ${guests} guests safely.`, ar: `تأكيد قدرة ${event.venue} على استيعاب ${guests} ضيفاً بأمان.` });
  const budget = analyseBudget(event.plan.budget_breakdown, event.currency, event.budgetAmount);
  if (budget?.estimated) check("estimates", "logistics", { en: "Replace estimated costs with real quotes.", ar: "استبدال التكاليف التقديرية بعروض أسعار فعلية." }, { en: "Which costs should I get quotes for first?", ar: "ما التكاليف التي أطلب عروض أسعارها أولاً؟" });
  if (budget?.remaining !== null && budget && budget.remaining! < 0) check("over_budget", "logistics", { en: `Bring the listed costs back within budget (${formatMoney(-budget.remaining!, event.currency)} over).`, ar: `إعادة التكاليف إلى حدود الميزانية (الزيادة ${formatMoney(-budget.remaining!, event.currency)}).` });
  const schedule = analyseSchedule(event.plan.event_day?.trim() ? event.plan.event_day : event.plan.programme, event.startTime, event.endTime);
  if (schedule.kind === "structured" && ((schedule.difference ?? 0) !== 0 || schedule.overlapMinutes > 0)) check("schedule", "people", { en: "Adjust the programme to match the event times.", ar: "ضبط البرنامج ليوافق وقت الفعالية." });
  if (event.acceptedResources?.length) check("resources", "people", { en: "Confirm availability and rights for the Program Library resources.", ar: "تأكيد توفر موارد مكتبة البرامج وحقوقها." });
  // A title named in the conversation only needs a yes.
  const named = event.titleIsProvisional && event.fieldSources.title === "conversation";
  if (event.titleIsProvisional) check("title", "idea", named ? { en: `Confirm the title “${event.title}”, or choose another.`, ar: `تأكيد العنوان «${event.title}» أو اختيار غيره.` } : { en: "Choose the final title.", ar: "اختيار العنوان النهائي." }, { en: "Suggest three titles for this event", ar: "اقترح ثلاثة عناوين لهذه الفعالية" });

  // Text written before the attendance changed, and not updated since.
  if (guests) {
    for (const key of ["logistics", "team", "programme", "event_day", "promotion", "notes"] as const) {
      if (outdatedAttendance(event.plan[key] ?? "", guests)) check(`outdated:${key}`, "logistics", {
        en: `Check the guest numbers in “${PLAN_SECTION_LABELS[key]}”: the plan is for ${guests}.`, ar: `مراجعة أعداد الضيوف المذكورة في الخطة: العدد الحالي ${guests}.` });
    }
  }

  for (const q of event.openQuestions) {
    if (questionAnswered(q.text, event)) continue;
    if (items.some((i) => i.kind !== "pending" && sameAsk(i.text, q.text))) continue;
    items.push({ key: `question:${q.id}`, kind: "question", stage: q.stage, text: q.text });
  }
  if (options.ideas) {
    for (const d of event.decisions) if (d.status === "suggested") items.push({ key: `idea:${d.id}`, kind: "idea", stage: d.stage, text: ar ? `فكرة لم تُعتمد بعد: ${d.text}` : `Idea not yet agreed: ${d.text}` });
  }
  // An item the organiser already tracks as a task is shown once, as the task.
  return items.filter((i) => i.kind === "pending" || !tasks.some((t) => t.status === "todo" && sameAsk(t.title, i.text)));
}

/* A saved open question whose subject has since been settled. Only short
   questions about one fact qualify; anything more specific stays open. */
export function questionAnswered(text: string, event: PlanningEvent): boolean {
  const topics: [FactKey, RegExp][] = [
    ["event_date", /\bdate\b|تاريخ/iu],
    ["expected_attendance", /how many (?:guests|people|attendees)|expected attendance|عدد (?:الضيوف|الحضور)/iu],
    ["budget_amount", /(?:total |target |event )?budget\b|الميزانية/iu],
    ["venue", /\bvenue\b|where will|المكان|أين/iu],
    ["audience", /target audience|who is (?:it|this|the event) for|الجمهور المستهدف/iu],
  ];
  const specific = /ticket|quote|cost of|adjust|capacity|access|seat|room|kitchen|needs|alternative|backup|within|deadline|registration|تذاكر|سعة|احتياجات/iu;
  return text.length <= 90 && !specific.test(text) && topics.some(([key, topic]) => topic.test(text) && factIsSet(event, key));
}

/* What someone has to go and do. Filling in a detail of the plan is not a
   task: it settles itself the moment the detail is saved. */
const ACTIONS = new Set(["event_date", "venue", "team", "languages", "accessibility", "capacity", "estimates", "resources"]);

/* Concrete actions that would close what is open, for the review dialog and
   Manage Tasks. Existing tasks in any state are never repeated. */
export function outstandingTasks(event: PlanningEvent, tasks: readonly Pick<PlanningTask, "title" | "status">[], arabic = false): { title: string; stage: StageKey }[] {
  const out: { title: string; stage: StageKey }[] = [];
  for (const item of openItems(event, [], { arabic })) {
    if (!ACTIONS.has(item.key)) continue;
    const title = item.text.replace(/[.。]$/u, "");
    if (tasks.some((t) => sameAsk(t.title, title)) || out.some((t) => sameAsk(t.title, title))) continue;
    out.push({ title, stage: item.stage });
  }
  return out;
}

/* The single most useful next step. Recomputed from the saved plan each time,
   so it can never point back at something already settled. */
export function nextStep(event: PlanningEvent, tasks: readonly Pick<PlanningTask, "title" | "status">[], options: { arabic?: boolean; pendingReview?: number } = {}): string {
  const ar = options.arabic === true;
  if (event.status === "completed") return ar ? "سجّلوا ما تعلمتموه من هذه الفعالية." : "Note what you learned from this event for next time.";
  const pending = Math.max(options.pendingReview ?? 0, event.proposals.length);
  if (pending > 0) return ar ? "راجعوا تحديث الخطة المقترح قبل المتابعة أو التصدير." : "Review the suggested plan update before you continue or export.";
  const [first] = openItems(event, tasks, { arabic: ar }).filter((i) => i.kind !== "idea");
  if (first) return first.text;
  const task = tasks.find((t) => t.status === "todo");
  if (task) return ar ? `أنجزوا المهمة التالية: ${task.title}` : `Next task: ${task.title}`;
  return ar ? "اكتملت الخطة. راجعوها ثم ضعوا علامة جاهزة." : "Everything in the plan has an answer. Review it, then mark the event as ready.";
}

/* Shortcuts above the message box: things still open, never a finished topic. */
export function contextualIdeas(event: PlanningEvent, tasks: readonly Pick<PlanningTask, "title" | "status">[], arabic = false): string[] {
  const ideas = openItems(event, tasks, { arabic }).flatMap((i) => (i.prompt ? [i.prompt] : []));
  return ideas.slice(0, 3);
}

/* A request for the final plan or for what is still to do. */
export function asksForActions(message: string): boolean {
  return /\bfinal\b[^.?!\n]{0,30}\bplan\b|\b(?:outstanding|remaining|next)\s+(?:actions?|tasks?|steps?|items?)\b|\bactions?\b[^.?!\n]{0,20}\b(?:needed|remain\w*|outstanding)\b|\bto-?do list\b|what(?:'s| is| do we) (?:left|still)|الخطة النهائية|المهام المتبقية|الخطوات التالية|ما (?:الذي )?تبقى/iu.test(message);
}
