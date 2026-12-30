"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Copy, Download, Plus, Printer, Trash2, X } from "lucide-react";
import { COMMON_CURRENCIES } from "@/lib/planning/guided";
import { applyReviewAction, removeCatalogueAction, transitionDecisionAction } from "@/lib/planning/actions";
import { reconciledFieldPatch } from "@/lib/planning/review";
import { attendanceMentions } from "@/lib/planning/reconcile";
import { budgetPerAttendee } from "@/lib/planning/calculations";
import { formatMoney } from "@/lib/planning/format";
import { buildPlanText, planFileName } from "@/lib/planning/plan-text";
import {
  FACT_LABELS,
  PLAN_SECTION_KEYS,
  PLAN_SECTION_LABELS,
  STAGES,
  type FactKey,
  type PlanSectionKey,
} from "@/lib/planning/stages";
import type { EventBundle, EventPatch, PlanningEvent } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useField, useWorkspace, WorkspaceProvider } from "./pe-workspace-context";
import { eventIsArabic, PeReviewCard, SECTION_LABELS_AR } from "./pe-review";
import { FACT_LABELS_AR } from "@/lib/planning/open-items";
import { PeLeaveGuard, PeSaveIssues } from "./pe-save-guard";
import { PeSectionEditor } from "./pe-section-editor";
import { DeleteDialog } from "./pe-events-list";
import { newClientId, PeDialog, PeSaveStatus } from "./pe-primitives";

/* Event Plan (EP1): the structured plan, editable independently from the
   conversation. Every edit goes into the shared save queue as it is typed and
   is saved a moment later, together with any others (F2). A fact picked up
   from the chat is marked, with a one-click Confirm that makes it the
   partner's own (after which the assistant can only propose changes). */

type FieldDef = { key: FactKey; type: "text" | "longtext" | "number" | "date" | "time"; wide?: boolean };

export function PePlanEditor({ initial }: { initial: EventBundle }) {
  const router = useRouter();
  return (
    <section className="pe-page pe-plan-editor">
      <div className="pw-container">
        <Link href={`/my-events/${initial.event.id}`} className="pe-back"><ArrowLeft size={16} aria-hidden="true" /> Back to conversation</Link>
        <WorkspaceProvider initial={initial} ai={{ available: false, reason: "disabled" }}>
          <PeLeaveGuard />
          <PePlanView onDeleted={() => router.push("/my-events")} />
        </WorkspaceProvider>
      </div>
    </section>
  );
}

const DETAIL_GROUPS: { title: string; titleAr: string; fields: FieldDef[] }[] = [
  {
    title: "Event overview", titleAr: "نظرة عامة",
    fields: [
      { key: "title", type: "text", wide: true },
      { key: "category", type: "text" },
      { key: "description", type: "longtext", wide: true },
      { key: "purpose", type: "longtext", wide: true },
    ],
  },
  {
    title: "Audience", titleAr: "الجمهور",
    fields: [
      { key: "audience", type: "longtext", wide: true },
      { key: "expected_attendance", type: "number" },
      { key: "languages", type: "text" },
      { key: "accessibility", type: "longtext", wide: true },
    ],
  },
  {
    title: "Date and location", titleAr: "التاريخ والمكان",
    fields: [
      { key: "event_date", type: "date" },
      { key: "start_time", type: "time" },
      { key: "end_time", type: "time" },
      { key: "timezone", type: "text" },
      { key: "venue", type: "text" },
      { key: "location", type: "text" },
    ],
  },
];

const PROP: Record<FactKey, keyof PlanningEvent> = {
  title: "title",
  category: "category",
  description: "description",
  purpose: "purpose",
  audience: "audience",
  expected_attendance: "expectedAttendance",
  budget_amount: "budgetAmount",
  currency: "currency",
  event_date: "eventDate",
  start_time: "startTime",
  end_time: "endTime",
  timezone: "timezone",
  venue: "venue",
  location: "location",
  languages: "languages",
  accessibility: "accessibility",
};

