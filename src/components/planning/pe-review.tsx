"use client";

import * as React from "react";
import { ClipboardCheck, Pencil } from "lucide-react";
import { applyReviewAction } from "@/lib/planning/actions";
import { isRtlText } from "@/lib/planning/format";
import { displayFact, FACT_LABELS_AR } from "@/lib/planning/open-items";
import { sectionTable } from "@/lib/planning/plan-tables";
import { reviewSaveBlock, temporaryDraftIsCurrent } from "@/lib/planning/draft-safety";
import { reviewEffects, reviewItems, reviewPatch } from "@/lib/planning/review";
import { FACT_LABELS, PLAN_SECTION_LABELS, stageOf, type FactKey, type PlanSectionKey } from "@/lib/planning/stages";
import type { PlanningEvent } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { TEMPORARY_DRAFT, useWorkspace } from "./pe-workspace-context";
import { newClientId, PeDialog } from "./pe-primitives";
import { PeSectionEditor } from "./pe-section-editor";
import { PePlanTable } from "./pe-table";

/* The one place where suggestions become the plan (F1, F3, F8). Whatever the
   assistant proposed, by whatever route, is gathered here with a tick beside
   each item, and saved in one step. Nothing is part of the plan before that. */

export const SECTION_LABELS_AR: Record<PlanSectionKey, string> = {
  budget_breakdown: "تفاصيل الميزانية", logistics: "الترتيبات العملية", team: "الفريق والمسؤوليات", programme: "البرنامج والأنشطة",
  promotion: "الترويج والدعوة", event_day: "جدول يوم الفعالية", evaluation: "قياس الأثر", notes: "ملاحظات",
};

export function eventIsArabic(event: PlanningEvent): boolean {
  return isRtlText([event.title, event.description, event.purpose].filter(Boolean).join(" "));
}

export function usePendingReview() {
  const { event, pendingDrafts, tasks } = useWorkspace();
  return React.useMemo(() => reviewItems(event, pendingDrafts, tasks), [event, pendingDrafts, tasks]);
}

/* What is waiting, in a line, with the button that opens the review. Placed
   once in the conversation, and in the details and export panels. */
export function PeReviewCard({ arabic: forced, tone = "card" }: { arabic?: boolean; tone?: "card" | "warning" }) {
  const { event } = useWorkspace();
  const items = usePendingReview();
  const [open, setOpen] = React.useState(false);
  if (items.count === 0 && !open) return null;
  const arabic = forced ?? (eventIsArabic(event) || isRtlText(items.sections.map((s) => s.proposed).join(" ")));
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const parts = [
    ...items.details.map((d) => `${arabic ? FACT_LABELS_AR[d.proposal.field] : FACT_LABELS[d.proposal.field]}: ${displayFact(d.proposal.field, d.from, event.currency, arabic) ?? t("not set", "غير محدد")} ${t("to", "إلى")} ${displayFact(d.proposal.field, d.to, event.currency, arabic)}`),
    ...items.sections.map((s) => (arabic ? SECTION_LABELS_AR[s.key] : PLAN_SECTION_LABELS[s.key])),
    ...(items.tasks.length ? [arabic ? `مهام مقترحة: ${items.tasks.length}` : `${items.tasks.length} suggested ${items.tasks.length === 1 ? "task" : "tasks"}`] : []),
  ];
  return (
    <section className={`pe-notice pe-review-card${tone === "warning" ? " pe-notice--attention" : ""}`} dir={arabic ? "rtl" : undefined} aria-label={t("Suggested plan update", "تحديث مقترح للخطة")}>
      <h3><ClipboardCheck size={16} aria-hidden="true" /> {t("Suggested update, not saved yet", "تحديث مقترح لم يُحفظ بعد")}</h3>
      <ul className="pe-review-summary">{parts.map((p) => <li key={p} dir="auto">{p}</li>)}</ul>
      <button type="button" className="pe-btn pe-btn--primary pe-btn--small" onClick={() => setOpen(true)}>{t("Review plan update", "مراجعة تحديث الخطة")}</button>
      {open && <ReviewDialog arabic={arabic} onClose={() => setOpen(false)} />}
    </section>
  );
}

