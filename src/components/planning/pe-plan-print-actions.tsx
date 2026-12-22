"use client";

import { Copy, Download, Printer } from "lucide-react";
import Link from "next/link";
import { buildPlanText, planFileName } from "@/lib/planning/plan-text";
import type { PlanningEvent, PlanningTask } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";

/* Print / Save as PDF (the browser's own dialog), Copy and .txt download for
   the printable plan (EP1). */

export function PePlanPrintActions({ event, tasks, printHref }: { event: PlanningEvent; tasks: PlanningTask[]; printHref?: string }) {
  const { showToast } = usePwToast();
  return (
    <div className="pe-plan-actions">
      <button
        type="button"
        className="pe-btn pe-btn--secondary pe-btn--small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(buildPlanText(event, tasks));
            showToast("Event plan copied.");
          } catch {
            showToast("Copying isn't available here — use Download instead.");
          }
        }}
      >
        <Copy size={14} aria-hidden="true" /> Copy
      </button>
      <button
        type="button"
        className="pe-btn pe-btn--secondary pe-btn--small"
        onClick={() => {
          const url = URL.createObjectURL(new Blob([buildPlanText(event, tasks)], { type: "text/plain;charset=utf-8" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = planFileName(event.title);
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}
      >
        <Download size={14} aria-hidden="true" /> Download .txt
      </button>
      <a
        className="pe-btn pe-btn--secondary pe-btn--small"
        href={`/api/planning/${event.id}/word`}
        download
      >
        <Download size={14} aria-hidden="true" /> Download Word (.docx)
      </a>
      {printHref ? <Link href={printHref} className="pe-btn pe-btn--primary pe-btn--small">
        <Printer size={14} aria-hidden="true" /> Print / Save as PDF
      </Link> : <button type="button" className="pe-btn pe-btn--primary pe-btn--small" onClick={() => window.print()}>
        <Printer size={14} aria-hidden="true" /> Print or save as PDF
      </button>}
    </div>
  );
}
