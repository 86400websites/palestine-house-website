/* What a change of attendance, budget, date, time or venue means in practice.

   Every figure is arithmetic on saved or explicitly requested values. Rules
   of thumb (table size, hosts, arrival flow) are labelled as planning
   assumptions, and anything only the venue or a supplier can answer is
   listed as something to check. Nothing is invented and no model is called.

   Used twice: as facts for the model, so its advice starts from real numbers,
   and in the review dialog, so the organiser sees the same numbers before
   approving a change. */

import { analyseBudget, analyseSchedule, budgetPerAttendee, scheduleWarning } from "./calculations";
import { formatEventDate, formatMoney } from "./format";
import { CAPACITY, attendanceMentions, type FactChange } from "./reconcile";
import type { PlanningEvent } from "./types";

export type FeasibilityPoint = { topic: string; text: string; tone: "info" | "warn" | "check" };

const FOOD = /food|cater|ingredient|meal|dinner|lunch|buffet|refreshment|drink|tea|coffee|mezze|طعام|ضيافة|وجبات|عشاء|مشروبات|شاي|قهوة/iu;
const MAIN_FOOD = /food|cater|ingredient|meal|dinner|lunch|buffet|mezze|طعام|وجبات|عشاء/iu;
const VENUE_COST = /venue|hall|room|hire|rent|مكان|قاعة|إيجار/iu;

export function withChanges(event: PlanningEvent, changes: readonly FactChange[]): PlanningEvent {
  const next = { ...event } as PlanningEvent;
  for (const c of changes) {
    if (c.field === "expected_attendance") next.expectedAttendance = Number(c.to);
    else if (c.field === "budget_amount") next.budgetAmount = Number(c.to);
    else if (c.field === "currency") next.currency = String(c.to);
    else if (c.field === "event_date") next.eventDate = String(c.to);
    else if (c.field === "start_time") next.startTime = String(c.to);
    else if (c.field === "end_time") next.endTime = String(c.to);
    else if (c.field === "timezone") next.timezone = String(c.to);
    else (next as unknown as Record<string, unknown>)[c.field] = String(c.to);
  }
  return next;
}

/* A capacity counts as known only when the plan states one next to the word. */
function statedCapacity(event: PlanningEvent): number | null {
  const text = [event.plan.logistics, event.plan.notes, ...event.decisions.filter((d) => d.status === "confirmed").map((d) => d.text)].filter(Boolean).join("\n");
  const m = /(?:holds?|seats?|capacity(?: is| of|:)?|يتسع|السعة:?)\s*(?:up to\s+|for\s+|لـ?\s*)?(\d{2,5})/iu.exec(text);
  return m ? Number(m[1]) : null;
}