function ReviewDialog({ arabic, onClose }: { arabic: boolean; onClose: () => void }) {
  const { event, pendingDrafts, tasks: allTasks, applyBundle, clearDrafts, queue, reload } = useWorkspace();
  const { showToast } = usePwToast();
  const items = usePendingReview();
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const [skipped, setSkipped] = React.useState<ReadonlySet<string>>(new Set());
  const [chosenIdeas, setChosenIdeas] = React.useState<ReadonlySet<string>>(new Set());
  const [edited, setEdited] = React.useState<Partial<Record<PlanSectionKey, string>>>({});
  const [editing, setEditing] = React.useState<PlanSectionKey | null>(null);
  const [revisions, setRevisions] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<"save" | "dismiss" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const flip = (id: string) => setSkipped((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });

  const details = Object.fromEntries(items.details.filter((d) => !skipped.has(`d:${d.proposal.field}`)).map((d) => [
    d.proposal.field, d.proposal.field === "expected_attendance" || d.proposal.field === "budget_amount" ? Number(d.to) : String(d.to),
  ])) as Partial<Record<FactKey, string | number>>;
  const sections = Object.fromEntries(items.sections.filter((s) => !skipped.has(`s:${s.key}`)).map((s) => [s.key, edited[s.key] ?? s.proposed])) as Partial<Record<PlanSectionKey, string>>;
  const effects = reviewEffects(event, { details, sections }, arabic);
  const followUps = (Object.keys(effects.sections) as PlanSectionKey[]).filter((k) => !skipped.has(`f:${k}`));
  const tasks = items.tasks.filter((x) => !skipped.has(`t:${x.id}`));
  const affected = details.expected_attendance !== undefined && event.expectedAttendance !== null
    ? allTasks.filter((task) => task.status === "todo" && (new RegExp(`\\b${event.expectedAttendance}\\b`).test(task.title) || /tables?|seating|chairs?|طاول|مقاعد|جلوس/iu.test(task.title))) : [];
  const after = { ...event, currency: String(details.currency ?? event.currency ?? "") || null, budgetAmount: Number(details.budget_amount ?? event.budgetAmount ?? 0) || event.budgetAmount,
    startTime: String(details.start_time ?? event.startTime ?? "") || null, endTime: String(details.end_time ?? event.endTime ?? "") || null };
  const chosen = Object.keys(details).length + Object.keys(sections).length + tasks.length + chosenIdeas.size;

  async function submit(kind: "save" | "dismiss") {
    setBusy(kind);
    setError(null);
    try {
      // Anything typed elsewhere goes first, so both end up on one version.
      if (!(await queue.flush())) { setError(t("Finish saving your other changes first.", "احفظوا التغييرات الأخرى أولاً.")); return; }
      const now = queue.current();
      const blocked = kind === "save" ? reviewSaveBlock(event.version, now.version, Object.keys(sections).length > 0, items.draftIds.some((id) => id.startsWith(TEMPORARY_DRAFT))) : null;
      if (blocked === "changed") {
        await reload();
        setError(t("Your plan changed. Review the latest details before saving.", "تغيّرت خطتكم. راجعوا أحدث التفاصيل قبل الحفظ."));
        return;
      }
      if (blocked === "temporary") {
        setError(t("This suggestion could not be saved safely. Copy any useful text into the plan editor, or dismiss it.", "تعذّر حفظ هذا الاقتراح بأمان. انسخوا النص المفيد إلى محرر الخطة أو تجاهلوا الاقتراح."));
        return;
      }
      const stored = items.draftIds.filter((id) => !id.startsWith(TEMPORARY_DRAFT));
      const saving = kind === "save";
      const patch = saving
        ? reviewPatch(now, { details, sections, ideaIds: [...chosenIdeas], followUps }, newClientId)
        : now.proposals.length ? { proposals: [] } : {};
      // Unticked details are declined with the rest of the review.
      if (saving && now.proposals.length) patch.proposals = [];
      const used = saving && Object.keys(sections).length > 0;
      const result = await applyReviewAction({
        eventId: now.id, expectedVersion: now.version, patch,
        acceptDrafts: used ? stored : [], dismissDrafts: saving ? [] : stored,
        acceptTasks: saving ? tasks.map((x) => x.id) : [],
        dismissTasks: items.tasks.filter((x) => !saving || !tasks.includes(x)).map((x) => x.id),
        taskRevisions: saving ? affected.flatMap((task) => revisions[task.id]?.trim() && revisions[task.id].trim() !== task.title ? [{ id: task.id, old_title: task.title, new_title: revisions[task.id].trim(), status: "todo" as const }] : []) : [],
      }).catch(() => null);
      if (!result) { setError(t("We couldn't reach the server. Nothing was lost: try again.", "تعذر الاتصال بالخادم. لم يُفقد شيء، حاولوا مرة أخرى.")); return; }
      if (!result.ok) {
        if (result.code === "conflict") {
          await reload();
          setError(t("The plan changed after this suggestion was created. Your saved plan and suggestion are unchanged. Copy any useful text into the plan editor, or dismiss the suggestion.", "تغيّرت الخطة بعد إنشاء هذا الاقتراح. لم تتغيّر الخطة المحفوظة أو الاقتراح. انسخوا النص المفيد إلى محرر الخطة أو تجاهلوا الاقتراح."));
        } else setError(result.error);
        return;
      }
      if (!saving || used) clearDrafts(items.draftIds);
      applyBundle(result.data);
      showToast(saving ? t("Saved to event plan.", "حُفظ في خطة الفعالية.") : t("Suggestions dismissed. Your plan is unchanged.", "أُلغيت الاقتراحات. لم تتغير خطتكم."));
      onClose();
    } finally {
      setBusy(null);
    }
  }

  const tick = (id: string, label: React.ReactNode, body?: React.ReactNode) => (
    <li key={id} className={skipped.has(id) ? "is-skipped" : undefined}>
      <label className="pe-review-tick"><input type="checkbox" checked={!skipped.has(id)} disabled={busy !== null} onChange={() => flip(id)} /><span dir="auto">{label}</span></label>
      {body}
    </li>
  );

  return (
    <PeDialog open onClose={() => { if (!busy) onClose(); }} title={t("Review plan update", "مراجعة تحديث الخطة")} wide rtl={arabic}>
      <div className="pe-review">
        <p className="pe-muted">{t("Untick anything you don’t want. Only ticked items are saved.", "ألغوا تحديد ما لا تريدونه. لن يُحفظ إلا ما هو محدد.")}</p>

        {pendingDrafts.some((d) => d.id.startsWith(TEMPORARY_DRAFT) && !temporaryDraftIsCurrent(d.baseVersion, event.version)) &&
          <p className="pe-warning" role="status">{t("This temporary suggestion cannot be saved safely. Copy useful text into the plan editor, or dismiss it.", "لا يمكن حفظ هذا الاقتراح المؤقت بأمان. انسخوا النص المفيد إلى محرر الخطة أو تجاهلوه.")}</p>}
        {items.details.length > 0 && <section>
          <h3>{t("Changed details", "التفاصيل المتغيرة")}</h3>
          <ul className="pe-review-list">{items.details.map((d) => tick(`d:${d.proposal.field}`, <>
            <strong>{arabic ? FACT_LABELS_AR[d.proposal.field] : FACT_LABELS[d.proposal.field]}</strong>
            <span className="pe-review-change"><s><bdi>{displayFact(d.proposal.field, d.from, event.currency, arabic) ?? t("Not set", "غير محدد")}</bdi></s> <span aria-hidden="true">{arabic ? "←" : "→"}</span><span className="pw-sr-only">{t("becomes", "يصبح")}</span> <b><bdi>{displayFact(d.proposal.field, d.to, after.currency, arabic)}</bdi></b></span>
          </>))}</ul>
        </section>}

        {effects.feasibility.length > 0 && <section className="pe-review-effects">
          <h3>{t("What this changes", "أثر هذا التغيير")}</h3>
          <ul>{effects.feasibility.map((p) => <li key={p.topic} className={`is-${p.tone}`} dir="auto"><strong>{p.topic}:</strong> {p.text}</li>)}</ul>
        </section>}

        {effects.decisions.length > 0 && <section>
          <h3>{t("Decisions updated to match", "قرارات تُحدّث لتتوافق")}</h3>
          <ul className="pe-review-rewrites">{effects.decisions.map((r) => <li key={r.from} dir="auto"><s>{r.from}</s><br /><b>{r.to}</b></li>)}</ul>
          <p className="pe-muted pe-small">{t("The earlier wording stays in the decision history.", "يبقى النص السابق في سجل القرارات.")}</p>
        </section>}

        {Object.keys(effects.sections).length > 0 && <section>
          <h3>{t("Plan text that mentions the old value", "نصوص في الخطة تذكر القيمة القديمة")}</h3>
          <ul className="pe-review-list">{(Object.keys(effects.sections) as PlanSectionKey[]).map((k) => tick(`f:${k}`, <strong>{arabic ? SECTION_LABELS_AR[k] : PLAN_SECTION_LABELS[k]}</strong>,
            <SectionBody section={k} text={effects.sections[k]!.to} event={after} arabic={arabic} />))}</ul>
        </section>}

        {items.sections.length > 0 && <section>
          <h3>{t("Plan sections", "أقسام الخطة")}</h3>
          <ul className="pe-review-list">{items.sections.map((s) => tick(`s:${s.key}`, <>
            <strong>{arabic ? SECTION_LABELS_AR[s.key] : PLAN_SECTION_LABELS[s.key]}</strong>
            {s.current && <small>{t("Replaces what is saved now", "يحل محل النص المحفوظ")}</small>}
          </>, !skipped.has(`s:${s.key}`) && <>
            {editing === s.key
              ? <PeSectionEditor section={s.key} value={edited[s.key] ?? s.proposed} event={after} arabic={arabic} onChange={(v) => setEdited((prev) => ({ ...prev, [s.key]: v }))} />
              : <SectionBody section={s.key} text={edited[s.key] ?? s.proposed} event={after} arabic={arabic} />}
            <div className="pe-review-tools">
              <button type="button" className="pe-link-button" onClick={() => setEditing(editing === s.key ? null : s.key)}>
                <Pencil size={13} aria-hidden="true" /> {editing === s.key ? t("Done editing", "إنهاء التعديل") : t("Edit before saving", "تعديل قبل الحفظ")}
              </button>
              {s.current && <details><summary>{t("Show the saved version", "عرض النص المحفوظ")}</summary><SectionBody section={s.key} text={s.current} event={event} arabic={arabic} /></details>}
            </div>
          </>))}</ul>
        </section>}

        {items.tasks.length > 0 && <section>
          <h3>{t("Suggested tasks", "مهام مقترحة")}</h3>
          <ul className="pe-review-list">{items.tasks.map((x) => tick(`t:${x.id}`, <>{x.title}{!arabic && <small>{stageOf(x.stage).label}</small>}</>))}</ul>
        </section>}
        {affected.length > 0 && <section>
          <h3>{t("Review existing tasks", "راجعوا المهام الحالية")}</h3>
          <p>{t("Attendance changed. Check seating and each task; edit only tasks you want to revise.", "تغيّر عدد الضيوف. راجعوا الجلوس والمهام، وعدّلوا فقط ما تريدون تغييره.")}</p>
          {affected.map((task) => <label key={task.id} className="pe-review-change"><span dir="auto">{task.title}</span><input aria-label={t("Revised task", "المهمة المعدّلة")} maxLength={300} value={revisions[task.id] ?? task.title} onChange={(e) => setRevisions((prev) => ({ ...prev, [task.id]: e.target.value }))} /></label>)}
        </section>}

        {items.ideas.length > 0 && <details className="pe-disclosure">
          <summary>{t("Ideas you haven’t decided on", "أفكار لم تحسموها")} <small>{items.ideas.length}</small></summary>
          <ul className="pe-review-list">{items.ideas.map((d) => <li key={d.id}>
            <label className="pe-review-tick"><input type="checkbox" checked={chosenIdeas.has(d.id)} disabled={busy !== null} onChange={() => setChosenIdeas((prev) => { const next = new Set(prev); if (!next.delete(d.id)) next.add(d.id); return next; })} /><span dir="auto">{d.text}</span></label>
          </li>)}</ul>
          <p className="pe-muted pe-small">{t("Tick one only if you have decided on it.", "حددوا الفكرة فقط إذا قررتم اعتمادها.")}</p>
        </details>}
      </div>
      {error && <p className="pe-form-error" role="alert">{error}</p>}
      <div className="pe-dialog-actions">
        <button type="button" className="pe-btn pe-btn--secondary" disabled={busy !== null} onClick={() => void submit("dismiss")}>{busy === "dismiss" ? t("Dismissing…", "جارٍ الإلغاء…") : t("Dismiss all", "تجاهل الكل")}</button>
        <button type="button" className="pe-btn pe-btn--primary" disabled={busy !== null || chosen === 0} onClick={() => void submit("save")}>{busy === "save" ? t("Saving…", "جارٍ الحفظ…") : t("Save to event plan", "حفظ في الخطة")}</button>
      </div>
    </PeDialog>
  );
}

function SectionBody({ section, text, event, arabic }: { section: PlanSectionKey; text: string; event: PlanningEvent; arabic: boolean }) {
  const table = sectionTable(section, text, event, arabic || isRtlText(text));
  if (table) return <PePlanTable table={table} caption={arabic ? SECTION_LABELS_AR[section] : PLAN_SECTION_LABELS[section]} />;
  return <div className="pe-review-text">{text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => <p key={i} dir="auto">{l}</p>)}</div>;
}
