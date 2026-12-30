import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { isRtlText } from "@/lib/planning/format";
import { buildWordContent, planWordLanguage, type PlanLine } from "@/lib/planning/plan-word-content";
import { reviewItems } from "@/lib/planning/review";
import type { PendingPlanDraft, PlanningEvent, PlanningTask } from "@/lib/planning/types";
import { PePlanPrintActions } from "./pe-plan-print-actions";
import { PePlanTable } from "./pe-table";

/* The printable event plan (EP1). A Server Component in the Palestine House
   editorial register: the brand lockup, Spectral headings, olive rules. It
   draws the same content as the Word file, in the plan's own language, from
   saved data only. Print CSS (planning.css) hides the site header, footer and
   the action bar. */

const dir = (text: string) => (isRtlText(text) ? "rtl" : "ltr");

function Lines({ lines }: { lines: PlanLine[] }) {
  const groups: PlanLine[][] = [];
  for (const line of lines) {
    const last = groups.at(-1);
    if (last && line.mark && last[0].mark === line.mark) last.push(line);
    else groups.push([line]);
  }
  return groups.map((group, i) => (group[0].mark
    ? <ul key={i} className={group[0].mark === "bullet" ? undefined : `pe-doc-checklist${group[0].mark === "done" ? " is-done" : ""}`}>{group.map((l, j) => <li key={j} dir={dir(l.text)}>{l.text}</li>)}</ul>
    : <p key={i} dir={dir(group[0].text)} className={group[0].strong ? "pe-doc-strong" : undefined}>{group[0].text}</p>));
}

export function PePlanDocument({ event, tasks, drafts = [] }: { event: PlanningEvent; tasks: PlanningTask[]; drafts?: PendingPlanDraft[] }) {
  const language = planWordLanguage(event);
  const pending = reviewItems(event, drafts, tasks);
  const { t, summary, sections, date, status, provisional, notice } = buildWordContent(event, tasks, new Date(), language, pending);
  const arabic = language === "ar";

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

        <article className="pe-doc" lang={language} dir={arabic ? "rtl" : "ltr"} aria-labelledby="pe-doc-title">
          <header className="pe-doc-head">
            <Image
              src="/assets/logo/ph-logo-lockup.png"
              alt="Palestine House — Our Culture Embassy"
              width={150}
              height={70}
              className="pe-doc-logo"
            />
            <div className="pe-doc-meta">
              <span>{t.document}</span>
              <span>{status} · {t.issued} {date}</span>
            </div>
          </header>

          <h1 id="pe-doc-title" className="pe-doc-title" dir={dir(event.title)}>{event.title}</h1>
          {provisional && <p className="pe-doc-missing">{provisional}</p>}

          {notice && <section className="pe-doc-notice" role="note">
            <h2>{notice.title}</h2>
            <ul>{notice.lines.map((l) => <li key={l} dir={dir(l)}>{l}</li>)}</ul>
            <Link href={`/my-events/${event.id}`} className="pe-link-button pe-print-hide">{arabic ? "مراجعة التغييرات" : "Review these changes"}</Link>
          </section>}

          {summary.length > 0 && <dl className="pe-doc-cards">
            {summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}
          </dl>}

          {sections.map((s) => (
            <section key={s.label} className={`pe-doc-section${(s.table?.rows.length ?? 0) > 14 || s.lines.length > 12 ? " is-long" : ""}`}>
              <h2>{s.label}</h2>
              {s.table && <PePlanTable table={{ ...s.table, notes: [] }} caption={s.label} />}
              <Lines lines={s.lines} />
            </section>
          ))}

          <footer className="pe-doc-foot">{t.brand} · {t.document} · palestine-house.com</footer>
        </article>
      </div>
    </section>
  );
}
