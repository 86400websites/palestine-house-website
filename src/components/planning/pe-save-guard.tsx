"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { displayFact } from "@/lib/planning/open-items";
import { FACT_LABELS, PLAN_SECTION_LABELS, type FactKey, type PlanSectionKey } from "@/lib/planning/stages";
import { PeDialog } from "./pe-primitives";
import { useWorkspace } from "./pe-workspace-context";

/* What stands between an unsaved edit and losing it (F2): a choice when the
   same detail was changed in another window, and a save, or a question,
   before the page is left. */

function labelOf(path: string): string {
  if (path.startsWith("plan.")) return PLAN_SECTION_LABELS[path.slice(5) as PlanSectionKey] ?? "Plan section";
  return FACT_LABELS[path as FactKey] ?? ({ decisions: "Decisions", open_questions: "Open questions", current_stage: "Current stage" } as Record<string, string>)[path] ?? "Plan";
}

export function PeSaveIssues() {
  const { event, queue, edits } = useWorkspace();
  if (!edits.conflicts.length) return null;
  const show = (path: string, value: unknown) => {
    if (value === null || value === undefined || value === "") return "empty";
    if (typeof value === "object") return "a different list";
    const text = path.startsWith("plan.") || !(path in FACT_LABELS) ? String(value) : displayFact(path as FactKey, value as string | number, event.currency) ?? String(value);
    return text.length > 160 ? `${text.slice(0, 160)}…` : text;
  };
  return (
    <section className="pe-notice pe-notice--attention" role="alert" aria-label="Changes that need your choice">
      <h3><CircleAlert size={16} aria-hidden="true" /> Changed in another window too</h3>
      <ul>
        {edits.conflicts.map((c) => (
          <li key={c.path}>
            <p><strong>{labelOf(c.path)}</strong></p>
            <p dir="auto">Yours, not saved: {show(c.path, c.mine)}</p>
            <p dir="auto">Saved elsewhere: {show(c.path, c.theirs)}</p>
            <div className="pe-notice-actions">
              <button type="button" className="pe-btn pe-btn--primary pe-btn--small" onClick={() => queue.resolve(c.path, true)}>Save mine</button>
              <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => queue.resolve(c.path, false)}>Keep the saved one</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PeLeaveGuard() {
  const router = useRouter();
  const { queue, edits } = useWorkspace();
  const [leaving, setLeaving] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  // Closing or refreshing the tab.
  const unsaved = edits.unsaved > 0;
  React.useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => { void queue.flush(); e.preventDefault(); };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [queue, unsaved]);

  // Links inside the site: save first, then go.
  React.useEffect(() => {
    const follow = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !queue.state().unsaved) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.origin !== window.location.origin) return;
      if (link.pathname === window.location.pathname && link.hash) return;
      e.preventDefault();
      e.stopPropagation();
      const download = link.hasAttribute("download");
      const href = link.pathname + link.search + link.hash;
      void queue.flush().then((ok) => {
        if (!ok) setLeaving(href);
        else if (download) window.location.assign(href);
        else router.push(href);
      });
    };
    document.addEventListener("click", follow, true);
    return () => document.removeEventListener("click", follow, true);
  }, [queue, router]);

  return (
    <PeDialog open={leaving !== null} onClose={() => { if (!saving) setLeaving(null); }} title="Some changes aren’t saved yet">
      <p>{edits.conflicts.length ? "A detail was also changed in another window. Stay here to choose which version to keep." : Object.values(edits.invalid)[0] ?? "Your changes are still here. Try saving again before you leave."}</p>
      <div className="pe-dialog-actions">
        <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => {
          const href = leaving;
          queue.discard();
          setLeaving(null);
          if (href) router.push(href);
        }}>Leave without saving</button>
        <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => setLeaving(null)}>Stay here</button>
        <button type="button" className="pe-btn pe-btn--primary" disabled={saving} onClick={async () => {
          setSaving(true);
          const ok = await queue.retry();
          setSaving(false);
          if (ok && leaving) { const href = leaving; setLeaving(null); router.push(href); }
        }}>{saving ? "Saving…" : "Save and continue"}</button>
      </div>
    </PeDialog>
  );
}