export function PePlanView({ onDeleted }: { onDeleted: () => void }) {
  const { event, tasks, saveState } = useWorkspace();
  const arabic = eventIsArabic(event);
  const { showToast } = usePwToast();
  const [deleting, setDeleting] = React.useState(false);

  async function copyPlan() {
    try {
      await navigator.clipboard.writeText(buildPlanText(event, tasks));
      showToast("Event plan copied.");
    } catch {
      showToast("Copying isn't available here — use Download instead.");
    }
  }

  function downloadPlan() {
    const blob = new Blob([buildPlanText(event, tasks)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = planFileName(event.title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="pe-plan">
      <div className="pe-plan-head">
        <div>
          <h2 className="pe-section-title">Event plan</h2>
          <p className="pe-muted pe-small">Edit anything here — it&apos;s your plan. Empty sections stay marked as not decided.</p>
        </div>
        <div className="pe-plan-actions">
          <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => void copyPlan()}>
            <Copy size={14} aria-hidden="true" /> Copy
          </button>
          <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={downloadPlan}>
            <Download size={14} aria-hidden="true" /> Download .txt
          </button>
          <Link href={`/my-events/${event.id}/plan`} className="pe-btn pe-btn--secondary pe-btn--small">
            <Printer size={14} aria-hidden="true" /> Print or save as PDF
          </Link>
        </div>
      </div>

      <div className={`pe-save-bar${saveState.status === "idle" ? " is-idle" : ""}`}>
        <PeSaveStatus state={saveState} />
      </div>
      <PeSaveIssues />
      <PeReviewCard />

      {DETAIL_GROUPS.map((group) => (
        <fieldset key={group.title} className="pe-card" dir={arabic ? "rtl" : undefined}>
          <legend className="pe-card-title">{arabic ? group.titleAr : group.title}</legend>
          <div className="pe-field-grid">
            {group.fields.map((f) => (
              f.key === "expected_attendance" ? <ManualAttendanceField key={f.key} /> : <FactField key={f.key} def={f} />
            ))}
            {group.title === "Event overview" && <StageField />}
          </div>
        </fieldset>
      ))}

      <fieldset className="pe-card" dir={arabic ? "rtl" : undefined}>
        <legend className="pe-card-title">{arabic ? "الميزانية" : "Budget"}</legend>
        <div className="pe-field-grid">
          <BudgetField />
          <PlanSectionField section="budget_breakdown" wide />
        </div>
      </fieldset>

      <fieldset className="pe-card" dir={arabic ? "rtl" : undefined}>
        <legend className="pe-card-title">{arabic ? "أقسام الخطة" : "Plan sections"}</legend>
        <div className="pe-field-grid">
          {PLAN_SECTION_KEYS.filter((k) => k !== "budget_breakdown").map((k) => (
            <PlanSectionField key={k} section={k} wide />
          ))}
        </div>
      </fieldset>

      <AcceptedResourcesCard />
      <DecisionsCard />
      <QuestionsCard />

      <div className="pe-card pe-danger">
        <h3 className="pe-card-title">Delete event</h3>
        <p className="pe-muted pe-small">
          Permanently removes this event with its conversation, tasks and plan. To keep it out of the way instead,
          archive it from the status menu.
        </p>
        <button type="button" className="pe-btn pe-btn--danger pe-btn--small" onClick={() => setDeleting(true)}>
          <Trash2 size={14} aria-hidden="true" /> Delete event…
        </button>
      </div>

      <DeleteDialog event={deleting ? event : null} onClose={() => setDeleting(false)} onDeleted={() => onDeleted()} />
    </div>
  );
}

function ManualAttendanceField() {
  const { event, tasks, queue, applyBundle, reload } = useWorkspace();
  const arabic = eventIsArabic(event);
  const t = (en: string, ar: string) => arabic ? ar : en;
  const [value, setValue] = React.useState(event.expectedAttendance?.toString() ?? "");
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [revisions, setRevisions] = React.useState<Record<string, string>>({});
  React.useEffect(() => { if (!open) setValue(event.expectedAttendance?.toString() ?? ""); }, [event.expectedAttendance, open]);
  const next = value.trim() === "" ? null : Number(value);
  const valid = next === null || (Number.isInteger(next) && next >= 1 && next <= 100000);
  const affected = tasks.filter((task) => task.status === "todo" && event.expectedAttendance !== null &&
    (attendanceMentions(task.title).some((m) => m.value === event.expectedAttendance) || new RegExp(`(?<![0-9])${event.expectedAttendance}(?![0-9])`).test(task.title) || /tables?|seating|chairs?|طاول|مقاعد|جلوس/iu.test(task.title)));
  async function confirm() {
    if (!valid) return;
    setBusy(true); setError(null);
    try {
      if (!(await queue.flush())) { setError(t("Finish saving your other changes first.", "احفظوا التغييرات الأخرى أولاً.")); return; }
      const current = queue.current();
      if (current.version !== event.version) { await reload(); setError(t("The plan changed. Review it again.", "تغيّرت الخطة. راجعوها مجدداً.")); return; }
      const patch = reconciledFieldPatch(current, { expected_attendance: next }, newClientId);
      const taskRevisions = affected.flatMap((task) => revisions[task.id]?.trim() && revisions[task.id].trim() !== task.title
        ? [{ id: task.id, old_title: task.title, new_title: revisions[task.id].trim(), status: "todo" as const }] : []);
      const result = await applyReviewAction({ eventId: current.id, expectedVersion: current.version, patch,
        acceptDrafts: [], dismissDrafts: [], acceptTasks: [], dismissTasks: [], taskRevisions });
      if (!result.ok) { setError(result.code === "conflict" ? t("The plan or a task changed. Reload and review again.", "تغيّرت الخطة أو إحدى المهام. أعيدوا التحميل وراجعوا مجدداً.") : result.error); return; }
      applyBundle(result.data); setOpen(false);
    } catch { setError(t("Could not save. Nothing was changed; try again.", "تعذّر الحفظ. لم يتغيّر شيء؛ حاولوا مجدداً.")); }
    finally { setBusy(false); }
  }
  return <div className="pw-field pe-field">
    <label htmlFor="pe-f-expected_attendance">{arabic ? FACT_LABELS_AR.expected_attendance : FACT_LABELS.expected_attendance}</label>
    <input id="pe-f-expected_attendance" className="pe-input" type="number" min={1} max={100000} value={value} onChange={(e) => setValue(e.target.value)} />
    <button type="button" className="pe-link-button" disabled={!valid || next === event.expectedAttendance} onClick={() => { setRevisions({}); setError(null); setOpen(true); }}>{t("Review attendance change", "مراجعة تغيير الحضور")}</button>
    <PeDialog open={open} onClose={() => { if (!busy) setOpen(false); }} title={t("Review attendance change", "مراجعة تغيير الحضور")}>
      <p>{event.expectedAttendance ?? "—"} → {next ?? "—"}</p>
      <p>{t("Review any affected open tasks. Edit a task to approve its revision; leave it unchanged to decline. Seating arrangements need their own review.", "راجعوا المهام المفتوحة المتأثرة. عدّلوا المهمة لاعتماد التغيير أو اتركوها كما هي لرفضه. تحتاج ترتيبات الجلوس إلى مراجعة مستقلة.")}</p>
      {affected.map((task) => <label key={task.id} className="pe-review-change"><span dir="auto">{task.title}</span><input className="pe-input" aria-label={t("Revised task", "المهمة المعدّلة")} maxLength={300} value={revisions[task.id] ?? task.title} onChange={(e) => setRevisions((old) => ({ ...old, [task.id]: e.target.value }))} /></label>)}
      {error && <p role="alert">{error}</p>}
      <div className="pe-dialog-actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>{t("Cancel", "إلغاء")}</button><button type="button" disabled={busy || !valid} onClick={() => void confirm()}>{t("Save attendance and revisions", "حفظ الحضور وتعديلات المهام")}</button></div>
    </PeDialog>
  </div>;
}

function AcceptedResourcesCard() {
  const { event, applyBundle } = useWorkspace();
  const { showToast } = usePwToast();
  const [busy, setBusy] = React.useState(false);
  return <section className="pe-card"><h3 className="pe-card-title">Accepted Program Library resources</h3>
    {event.acceptedResources === undefined ? <p>Resource storage is unavailable. Previously saved resources cannot be shown.</p> :
      event.acceptedResources.length === 0 ? <p>None selected.</p> : <ul>{event.acceptedResources.map((item) => <li key={item.id}>
        <span dir="auto">{item.title} — {item.category || item.collection}</span>{" "}
        <button type="button" className="pe-link-button" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const result = await removeCatalogueAction(event.id, event.version, item.id); if (result.ok) { applyBundle(result.data); showToast("Resource removed from the plan."); } else showToast(result.error); }
          finally { setBusy(false); }
        }}>Remove</button>
      </li>)}</ul>}
    <p className="pe-muted pe-small">Recheck current approval, availability, expertise and rights.</p>
    {event.plan.programme?.includes("Palestine House Program Library:") && <p role="status">Older resource notes remain in the programme. Review them manually before changing the schedule; their identities have not been inferred.</p>}
  </section>;
}

