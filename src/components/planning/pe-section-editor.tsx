"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus, Table2, Trash2 } from "lucide-react";
import { analyseSchedule } from "@/lib/planning/calculations";
import { parseBudget, parseProgramme, sectionTable, serialiseBudget, serialiseProgramme, type BudgetRow, type ProgrammeRow } from "@/lib/planning/plan-tables";
import type { PlanSectionKey } from "@/lib/planning/stages";
import type { PlanningEvent } from "@/lib/planning/types";

/* Editing a programme or a budget as rows (F12). The stored text is written
   by plan-tables.ts; nobody has to type or see its separators. Sections in
   prose keep an ordinary text box, with an offer to start a table. */

type Props = {
  section: PlanSectionKey;
  value: string;
  event: Pick<PlanningEvent, "startTime" | "endTime" | "currency" | "budgetAmount">;
  onChange: (text: string) => void;
  onBlur?: () => void;
  arabic?: boolean;
  id?: string;
  label?: string;
};

export function PeSectionEditor(props: Props) {
  const { section, value, onChange, onBlur, arabic = false, id, label } = props;
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const timed = section === "programme" || section === "event_day";
  const table = timed ? parseProgramme(value) !== null : section === "budget_breakdown" ? parseBudget(value) !== null : false;
  const empty = !value.trim();
  const [forced, setForced] = React.useState(empty && section !== "event_day");
  if (timed && (table || (forced && empty))) return <ProgrammeRows {...props} />;
  if (section === "budget_breakdown" && (table || (forced && empty))) return <BudgetRows {...props} />;
  return (
    <div className="pe-section-editor">
      <textarea id={id} aria-label={id ? undefined : label} className="pe-input" dir="auto" rows={4} maxLength={6000} value={value} placeholder={t("Not decided yet", "لم يُحدد بعد")}
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
      {(timed || section === "budget_breakdown") && (
        <button type="button" className="pe-link-button" onClick={() => {
          setForced(true);
          if (empty) return;
          const lines = value.split(/\r?\n/).map((l) => l.replace(/^\s*[-*•]\s+/, "").replace(/\|/g, " ").trim()).filter(Boolean);
          onChange(timed ? serialiseProgramme(lines.map((l) => ({ label: l, minutes: null, start: null, end: null }))) : serialiseBudget(lines.map((l) => ({ label: l, amount: "", status: "estimate" as const }))));
        }}><Table2 size={14} aria-hidden="true" /> {t("Use a table", "استخدام جدول")}</button>
      )}
    </div>
  );
}

/* Rows being typed can be incomplete, so they are kept here and only replaced
   when the text changes from outside. */
function useRows<T>(value: string, read: (text: string) => T[] | null, write: (rows: T[]) => string, blank: T, onChange: (text: string) => void) {
  const [rows, setRows] = React.useState<T[]>(() => read(value) ?? [blank]);
  const written = React.useRef(value);
  if (value.trim() !== written.current.trim()) {
    written.current = value;
    setRows(read(value) ?? [blank]);
  }
  const update = (next: T[]) => {
    setRows(next);
    written.current = write(next);
    onChange(written.current);
  };
  return {
    rows,
    set: (i: number, change: Partial<T>) => update(rows.map((r, j) => (j === i ? { ...r, ...change } : r))),
    add: () => setRows([...rows, blank]),
    remove: (i: number) => update(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank]),
    move: (i: number, by: number) => { const next = [...rows]; [next[i], next[i + by]] = [next[i + by], next[i]]; update(next); },
  };
}

function RowTools({ index, count, name, arabic, onMove, onRemove }: { index: number; count: number; name: string; arabic: boolean; onMove?: (by: number) => void; onRemove: () => void }) {
  const t = (en: string, ar: string) => (arabic ? ar : en);
  return (
    <span className="pe-row-tools">
      {onMove && <>
        <button type="button" className="pe-icon-button" disabled={index === 0} aria-label={t(`Move “${name}” up`, `نقل «${name}» لأعلى`)} onClick={() => onMove(-1)}><ArrowUp size={16} aria-hidden="true" /></button>
        <button type="button" className="pe-icon-button" disabled={index === count - 1} aria-label={t(`Move “${name}” down`, `نقل «${name}» لأسفل`)} onClick={() => onMove(1)}><ArrowDown size={16} aria-hidden="true" /></button>
      </>}
      <button type="button" className="pe-icon-button" aria-label={t(`Remove “${name}”`, `حذف «${name}»`)} onClick={onRemove}><Trash2 size={16} aria-hidden="true" /></button>
    </span>
  );
}