export function assessFeasibility(event: PlanningEvent, changes: readonly FactChange[], arabic = false): FeasibilityPoint[] {
  const relevant = changes.filter((c) => ["expected_attendance", "budget_amount", "currency", "event_date", "start_time", "end_time", "venue", "location"].includes(c.field));
  if (!relevant.length) return [];
  const after = withChanges(event, relevant);
  const has = (...fields: string[]) => relevant.some((c) => fields.includes(c.field));
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const money = (n: number) => formatMoney(Math.round(n * 100) / 100, after.currency) ?? String(n);
  const points: FeasibilityPoint[] = [];
  const add = (tone: FeasibilityPoint["tone"], topic: string, text: string) => points.push({ tone, topic, text });

  const guests = after.expectedAttendance;
  const guestsBefore = event.expectedAttendance;
  const grew = guests !== null && guestsBefore !== null && guests > guestsBefore;
  const budget = analyseBudget(after.plan.budget_breakdown, after.currency, after.budgetAmount);

  if (has("expected_attendance", "budget_amount", "currency")) {
    const before = budgetPerAttendee(event.budgetAmount, guestsBefore);
    const now = budgetPerAttendee(after.budgetAmount, guests);
    const cost = t("Cost per guest", "التكلفة لكل ضيف");
    if (now !== null && after.currency) {
      add(before !== null && now < before ? "warn" : "info", cost, before !== null && before !== now
        ? t(`The total budget works out at ${money(now)} per guest, was ${money(before)}.`, `يعادل إجمالي الميزانية ${money(now)} لكل ضيف بدلاً من ${money(before)}.`)
        : t(`The total budget works out at ${money(now)} per guest.`, `يعادل إجمالي الميزانية ${money(now)} لكل ضيف.`));
    }
    const catering = budget?.rows.filter((r) => MAIN_FOOD.test(r.label) && !/publicity|promotion|advertis|signage|poster|flyer|إعلان|دعاية|لافتات/iu.test(r.label)) ?? [];
    if (guests && catering.length) {
      const total = catering.reduce((n, r) => n + r.amount, 0);
      const was = guestsBefore && guestsBefore !== guests ? total / guestsBefore : null;
      add(was !== null && total / guests < was ? "warn" : "info", t("Food", "الطعام"), was !== null
        ? t(`The food line of ${money(total)} covers ${money(total / guests)} per guest, was ${money(was)}. ${total / guests < was ? `Keeping ${money(was)} each would need ${money(was * guests)}, so either simplify the menu, find support in kind, or move money from other lines.` : "There is more room per guest than before."}`,
            `يغطي بند الطعام البالغ ${money(total)} مبلغ ${money(total / guests)} لكل ضيف بدلاً من ${money(was)}. ${total / guests < was ? `للحفاظ على ${money(was)} لكل ضيف يلزم ${money(was * guests)}، لذا بسّطوا القائمة أو ابحثوا عن دعم عيني أو أعيدوا توزيع البنود.` : "أصبح نصيب كل ضيف أكبر من السابق."}`)
        : t(`The food line of ${money(total)} covers ${money(total / guests)} per guest.`, `يغطي بند الطعام البالغ ${money(total)} مبلغ ${money(total / guests)} لكل ضيف.`));
    } else if (guests && !budget && after.budgetAmount !== null) {
      add("check", t("Food", "الطعام"), t("There is no itemised budget yet, so the cost of food per guest is unknown.", "لا توجد ميزانية مفصلة بعد، لذا فإن تكلفة الطعام لكل ضيف غير معروفة."));
    }
    if (budget && budget.remaining !== null) {
      if (budget.remaining < 0) add("warn", t("Budget total", "إجمالي الميزانية"), t(`The listed costs come to ${money(budget.total)}, which is ${money(-budget.remaining)} over the limit.`, `يبلغ مجموع البنود ${money(budget.total)}، أي أكثر من السقف بمقدار ${money(-budget.remaining)}.`));
      else if (grew) add("warn", t("Budget lines", "بنود الميزانية"), t(`The itemised budget was written for ${guestsBefore} guests. Printed materials, tableware and food need new estimates.`, `أُعدت الميزانية المفصلة لعدد ${guestsBefore} من الضيوف. تحتاج المطبوعات وأدوات المائدة والطعام إلى تقديرات جديدة.`));
    }
    if (budget?.estimated) add("check", t("Quotes", "عروض الأسعار"), t("Some costs are estimates. Get a food quote for the new numbers before committing.", "بعض التكاليف تقديرية. اطلبوا عرض سعر للطعام بالعدد الجديد قبل الالتزام."));
  }

  if (has("expected_attendance", "venue", "location") && guests) {
    const place = after.venue ?? t("the venue", "المكان");
    const capacity = has("venue") ? null : statedCapacity(event);
    if (capacity !== null && capacity >= guests && capacity !== guestsBefore) add("info", t("Venue", "المكان"), t(`The plan states room for ${capacity}, enough for ${guests} guests.`, `تذكر الخطة سعة ${capacity}، وهي كافية لعدد ${guests} من الضيوف.`));
    else if (capacity !== null && capacity < guests && capacity !== guestsBefore) add("warn", t("Venue", "المكان"), t(`The plan states room for ${capacity}, fewer than ${guests} guests. A second sitting, another room or a waiting list would be needed.`, `تذكر الخطة سعة ${capacity}، وهي أقل من ${guests} ضيفاً. يلزم موعد ثانٍ أو قاعة أخرى أو قائمة انتظار.`));
    else add("check", t("Venue", "المكان"), t(`Ask ${place} for the seated capacity with tables, and the fire-safety limit including team members, for ${guests} guests. Neither is confirmed.`, `اسألوا ${place} عن السعة جلوساً مع الطاولات وعن حد السلامة من الحريق شاملاً الفريق لعدد ${guests} من الضيوف. لم يتأكد أي منهما.`));
    const shared = /table|seated|dinner|supper|طاول|عشاء/iu.test([event.category, event.description, event.plan.logistics, event.plan.programme, event.plan.event_day, ...event.decisions.map((d) => d.text)].join(" "));
    const tables = Math.ceil(guests / 10);
    if (shared) {
      add("info", t("Seating", "الجلوس"), t(`${tables} tables of 10, or ${Math.ceil(guests / 8)} tables of 8${guestsBefore && guestsBefore !== guests ? `, instead of ${Math.ceil(guestsBefore / 10)} to ${Math.ceil(guestsBefore / 8)}` : ""}. Smaller tables keep conversation shared as numbers grow.`, `${tables} طاولات من 10 مقاعد أو ${Math.ceil(guests / 8)} طاولة من 8 مقاعد. تحافظ الطاولات الأصغر على الحوار المشترك مع زيادة العدد.`));
      add("info", t("Team", "الفريق"), t(`Planning assumption: one host per table (${tables}) and one person serving for every 20 to 25 guests (${Math.ceil(guests / 25)} to ${Math.ceil(guests / 20)}), plus arrivals and kitchen. Agree the real numbers with your team.`, `افتراض للتخطيط: مضيف لكل طاولة (${tables}) وشخص للخدمة لكل 20 إلى 25 ضيفاً (${Math.ceil(guests / 25)} إلى ${Math.ceil(guests / 20)})، إضافة إلى الاستقبال والمطبخ. اتفقوا على الأعداد الفعلية مع الفريق.`));
    } else {
      add("info", t("Team", "الفريق"), t(`Planning assumption: one steward for every 25 guests (${Math.ceil(guests / 25)}), plus arrivals and set-up. Agree the real numbers with your team.`, `افتراض للتخطيط: منظم لكل 25 ضيفاً (${Math.ceil(guests / 25)})، إضافة إلى الاستقبال والتجهيز. اتفقوا على الأعداد الفعلية مع الفريق.`));
    }
    add("check", t("Access and safety", "الوصول والسلامة"), t("Confirm step-free access, clear routes between tables, toilets, first aid and allergen information.", "أكدوا الوصول بلا درجات والممرات الواضحة بين الطاولات ودورات المياه والإسعافات الأولية ومعلومات مسببات الحساسية."));
  }

  if (has("expected_attendance", "start_time", "end_time")) {
    const schedule = analyseSchedule(after.plan.event_day?.trim() ? after.plan.event_day : after.plan.programme, after.startTime, after.endTime);
    const timing = t("Timing", "التوقيت");
    if (schedule.kind === "structured") {
      const warning = has("start_time", "end_time") ? scheduleWarning(schedule, arabic) : null;
      if (warning) add("warn", timing, warning);
      if (guests && guestsBefore && guests !== guestsBefore) {
        const first = schedule.rows[0];
        const perMinute = guests / first.minutes;
        if (/arriv|welcome|registration|check.?in|وصول|استقبال|ترحيب/iu.test(first.label)) {
          add(perMinute > 2 ? "warn" : "info", timing, t(`${guests} guests in the ${first.minutes}-minute arrival is about ${perMinute.toFixed(1)} a minute${perMinute > 2 ? ". Two welcome points or a longer arrival would avoid a queue" : ""}.`, `وصول ${guests} ضيفاً خلال ${first.minutes} دقيقة يعني نحو ${perMinute.toFixed(1)} في الدقيقة${perMinute > 2 ? ". نقطتا استقبال أو وقت وصول أطول يمنعان الازدحام" : ""}.`));
        }
        const meals = schedule.rows.filter((r) => FOOD.test(r.label) || /main|starter|course|dessert|طبق|حلويات/iu.test(r.label));
        if (grew && meals.length) add("warn", timing, t(`Serving takes longer for ${guests}. Check that ${meals.map((r) => `${r.label} (${r.minutes} min)`).join(", ")} still works, for example with platters on every table at once.`, `يستغرق التقديم وقتاً أطول لعدد ${guests}. تأكدوا من كفاية وقت ${meals.map((r) => `${r.label} (${r.minutes} دقيقة)`).join("، ")}، مثلاً بوضع الأطباق على كل الطاولات في وقت واحد.`));
      }
    }
  }

  if (has("event_date", "start_time", "end_time", "venue") ) {
    const when = has("event_date") ? formatEventDate(after.eventDate) : null;
    add("check", t("Bookings", "الحجوزات"), t(`Reconfirm the venue, contributors, team and suppliers${when ? ` for ${when}` : " for the new details"}. Nothing is booked by changing the plan.`, `أعيدوا تأكيد المكان والمشاركين والفريق والموردين وفق التفاصيل الجديدة. تغيير الخطة لا يحجز شيئاً.`));
    if (event.plan.promotion?.trim()) add("check", t("Invitation", "الدعوة"), t("Update any invitation or promotion that has already been written or shared.", "حدّثوا أي دعوة أو إعلان كُتب أو نُشر."));
  }
  if (has("venue") && budget?.rows.some((r) => VENUE_COST.test(r.label))) add("check", t("Venue cost", "تكلفة المكان"), t("The budget has a venue line based on the previous venue. Ask for a new price.", "تتضمن الميزانية بنداً للمكان السابق. اطلبوا سعراً جديداً."));
  if (event.acceptedResources?.length && has("expected_attendance", "event_date", "venue", "start_time")) add("check", t("Library resources", "موارد المكتبة"), t("Recheck availability and rights for the resources you accepted.", "أعيدوا التحقق من توفر الموارد التي قبلتموها وحقوقها."));
  return points;
}

/* Attendance stated in saved prose that no longer matches the saved figure. */
export function outdatedAttendance(text: string, current: number | null): boolean {
  // A room's capacity is its own figure and may well differ.
  return current !== null && text.split(/\r?\n/).some((line) => !CAPACITY.test(line) && attendanceMentions(line).some((m) => m.value !== current));
}