function SourceTag({ field }: { field: FactKey }) {
  const { event, save } = useWorkspace();
  const arabic = eventIsArabic(event);
  const source = event.fieldSources[field];
  const value = event[PROP[field]];
  if (source !== "conversation" || value === null || value === undefined) return null;
  return (
    <span className="pe-source">
      <span className="pe-tag">{arabic ? "من المحادثة" : "from chat"}</span>
      <button
        type="button"
        className="pe-link-button"
        onClick={() => void save({ [field]: value } as EventPatch)}
        aria-label={arabic ? `تأكيد ${FACT_LABELS_AR[field]}` : `Confirm ${FACT_LABELS[field].toLowerCase()}`}
      >
        <Check size={13} aria-hidden="true" /> {arabic ? "تأكيد" : "Confirm"}
      </button>
    </span>
  );
}

function FactField({ def }: { def: FieldDef }) {
  const arabic = eventIsArabic(useWorkspace().event);
  const field = useField(def.key);
  const id = `pe-f-${def.key}`;
  const common = {
    id,
    value: field.value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => field.set(e.target.value),
    onBlur: field.commit,
    className: "pe-input",
    "aria-invalid": field.error ? true : undefined,
    "aria-describedby": field.error ? `${id}-error` : undefined,
  };

  return (
    <div className={`pw-field pe-field${def.wide ? " pw-field--full" : ""}`}>
      <span className="pe-field-label">
        <label htmlFor={id}>{(arabic ? FACT_LABELS_AR : FACT_LABELS)[def.key]}</label>
        <SourceTag field={def.key} />
      </span>
      {def.type === "longtext" ? (
        <textarea {...common} dir="auto" rows={3} maxLength={LONG_LIMIT[def.key] ?? 1500} placeholder={arabic ? "لم يُحدد بعد" : "Not decided yet"} />
      ) : (
        <input
          {...common}
          dir={def.type === "text" ? "auto" : undefined}
          type={def.type === "number" ? "number" : def.type}
          inputMode={def.type === "number" ? "numeric" : undefined}
          maxLength={def.type === "text" ? TEXT_LIMIT[def.key] ?? 300 : undefined}
          placeholder={def.type === "text" ? (arabic ? "لم يُحدد بعد" : "Not decided yet") : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      )}
      {field.error && <p id={`${id}-error`} className="pe-field-error" role="alert">{field.error}</p>}
    </div>
  );
}

/* What the database accepts, so a long answer is never refused on save. */
const LONG_LIMIT: Partial<Record<FactKey, number>> = { description: 2000, accessibility: 1000 };
const TEXT_LIMIT: Partial<Record<FactKey, number>> = { title: 120, category: 80, timezone: 64, languages: 200 };

function StageField() {
  const field = useField("current_stage");
  return (
    <div className="pw-field pe-field">
      <label htmlFor="pe-f-stage">Current stage</label>
      <select
        id="pe-f-stage"
        className="pe-input"
        value={field.value}
        onChange={(e) => field.set(e.target.value)}
        onBlur={field.commit}
      >
        {STAGES.map((s) => (
          <option key={s.key} value={s.key}>
            {s.number}. {s.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function BudgetField() {
  const { event } = useWorkspace();
  const amount = useField("budget_amount");
  const currency = useField("currency");
  const perAttendee = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);

  return (
    <div className="pw-field pe-field">
      <span className="pe-field-label">
        <label htmlFor="pe-f-budget">{(eventIsArabic(event) ? FACT_LABELS_AR : FACT_LABELS).budget_amount}</label>
        <SourceTag field="budget_amount" />
      </span>
      <div className="pe-money">
        <input
          id="pe-f-budget"
          className="pe-input"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={amount.value}
          placeholder="Not decided yet"
          aria-invalid={amount.error ? true : undefined}
          onChange={(e) => amount.set(e.target.value)}
          onBlur={amount.commit}
        />
        <label className="pw-sr-only" htmlFor="pe-f-currency">
          Currency
        </label>
        <select
          id="pe-f-currency"
          className="pe-input pe-input--short"
          value={currency.value}
          onChange={(e) => currency.set(e.target.value)}
          onBlur={currency.commit}
        >
          <option value="">—</option>
          {[...new Set([...(currency.value ? [currency.value] : []), ...COMMON_CURRENCIES])].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      {perAttendee !== null && event.currency && <p className="pe-muted pe-small">{formatMoney(perAttendee, event.currency)} per attendee, for {event.expectedAttendance} guests.</p>}
      {amount.error && <p className="pe-field-error" role="alert">{amount.error}</p>}
    </div>
  );
}

function PlanSectionField({ section, wide }: { section: PlanSectionKey; wide?: boolean }) {
  const { event, queue } = useWorkspace();
  const field = useField(`plan.${section}`);
  const id = `pe-s-${section}`;
  const arabic = eventIsArabic(event);
  const label = (arabic ? SECTION_LABELS_AR : PLAN_SECTION_LABELS)[section];
  // Totals follow the numbers on screen, saved or not.
  const number = (path: string, saved: number | null) => (queue.has(path) ? Number(queue.value(path)) || null : saved);
  const shown = { ...event, budgetAmount: number("budget_amount", event.budgetAmount), currency: String(queue.value("currency") ?? "") || null,
    startTime: String(queue.value("start_time") ?? "") || null, endTime: String(queue.value("end_time") ?? "") || null };
  return (
    <div className={`pw-field pe-field${wide ? " pw-field--full" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <PeSectionEditor id={id} label={label} section={section} value={field.value} event={shown} arabic={arabic} onChange={field.set} onBlur={field.commit} />
      {field.error && <p className="pe-field-error" role="alert">{field.error}</p>}
    </div>
  );
}

function DecisionsCard() {
  const { event, save, decisionHistory, applyBundle } = useWorkspace();
  const { showToast } = usePwToast();
  const [text, setText] = React.useState("");
  const [transition, setTransition] = React.useState<PlanningEvent["decisions"][number] | null>(null);
  const [replacement, setReplacement] = React.useState("");
  const [attendance, setAttendance] = React.useState("");
  const [transitionVersion, setTransitionVersion] = React.useState(0);
  const [saving, setSaving] = React.useState(false);

  async function changeDecision(withdraw: boolean) {
    if (!transition) return;
    const guests = attendance.trim() ? Number(attendance) : null;
    setSaving(true);
    try {
      const confirmedText = guests === null ? replacement : `Expected attendance: ${guests} guests`;
      const result = await transitionDecisionAction(event.id, transitionVersion, transition.id, withdraw ? null : confirmedText, withdraw ? null : guests);
      if (result.ok) { applyBundle(result.data); setTransition(null); showToast(withdraw ? "Decision withdrawn." : "Decision updated and previous decision preserved."); }
      else showToast(result.error);
    } finally { setSaving(false); }
  }

  const update = (decisions: PlanningEvent["decisions"]) => void save({ decisions });

  return (
    <section className="pe-card" aria-labelledby="pe-dec-title">
      <h3 id="pe-dec-title" className="pe-card-title">
        Decisions
      </h3>
      {event.decisions.length === 0 && <p className="pe-muted pe-small">No decisions recorded yet.</p>}
      <ul className="pe-decisions">
        {event.decisions.map((d) => (
          <li key={d.id} className={`pe-decision pe-decision--${d.status}`}>
            <span className="pe-decision-status">{d.status === "confirmed" ? "Decided" : "Idea"}</span>
            <span className="pe-decision-text" dir="auto">
              {d.text}
            </span>
            <span className="pe-decision-actions">
              {d.status === "suggested" && (
                <button
                  type="button"
                  className="pe-link-button"
                  onClick={() =>
                    update(event.decisions.map((x) => (x.id === d.id ? { ...x, status: "confirmed" } : x)))
                  }
                >
                  <Check size={13} aria-hidden="true" /> {eventIsArabic(event) ? "تأكيد" : "Confirm"}
                </button>
              )}
              {d.status === "confirmed" && decisionHistory !== null && <button type="button" className="pe-link-button" onClick={() => { setTransition(d); setReplacement(""); setAttendance(""); setTransitionVersion(event.version); }}>Change or withdraw</button>}
              {d.status === "suggested" && <button
                type="button"
                className="pe-icon-button pe-icon-button--small"
                aria-label={`Remove “${d.text}”`}
                onClick={() => update(event.decisions.filter((x) => x.id !== d.id))}
              >
                <X size={14} aria-hidden="true" />
              </button>}
            </span>
          </li>
        ))}
      </ul>
      {decisionHistory === null && <p className="pe-muted pe-small">Decision history is unavailable. Confirmed decisions cannot be changed here until it is available.</p>}
      {!!decisionHistory?.length && <details><summary>Previous decisions</summary><ul>{decisionHistory.map((item) => <li key={item.id} dir="auto">{item.decision.text} — {item.disposition}</li>)}</ul></details>}
      <PeDialog open={transition !== null} onClose={() => { if (!saving) setTransition(null); }} title="Change or withdraw decision">
        <p>Current decision: {transition?.text}</p>
        <label htmlFor="pe-decision-replacement">Replacement decision</label>
        <textarea id="pe-decision-replacement" className="pe-input" dir="auto" maxLength={500} disabled={Boolean(attendance.trim())} value={replacement} onChange={(e) => setReplacement(e.target.value)} />
        <label htmlFor="pe-decision-attendance">Also update expected attendance (optional)</label>
        <input id="pe-decision-attendance" className="pe-input" type="number" inputMode="numeric" min={1} max={100000} value={attendance} onChange={(e) => setAttendance(e.target.value)} />
        <p>The previous decision stays in history. {attendance.trim() ? `Attendance will be saved as: Expected attendance: ${attendance} guests.` : "Enter attendance to save a standard attendance decision instead of replacement text."}</p>
        <div className="pe-dialog-actions">
          <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => setTransition(null)}>Cancel</button>
          <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => void changeDecision(true)}>Withdraw decision</button>
          <button type="button" className="pe-btn pe-btn--primary" disabled={saving || (attendance.trim() ? !Number.isInteger(Number(attendance)) || Number(attendance) < 1 || Number(attendance) > 100000 : !replacement.trim())} onClick={() => void changeDecision(false)}>Save change</button>
        </div>
      </PeDialog>
      <form
        className="pe-inline-add"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t || event.decisions.length >= 60) return;
          update([...event.decisions, { id: newClientId(), text: t.slice(0, 500), stage: event.currentStage, status: "confirmed" }]);
          setText("");
        }}
      >
        <label htmlFor="pe-add-decision" className="pw-sr-only">
          Add a decision
        </label>
        <input
          id="pe-add-decision"
          className="pe-input"
          dir="auto"
          value={text}
          maxLength={500}
          placeholder="Add a decision you've made"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="pe-btn pe-btn--secondary pe-btn--small" disabled={!text.trim()}>
          <Plus size={14} aria-hidden="true" /> Add
        </button>
      </form>
    </section>
  );
}

function QuestionsCard() {
  const { event, save } = useWorkspace();
  const [text, setText] = React.useState("");
  return (
    <section className="pe-card" aria-labelledby="pe-q-title">
      <h3 id="pe-q-title" className="pe-card-title">
        Open questions
      </h3>
      {event.openQuestions.length === 0 && <p className="pe-muted pe-small">No open questions.</p>}
      <ul className="pe-decisions">
        {event.openQuestions.map((q) => (
          <li key={q.id} className="pe-decision">
            <span className="pe-decision-text" dir="auto">
              {q.text}
            </span>
            <button
              type="button"
              className="pe-link-button"
              onClick={() => void save({ open_questions: event.openQuestions.filter((x) => x.id !== q.id) })}
            >
              <Check size={13} aria-hidden="true" /> Resolved
            </button>
          </li>
        ))}
      </ul>
      <form
        className="pe-inline-add"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t || event.openQuestions.length >= 12) return;
          void save({
            open_questions: [...event.openQuestions, { id: newClientId(), text: t.slice(0, 300), stage: event.currentStage }],
          });
          setText("");
        }}
      >
        <label htmlFor="pe-add-question" className="pw-sr-only">
          Add an open question
        </label>
        <input
          id="pe-add-question"
          className="pe-input"
          dir="auto"
          value={text}
          maxLength={300}
          placeholder="Add a question to come back to"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="pe-btn pe-btn--secondary pe-btn--small" disabled={!text.trim()}>
          <Plus size={14} aria-hidden="true" /> Add
        </button>
      </form>
    </section>
  );
}
