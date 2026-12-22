import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { formatEventDate, formatMoney, formatTimeRange } from "@/lib/planning/format";
import { PLAN_SECTION_LABELS, stageOf, type PlanSectionKey } from "@/lib/planning/stages";
import { STATUS_LABELS, type PlanningEvent, type PlanningTask } from "@/lib/planning/types";
import { PePlanPrintActions } from "./pe-plan-print-actions";

/* The printable event plan (EP1). A Server Component in the Palestine House
   editorial register: the brand lockup, Spectral headings, olive rules.
   Every missing value reads "Not decided yet" — nothing is filled in. Print
   CSS (planning.css) hides the site header, footer and the action bar. */

function Value({ children }: { children: React.ReactNode }) {
  const empty = children === null || children === undefined || children === "";
  return <dd dir="auto">{empty ? <span className="pe-doc-missing">Not decided yet</span> : children}</dd>;
}

function Section({ event, k }: { event: PlanningEvent; k: PlanSectionKey }) {
  const text = (event.plan[k] ?? "").trim();
  return (
    <section className="pe-doc-section">
      <h2>{PLAN_SECTION_LABELS[k]}</h2>
      {text ? (
        <p className="pe-doc-pre" dir="auto">
          {text}
        </p>
      ) : (
        <p className="pe-doc-missing">Not decided yet</p>
      )}
    </section>
  );
}

export function PePlanDocument({ event, tasks }: { event: PlanningEvent; tasks: PlanningTask[] }) {
  const open = tasks.filter((t) => t.status === "todo");
  const done = tasks.filter((t) => t.status === "done");
  const confirmed = event.decisions.filter((d) => d.status === "confirmed");
  const ideas = event.decisions.filter((d) => d.status === "suggested");
  const prepared = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(new Date());

  return (
    <section className="pe-doc-page">
      <div className="pw-container">
        <div className="pe-doc-toolbar">
          <Link href={`/my-events/${event.id}`} className="pe-back">
            <ArrowLeft size={16} aria-hidden="true" />
            Back to conversation
          </Link>
          <Link href={`/my-events/${event.id}/plan?edit=1`} className="pe-link-button pe-print-hide">Edit event plan</Link>
          <PePlanPrintActions event={event} tasks={tasks} />
        </div>

        <article className="pe-doc" aria-labelledby="pe-doc-title">
          <header className="pe-doc-head">
            <Image
              src="/assets/logo/ph-logo-lockup.png"
              alt="Palestine House — Our Culture Embassy"
              width={150}
              height={70}
              className="pe-doc-logo"
            />
            <div className="pe-doc-meta">
              <span>Event plan</span>
              <span>
                {STATUS_LABELS[event.status]} · Prepared {prepared}
              </span>
            </div>
          </header>

          <h1 id="pe-doc-title" className="pe-doc-title" dir="auto">
            {event.title}
          </h1>
          {event.titleIsProvisional && <p className="pe-doc-missing">Working title — not confirmed yet</p>}

          <section className="pe-doc-section">
            <h2>Event overview</h2>
            <dl className="pe-doc-dl">
              <dt>Type of event</dt>
              <Value>{event.category}</Value>
              <dt>Description</dt>
              <Value>{event.description}</Value>
              <dt>Current stage</dt>
              <Value>{stageOf(event.currentStage).label}</Value>
            </dl>
          </section>

          <section className="pe-doc-section">
            <h2>Purpose</h2>
            {event.purpose ? <p dir="auto">{event.purpose}</p> : <p className="pe-doc-missing">Not decided yet</p>}
          </section>

          <section className="pe-doc-section">
            <h2>Audience</h2>
            <dl className="pe-doc-dl">
              <dt>Who it is for</dt>
              <Value>{event.audience}</Value>
              <dt>Expected attendance</dt>
              <Value>{event.expectedAttendance ? `${event.expectedAttendance} guests` : null}</Value>
              <dt>Languages</dt>
              <Value>{event.languages}</Value>
              <dt>Accessibility</dt>
              <Value>{event.accessibility}</Value>
            </dl>
          </section>

          <section className="pe-doc-section">
            <h2>Date and location</h2>
            <dl className="pe-doc-dl">
              <dt>Date</dt>
              <Value>{formatEventDate(event.eventDate)}</Value>
              <dt>Time</dt>
              <Value>
                {formatTimeRange(event.startTime, event.endTime)}
                {event.timezone ? ` (${event.timezone})` : ""}
              </Value>
              <dt>Venue</dt>
              <Value>{event.venue}</Value>
              <dt>Location</dt>
              <Value>{event.location}</Value>
            </dl>
          </section>

          <section className="pe-doc-section">
            <h2>Budget</h2>
            <dl className="pe-doc-dl">
              <dt>Total budget</dt>
              <Value>{formatMoney(event.budgetAmount, event.currency)}</Value>
            </dl>
            <h3>Budget breakdown</h3>
            {(event.plan.budget_breakdown ?? "").trim() ? (
              <p className="pe-doc-pre" dir="auto">
                {event.plan.budget_breakdown}
              </p>
            ) : (
              <p className="pe-doc-missing">Not decided yet</p>
            )}
          </section>

          {(["logistics", "team", "programme", "promotion", "event_day"] as const).map((k) => (
            <Section key={k} event={event} k={k} />
          ))}

          <section className="pe-doc-section">
            <h2>Outstanding tasks</h2>
            {open.length === 0 ? (
              <p className="pe-doc-missing">None yet</p>
            ) : (
              <ul className="pe-doc-checklist">
                {open.map((t) => (
                  <li key={t.id} dir="auto">
                    {t.title}
                    {t.dueDate ? ` — by ${formatEventDate(t.dueDate)}` : ""}
                  </li>
                ))}
              </ul>
            )}
            {done.length > 0 && (
              <>
                <h3>Done</h3>
                <ul className="pe-doc-checklist is-done">
                  {done.map((t) => (
                    <li key={t.id} dir="auto">
                      {t.title}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="pe-doc-section">
            <h2>Confirmed decisions</h2>
            {confirmed.length === 0 ? (
              <p className="pe-doc-missing">None yet</p>
            ) : (
              <ul>
                {confirmed.map((d) => (
                  <li key={d.id} dir="auto">
                    {d.text}
                  </li>
                ))}
              </ul>
            )}
            {ideas.length > 0 && (
              <>
                <h3>Ideas under consideration (not decided)</h3>
                <ul>
                  {ideas.map((d) => (
                    <li key={d.id} dir="auto">
                      {d.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {event.openQuestions.length > 0 && (
            <section className="pe-doc-section">
              <h2>Open questions</h2>
              <ul>
                {event.openQuestions.map((q) => (
                  <li key={q.id} dir="auto">
                    {q.text}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Section event={event} k="evaluation" />
          {(event.plan.notes ?? "").trim() && <Section event={event} k="notes" />}

          <footer className="pe-doc-foot">Palestine House · Private event plan · palestine-house.com</footer>
        </article>
      </div>
    </section>
  );
}