function Summary({ section, value, event, arabic }: Pick<Props, "section" | "value" | "event"> & { arabic: boolean }) {
  const table = sectionTable(section, value, event, arabic);
  if (!table) return null;
  return (
    <div className="pe-rows-summary" role="status">
      {(table.totals ?? []).map((r) => { const cells = r.filter(Boolean); return <p key={cells[0]}><span>{cells[0]}</span> <strong>{cells[1]}</strong></p>; })}
      {table.notes.map((n) => <p key={n} className={table.attention ? "is-attention" : "pe-muted"}>{n}</p>)}
    </div>
  );
}

const BLANK_ACTIVITY: ProgrammeRow = { label: "", minutes: null, start: null, end: null };
const BLANK_COST: BudgetRow = { label: "", amount: "", status: "estimate" };

function ProgrammeRows({ section, value, event, onChange, onBlur, arabic = false, label }: Props) {
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const { rows, set, add, remove, move } = useRows(value, parseProgramme, serialiseProgramme, BLANK_ACTIVITY, onChange);
  const slots = rows.some((r) => r.start !== null || r.end !== null);
  const times = slots ? null : analyseSchedule(value, event.startTime, event.endTime);
  return (
    <div className="pe-rows" role="group" aria-label={label ?? t("Programme", "البرنامج")} onBlur={onBlur}>
      <ol>
        {rows.map((r, i) => {
          const at = times?.kind === "structured" && rows.length === times.rows.length ? times.rows[i] : null;
          const name = r.label || t(`row ${i + 1}`, `البند ${i + 1}`);
          return (
            <li key={i} className={`pe-row${slots ? " pe-row--slots" : ""}`}>
              {slots ? <>
                <label>{t("Start", "البداية")}<input className="pe-input" type="time" value={r.start ?? ""} onChange={(e) => set(i, { start: e.target.value })} /></label>
                <label>{t("End", "النهاية")}<input className="pe-input" type="time" value={r.end ?? ""} onChange={(e) => set(i, { end: e.target.value })} /></label>
              </> : <span className="pe-row-time">{at?.start ? `${at.start}–${at.end}` : t("Time not set", "الوقت غير محدد")}</span>}
              <label className="pe-row-main">{t("Activity", "النشاط")}<input className="pe-input" dir="auto" maxLength={200} value={r.label} onChange={(e) => set(i, { label: e.target.value })} /></label>
              {!slots && <label className="pe-row-number">{t("Minutes", "الدقائق")}<input className="pe-input" type="number" inputMode="numeric" min={1} max={1440} value={r.minutes ?? ""} onChange={(e) => { const n = Math.floor(Number(e.target.value)); set(i, { minutes: n >= 1 && n <= 1440 ? n : null }); }} /></label>}
              <RowTools index={i} count={rows.length} name={name} arabic={arabic} onMove={slots ? undefined : (by) => move(i, by)} onRemove={() => remove(i)} />
            </li>
          );
        })}
      </ol>
      <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={add}><Plus size={14} aria-hidden="true" /> {t("Add activity", "إضافة نشاط")}</button>
      <Summary section={section} value={value} event={event} arabic={arabic} />
    </div>
  );
}

function BudgetRows({ section, value, event, onChange, onBlur, arabic = false, label }: Props) {
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const { rows, set, add, remove } = useRows(value, parseBudget, serialiseBudget, BLANK_COST, onChange);
  return (
    <div className="pe-rows" role="group" aria-label={label ?? t("Budget", "الميزانية")} onBlur={onBlur}>
      <ol>
        {rows.map((r, i) => (
          <li key={i} className="pe-row pe-row--budget">
            <label className="pe-row-main">{t("Cost item", "بند التكلفة")}<input className="pe-input" dir="auto" maxLength={200} value={r.label} onChange={(e) => set(i, { label: e.target.value })} /></label>
            <label className="pe-row-number">{t("Amount", "المبلغ")}{event.currency ? ` (${event.currency})` : ""}<input className="pe-input" type="number" inputMode="decimal" min={0} step="0.01" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^\d.]/g, "") })} /></label>
            <label>{t("Status", "الحالة")}<select className="pe-input" value={r.status} onChange={(e) => set(i, { status: e.target.value as BudgetRow["status"] })}>
              <option value="estimate">{t("Estimate", "تقديري")}</option><option value="confirmed">{t("Confirmed", "مؤكد")}</option>
            </select></label>
            <RowTools index={i} count={rows.length} name={r.label || t(`row ${i + 1}`, `البند ${i + 1}`)} arabic={arabic} onRemove={() => remove(i)} />
          </li>
        ))}
      </ol>
      <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={add}><Plus size={14} aria-hidden="true" /> {t("Add cost", "إضافة تكلفة")}</button>
      <Summary section={section} value={value} event={event} arabic={arabic} />
    </div>
  );
}
