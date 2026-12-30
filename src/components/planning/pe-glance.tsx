"use client";

import { nextStep } from "@/lib/planning/open-items";
import { eventIsArabic, usePendingReview } from "./pe-review";
import { useWorkspace } from "./pe-workspace-context";

/* The single most useful next step, worked out from what is saved now, so it
   cannot name something that is already settled (F7). */
export function PeNextStep() {
  const { event, tasks } = useWorkspace();
  const pendingReview = usePendingReview().count;
  const arabic = eventIsArabic(event);
  return (
    <div className="pe-modal-next" dir={arabic ? "rtl" : undefined}>
      <h3>{arabic ? "الخطوة التالية المقترحة" : "Next recommended step"}</h3>
      <p dir="auto">{nextStep(event, tasks, { arabic, pendingReview })}</p>
    </div>
  );
}
