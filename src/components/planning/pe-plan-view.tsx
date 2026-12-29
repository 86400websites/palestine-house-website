"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Copy, Download, Plus, Printer, Trash2, X } from "lucide-react";
import { COMMON_CURRENCIES } from "@/lib/planning/guided";
import { removeCatalogueAction, transitionDecisionAction } from "@/lib/planning/actions";
import { analyseBudget, analyseSchedule, budgetPerAttendee, scheduleWarning } from "@/lib/planning/calculations";
import { formatMoney } from "@/lib/planning/format";
import { buildPlanText, planFileName } from "@/lib/planning/plan-text";
import {
  FACT_LABELS,
  PLAN_SECTION_KEYS,
  PLAN_SECTION_LABELS,
  STAGES,
  type FactKey,
  type PlanSectionKey,
  type StageKey,
} from "@/lib/planning/stages";
import type { EventBundle, EventPatch, PlanningEvent } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useDraft, useWorkspace, WorkspaceProvider } from "./pe-workspace-context";
import { ProposalList } from "./pe-glance";
import { DeleteDialog } from "./pe-events-list";
import { newClientId, PeDialog, PeSaveStatus } from "./pe-primitives";

/* Event Plan (EP1): the structured plan, editable independently from the
   conversation. Fields save on blur (and plan sections after a pause), each
   save confirmed by the database before "Saved" shows. A fact picked up from
   the chat is marked, with a one-click Confirm that makes it the partner's
   own (after which the assistant can only propose changes to it). */

type FieldDef = { key: FactKey; type: "text" | "longtext" | "number" | "date" | "time"; wide?: boolean };

export function PePlanEditor({ initial }: { initial: EventBundle }) {
  const router = useRouter();
  return (
    <section className="pe-page pe-plan-editor">
      <div className="pw-container">
        <Link href={`/my-events/${initial.event.id}`} className="pe-back"><ArrowLeft size={16} aria-hidden="true" /> Back to conversation</Link>
        <WorkspaceProvider initial={initial} ai={{ available: false, reason: "disabled" }}>
          <PePlanView onDeleted={() => router.push("/my-events")} />
        </WorkspaceProvider>
      </div>
    </section>
  );
}

const DETAIL_GROUPS: { title: string; fields: FieldDef[] }[] = [
  {
    title: "Event overview",
    fields: [
      { key: "title", type: "text", wide: true },
      { key: "category", type: "text" },
      { key: "description", type: "longtext", wide: true },
      { key: "purpose", type: "longtext", wide: true },
    ],
  },
  {
    title: "Audience",
    fields: [
      { key: "audience", type: "longtext", wide: true },
      { key: "expected_attendance", type: "number" },
      { key: "languages", type: "text" },
      { key: "accessibility", type: "longtext", wide: true },
    ],
  },
  {
    title: "Date and location",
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
          <PeSaveStatus state={saveState} compact />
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

      <div className="pe-plan-narrow-only">
        <ProposalList />
      </div>

      {DETAIL_GROUPS.map((group) => (
        <fieldset key={group.title} className="pe-card">
          <legend className="pe-card-title">{group.title}</legend>
          <div className="pe-field-grid">
            {group.fields.map((f) => (
              <FactField key={f.key} def={f} />
            ))}
            {group.title === "Event overview" && <StageField />}
          </div>
        </fieldset>
      ))}

      <fieldset className="pe-card">
        <legend className="pe-card-title">Budget</legend>
        <div className="pe-field-grid">
          <BudgetField />
          <PlanSectionField section="budget_breakdown" wide />
        </div>
      </fieldset>

      <fieldset className="pe-card">
        <legend className="pe-card-title">Plan sections</legend>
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
  const source = event.fieldSources[field];
  const value = event[PROP[field]];
  if (source !== "conversation" || value === null || value === undefined) return null;
  return (
    <span className="pe-source">
      <span className="pe-tag">from chat</span>
      <button
        type="button"
        className="pe-link-button"
        onClick={() => void save({ [field]: value } as EventPatch)}
        aria-label={`Confirm ${FACT_LABELS[field].toLowerCase()}`}
      >
        <Check size={13} aria-hidden="true" /> Confirm
      </button>
    </span>
  );
}

function FactField({ def }: { def: FieldDef }) {
  const { event, save } = useWorkspace();
  const saved = event[PROP[def.key]];
  const savedStr = saved === null || saved === undefined ? "" : String(saved);
  const [draft, setDraft, dirty, clean] = useDraft(savedStr);
  const id = `pe-f-${def.key}`;

  async function commit() {
    if (!dirty) return;
    const v = draft.trim();
    if (v === savedStr.trim()) return clean();
    if (def.key === "title" && !v) {
      setDraft(savedStr);
      return clean();
    }
    let value: string | number | null = v === "" ? null : v;
    if (def.type === "number" && v !== "") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 100000) return;
      value = n;
    }
    const ok = await save({ [def.key]: value } as EventPatch);
    if (ok) clean();
  }

  const common = {
    id,
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
    onBlur: () => void commit(),
    className: "pe-input",
  };

  return (
    <div className={`pw-field pe-field${def.wide ? " pw-field--full" : ""}`}>
      <span className="pe-field-label">
        <label htmlFor={id}>{FACT_LABELS[def.key]}</label>
        <SourceTag field={def.key} />
      </span>
      {def.type === "longtext" ? (
        <textarea {...common} dir="auto" rows={3} maxLength={2000} placeholder="Not decided yet" />
      ) : (
        <input
          {...common}
          dir={def.type === "text" ? "auto" : undefined}
          type={def.type === "number" ? "number" : def.type}
          inputMode={def.type === "number" ? "numeric" : undefined}
          maxLength={def.type === "text" ? (def.key === "title" ? 120 : 300) : undefined}
          placeholder={def.type === "text" ? "Not decided yet" : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      )}
    </div>
  );
}

