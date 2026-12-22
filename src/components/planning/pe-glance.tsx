"use client";

import { Check, X } from "lucide-react";
import { nextSuggestedStages } from "@/lib/planning/memory";
import { FACT_LABELS, stageOf, type FactKey } from "@/lib/planning/stages";
import type { EventPatch, Proposal } from "@/lib/planning/types";
import { useWorkspace } from "./pe-workspace-context";

export function ProposalList() {
  const { event, save } = useWorkspace();
  if (event.proposals.length === 0) return null;

  const resolve = (p: Proposal, accept: boolean) => {
    const remaining = event.proposals.filter((x) => x.id !== p.id);
    const patch: EventPatch = { proposals: remaining };
    if (accept) {
      (patch as Record<string, unknown>)[p.field] =
        p.field === "expected_attendance" || p.field === "budget_amount" ? Number(p.value) : String(p.value);
    }
    void save(patch);
  };

  return (
    <section className="pe-proposals" aria-labelledby="pe-proposals-title">
      <h3 id="pe-proposals-title">Please check</h3>
      <ul>
        {event.proposals.map((p) => (
          <li key={p.id} className="pe-proposal">
            <p dir="auto">
              The conversation suggests <strong>{FACT_LABELS[p.field].toLowerCase()}</strong>: “{String(p.value)}”.
              You&apos;d set it yourself, so nothing has changed.
            </p>
            <div className="pe-proposal-actions">
              <button type="button" className="pe-btn pe-btn--primary pe-btn--small" onClick={() => resolve(p, true)}>
                <Check size={14} aria-hidden="true" /> Use this
              </button>
              <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => resolve(p, false)}>
                <X size={14} aria-hidden="true" /> Keep mine
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* The single most useful next step, from saved data only. */
export function recommendedAction(
  event: ReturnType<typeof useWorkspace>["event"],
  progress: ReturnType<typeof useWorkspace>["progress"],
): string {
  if (event.nextStep) return event.nextStep;
  const [next] = nextSuggestedStages(event, progress);
  if (!next) return "Everything in the plan has an answer. Review it, then mark the event as ready.";
  const sp = progress.stages.find((s) => s.key === next)!;
  const missing = sp.missing[0];
  const stage = stageOf(next);
  if (!missing) return `Finish the open tasks for ${stage.label.toLowerCase()}.`;
  if (missing.startsWith("plan.")) {
    return `Sketch the ${missing.slice(5).replace(/_/g, " ")} for ${stage.label.toLowerCase()}.`;
  }
  return `Decide the ${FACT_LABELS[missing as FactKey].toLowerCase()} (${stage.label.toLowerCase()}).`;
}
