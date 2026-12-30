"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { setEventStatusAction } from "@/lib/planning/actions";
import { COMMON_CURRENCIES } from "@/lib/planning/guided";
import { stageOf } from "@/lib/planning/stages";
import { STATUS_LABELS, type EventPatch, type EventStatus } from "@/lib/planning/types";
import { PeNextStep } from "./pe-glance";
import { PeReviewCard } from "./pe-review";
import { PeSaveIssues } from "./pe-save-guard";
import { PeDialog } from "./pe-primitives";
import { useWorkspace } from "./pe-workspace-context";

export function PeEventDetails({ open, onClose, onTasks }: {
  open: boolean;
  onClose: () => void;
  onTasks: () => void;
}) {
  const { event, tasks, save, reload, queue } = useWorkspace();
  const [patch, setPatch] = React.useState<EventPatch>({});
  const [status, setStatus] = React.useState<EventStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const purposeId = React.useId();
  const dirty = Object.keys(patch).length > 0 || status !== null;
  const confirmed = event.decisions.filter((decision) => decision.status === "confirmed");
  const upcoming = tasks.filter((task) => task.status === "todo");
  const currency = patch.currency ?? event.currency ?? "";
  const planHref = `/my-events/${event.id}/plan?edit=1`;

  function change<K extends keyof EventPatch>(key: K, value: EventPatch[K], saved: EventPatch[K]) {
    setPatch((previous) => {
      const next = { ...previous };
      if (value === saved) delete next[key];
      else next[key] = value;
      return next;
    });
    setError(null);
  }

  function cancel() {
    if (error) queue.discard();
    setPatch({});
    setStatus(null);
    setError(null);
    onClose();
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      if (Object.keys(patch).length > 0) {
        if (!await save(patch)) {
          // The edits stay in the save queue, which shows what each one needs.
          const { conflicts, invalid, failed } = queue.state();
          setError(conflicts.length ? "A detail was also changed in another window. Choose which version to keep below."
            : Object.values(invalid)[0] ?? failed ?? "The details couldn’t be saved. Your changes are kept here. Try again.");
          return;
        }
        setPatch({});
      }
      if (status && status !== event.status) {
        const result = await setEventStatusAction(event.id, status);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        await reload();
      }
      setStatus(null);
      onClose();
    });
  }

  return (
    <PeDialog open={open} onClose={pending ? () => {} : onClose} title="Event Details">
      {open && <>
        <form className="pe-details-form" onSubmit={submit}>
          <fieldset disabled={pending} className="pe-details-grid">
            <label className="pe-details-wide">Event title
              <input className="pe-input" dir="auto" required maxLength={120} value={patch.title ?? event.title}
                onChange={(e) => change("title", e.target.value, event.title)} />
            </label>
            <label>Status
              <select className="pe-input" value={status ?? event.status}
                onChange={(e) => setStatus(e.target.value === event.status ? null : e.target.value as EventStatus)}>
                {(Object.keys(STATUS_LABELS) as EventStatus[]).map((key) => <option key={key} value={key}>{STATUS_LABELS[key]}</option>)}
              </select>
            </label>
            <label>Date
              <input className="pe-input" type="date" value={patch.event_date ?? (patch.event_date === null ? "" : event.eventDate ?? "")}
                onChange={(e) => change("event_date", e.target.value || null, event.eventDate)} />
            </label>
            <label>Location
              <input className="pe-input" dir="auto" placeholder="Add a city or area" maxLength={300}
                value={patch.location ?? event.location ?? ""} onChange={(e) => change("location", e.target.value, event.location ?? "")} />
            </label>
            <label>Expected attendance
              <input className="pe-input" type="number" min="1" max="100000" placeholder="Guests"
                value={patch.expected_attendance === null ? "" : patch.expected_attendance ?? event.expectedAttendance ?? ""}
                onChange={(e) => change("expected_attendance", e.target.value === "" ? null : Number(e.target.value), event.expectedAttendance)} />
            </label>
            <label>Budget
              <input className="pe-input" type="number" min="0" max="9999999999" step="0.01" placeholder="Amount"
                value={patch.budget_amount === null ? "" : patch.budget_amount ?? event.budgetAmount ?? ""}
                onChange={(e) => change("budget_amount", e.target.value === "" ? null : Number(e.target.value), event.budgetAmount)} />
            </label>
            <label>Currency
              <select className="pe-input" value={currency} onChange={(e) => change("currency", e.target.value, event.currency ?? "")}>
                <option value="">Select currency</option>
                {[...new Set([...COMMON_CURRENCIES, event.currency].filter(Boolean))].map((code) =>
                  <option key={code} value={code ?? undefined}>{code}</option>)}
              </select>
            </label>
            <div className="pe-details-wide pe-details-field">
              <label htmlFor={purposeId}>Purpose</label>
              <textarea id={purposeId} className="pe-input" dir="auto" rows={2} placeholder="What would you like this gathering to achieve?"
                maxLength={1500} value={patch.purpose ?? event.purpose ?? ""} onChange={(e) => change("purpose", e.target.value, event.purpose ?? "")} />
            </div>
            <details className="pe-details-wide pe-disclosure">
              <summary>Venue and time</summary>
              <div className="pe-details-grid">
                <label className="pe-details-wide">Venue
                  <input className="pe-input" dir="auto" maxLength={300} placeholder="Add a venue" value={patch.venue ?? event.venue ?? ""}
                    onChange={(e) => change("venue", e.target.value, event.venue ?? "")} />
                </label>
                <label>Start time
                  <input className="pe-input" type="time" value={patch.start_time === null ? "" : patch.start_time ?? event.startTime ?? ""}
                    onChange={(e) => change("start_time", e.target.value || null, event.startTime)} />
                </label>
                <label>End time
                  <input className="pe-input" type="time" value={patch.end_time === null ? "" : patch.end_time ?? event.endTime ?? ""}
                    onChange={(e) => change("end_time", e.target.value || null, event.endTime)} />
                </label>
              </div>
            </details>
          </fieldset>
          {error && <p className="pe-form-error" role="alert">{error}</p>}
          <div className="pe-dialog-actions">
            <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" disabled={pending} onClick={cancel}>Cancel</button>
            <button type="submit" className="pe-btn pe-btn--primary pe-btn--small" disabled={!dirty || pending}>{pending ? "Saving…" : "Save changes"}</button>
          </div>
        </form>

        <PeSaveIssues />
        <PeReviewCard />
        <PeNextStep />
        <details className="pe-disclosure">
          <summary>Confirmed decisions <small>{confirmed.length}</small></summary>
          {confirmed.length ? <ul>{confirmed.map((decision) => <li key={decision.id} dir="auto">{decision.text}</li>)}</ul>
            : <p>Confirmed decisions will appear here.</p>}
        </details>
        <details className="pe-disclosure">
          <summary>Upcoming tasks <small>{upcoming.length}</small></summary>
          {upcoming.length ? <ul>{upcoming.map((task) => <li key={task.id} dir="auto">{task.title}</li>)}</ul> : <p>No open tasks.</p>}
          <button type="button" className="pe-link-button" onClick={onTasks}>Manage tasks <ArrowRight size={14} aria-hidden="true" /></button>
        </details>
        <details className="pe-disclosure">
          <summary>Planning resources</summary>
          <ul>{stageOf(event.currentStage).resources.map((resource) => <li key={resource.href}><Link href={resource.href}>{resource.title}</Link></li>)}</ul>
        </details>
        {event.openQuestions.length > 0 && <details className="pe-disclosure">
          <summary>Open questions <small>{event.openQuestions.length}</small></summary>
          <ul>{event.openQuestions.map((question) => <li key={question.id} dir="auto">{question.text}</li>)}</ul>
        </details>}
        {!dirty && <Link href={planHref} className="pe-link-button pe-full-plan-link">Edit the full event plan <ArrowRight size={14} aria-hidden="true" /></Link>}
      </>}
    </PeDialog>
  );
}