function StageField() {
  const { event, save, setEvent, reload } = useWorkspace();
  return (
    <div className="pw-field pe-field">
      <label htmlFor="pe-f-stage">Current stage</label>
      <select
        id="pe-f-stage"
        className="pe-input"
        value={event.currentStage}
        onChange={async (e) => {
          const stage = e.target.value as StageKey;
          setEvent({ ...event, currentStage: stage });
          if (!(await save({ current_stage: stage }))) await reload();
        }}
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
  const { event, save } = useWorkspace();
  const perAttendee = budgetPerAttendee(event.budgetAmount, event.expectedAttendance);
  const savedAmount = event.budgetAmount === null ? "" : String(event.budgetAmount);
  const [amount, setAmount, dirty, clean] = useDraft(savedAmount);

  async function commitAmount() {
    if (!dirty) return;
    if (amount.trim() === savedAmount) return clean();
    const n = amount.trim() === "" ? null : Number(amount);
    if (n !== null && (!Number.isFinite(n) || n < 0)) return;
    const patch: EventPatch = { budget_amount: n };
    if (await save(patch)) clean();
  }

  return (
    <div className="pw-field pe-field">
      <span className="pe-field-label">
        <label htmlFor="pe-f-budget">{FACT_LABELS.budget_amount}</label>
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
          value={amount}
          placeholder="Not decided yet"
          onChange={(e) => setAmount(e.target.value)}
          onBlur={() => void commitAmount()}
        />
        <label className="pw-sr-only" htmlFor="pe-f-currency">
          Currency
        </label>
        <select
          id="pe-f-currency"
          className="pe-input pe-input--short"
          value={event.currency ?? ""}
          onChange={(e) => void save({ currency: e.target.value || null })}
        >
          <option value="">—</option>
          {[...new Set([...(event.currency ? [event.currency] : []), ...COMMON_CURRENCIES])].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      {perAttendee !== null && event.currency && <p>Total budget per attendee: {formatMoney(perAttendee, event.currency)}.</p>}
    </div>
  );
}

function PlanSectionField({ section, wide }: { section: PlanSectionKey; wide?: boolean }) {
  const { event, save } = useWorkspace();
  const saved = event.plan[section] ?? "";
  const [draft, setDraft, dirty, clean] = useDraft(saved);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = `pe-s-${section}`;
  const budget = section === "budget_breakdown" ? analyseBudget(draft, event.currency, event.budgetAmount) : null;

  const commit = React.useCallback(
    async (text: string) => {
      if (timer.current) clearTimeout(timer.current);
      if (text === saved) return clean();
      const ok = await save({ plan: { [section]: text.trim() === "" ? null : text } });
      if (ok) clean();
    },
    [clean, save, saved, section],
  );

  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <div className={`pw-field pe-field${wide ? " pw-field--full" : ""}`}>
      <label htmlFor={id}>{PLAN_SECTION_LABELS[section]}</label>
      <textarea
        id={id}
        className="pe-input"
        dir="auto"
        rows={4}
        maxLength={6000}
        value={draft}
        placeholder="Not decided yet"
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void commit(v), 1500);
        }}
        onBlur={() => {
          if (dirty) void commit(draft);
        }}
      />
      {(section === "event_day" || (section === "programme" && !event.plan.event_day?.trim())) && scheduleWarning(analyseSchedule(draft, event.startTime, event.endTime)) && <p role="status">{scheduleWarning(analyseSchedule(draft, event.startTime, event.endTime))}</p>}
      {budget && <p role="status">Total listed costs: {formatMoney(budget.total, event.currency)}{budget.estimated ? " (includes estimates)" : ""}. {budget.remaining !== null ? `Remaining balance: ${formatMoney(budget.remaining, event.currency)}. ` : ""}Unknown costs are not included.</p>}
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
                  <Check size={13} aria-hidden="true" /> Confirm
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
