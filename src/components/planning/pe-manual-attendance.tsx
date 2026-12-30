"use client";

import * as React from "react";
import { applyReviewAction } from "@/lib/planning/actions";
import { reconciledFieldPatch } from "@/lib/planning/review";
import { attendanceMentions } from "@/lib/planning/reconcile";
import { FACT_LABELS } from "@/lib/planning/stages";
import { FACT_LABELS_AR } from "@/lib/planning/open-items";
import { eventIsArabic } from "./pe-review";
import { newClientId, PeDialog } from "./pe-primitives";
import { useWorkspace } from "./pe-workspace-context";

export function ManualAttendanceField() {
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

