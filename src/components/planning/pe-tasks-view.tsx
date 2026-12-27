"use client";

import * as React from "react";
import { Check, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { deleteTaskAction, upsertTaskAction } from "@/lib/planning/actions";
import { STAGES, stageOf, type StageKey } from "@/lib/planning/stages";
import type { PlanningTask } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useWorkspace } from "./pe-workspace-context";
import { newClientId } from "./pe-primitives";

/* Tasks (EP1). The partner's checklist, grouped by stage. Tasks the
   assistant suggested wait in their own list until accepted — only accepted
   tasks count toward progress. Every change is confirmed by the database
   before the list changes. */

export function PeTasksView() {
  const { event, tasks, setTasks, setSaveState } = useWorkspace();
  const { showToast } = usePwToast();
  const [title, setTitle] = React.useState("");
  const [stage, setStage] = React.useState<StageKey>(event.currentStage);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<PlanningTask | null>(null);
  const addClientId = React.useRef(newClientId());

  const suggested = tasks.filter((t) => t.status === "suggested");
  const accepted = tasks.filter((t) => t.status !== "suggested");
  const done = accepted.filter((t) => t.status === "done").length;

  async function upsert(t: PlanningTask, status: PlanningTask["status"]) {
    setBusy(t.id);
    setSaveState({ status: "saving" });
    const res = await upsertTaskAction({
      eventId: event.id,
      taskId: t.id,
      clientId: null,
      title: t.title,
      stage: t.stage,
      status,
      dueDate: t.dueDate,
    });
    setBusy(null);
    if (!res.ok) {
      setSaveState({ status: "error", retry: () => void upsert(t, status) });
      showToast(res.error);
      return false;
    }
    setSaveState({ status: "saved" });
    setTasks((prev) =>
      prev.map((x) =>
        x.id === t.id ? { ...t, status, completedAt: status === "done" ? t.completedAt ?? new Date().toISOString() : null } : x,
      ),
    );
    return true;
  }

  async function remove(t: PlanningTask) {
    setBusy(t.id);
    const res = await deleteTaskAction(event.id, t.id);
    setBusy(null);
    if (!res.ok) return showToast(res.error);
    setTasks((prev) => prev.filter((x) => x.id !== t.id));
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    setBusy("new");
    setSaveState({ status: "saving" });
    const res = await upsertTaskAction({
      eventId: event.id,
      taskId: null,
      clientId: addClientId.current,
      title: t,
      stage,
      status: "todo",
    });
    setBusy(null);
    if (!res.ok) {
      setSaveState({ status: "error" });
      return showToast(res.error);
    }
    setSaveState({ status: "saved" });
    addClientId.current = newClientId();
    setTasks((prev) =>
      prev.some((x) => x.id === res.data.taskId)
        ? prev
        : [...prev, { id: res.data.taskId, title: t, stage, status: "todo", source: "user", dueDate: null, completedAt: null }],
    );
    setTitle("");
  }

  return (
    <div className="pe-tasks">
      <div className="pe-plan-head">
        <div>
          <p className="pe-muted pe-small">
            {accepted.length === 0 ? "No tasks yet." : `${done} of ${accepted.length} done`}
          </p>
        </div>
      </div>

      <form className="pe-card pe-task-add" onSubmit={add}>
        <label htmlFor="pe-task-title" className="pw-sr-only">
          New task
        </label>
        <input
          id="pe-task-title"
          className="pe-input"
          dir="auto"
          value={title}
          maxLength={300}
          placeholder="Add a task"
          onChange={(e) => setTitle(e.target.value)}
        />
        <label htmlFor="pe-task-stage" className="pw-sr-only">
          Stage
        </label>
        <select id="pe-task-stage" className="pe-input pe-input--short" value={stage} onChange={(e) => setStage(e.target.value as StageKey)}>
          {STAGES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="submit" className="pe-btn pe-btn--primary pe-btn--small" disabled={!title.trim() || busy === "new"}>
          <Plus size={14} aria-hidden="true" /> Add
        </button>
      </form>

      {suggested.length > 0 && (
        <section className="pe-card pe-suggested" aria-labelledby="pe-sugg-title">
          <h3 id="pe-sugg-title" className="pe-card-title">
            <Sparkles size={15} aria-hidden="true" /> Suggested by the assistant
          </h3>
          <p className="pe-muted pe-small">Accept the ones you want to do. They don&apos;t count toward progress until you do.</p>
          <ul className="pe-task-list">
            {suggested.map((t) => (
              <li key={t.id} className="pe-task">
                <span className="pe-task-title" dir="auto">
                  {t.title}
                  <small>{stageOf(t.stage).label}</small>
                </span>
                <span className="pe-task-actions">
                  <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" disabled={busy === t.id} onClick={() => void upsert(t, "todo")}>
                    <Check size={14} aria-hidden="true" /> Accept
                  </button>
                  <button type="button" className="pe-icon-button pe-icon-button--small" disabled={busy === t.id} onClick={() => void remove(t)} aria-label={`Dismiss “${t.title}”`}>
                    <X size={14} aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {STAGES.map((s) => {
        const list = accepted.filter((t) => t.stage === s.key);
        if (list.length === 0) return null;
        return (
          <section key={s.key} className="pe-card" aria-labelledby={`pe-tasks-${s.key}`}>
            <h3 id={`pe-tasks-${s.key}`} className="pe-card-title">
              {s.number}. {s.label}
            </h3>
            <ul className="pe-task-list">
              {list.map((t) => (
                <li key={t.id} className={`pe-task${t.status === "done" ? " is-done" : ""}`}>
                  <label className="pe-task-check">
                    <input
                      type="checkbox"
                      checked={t.status === "done"}
                      disabled={busy === t.id}
                      onChange={(e) => void upsert(t, e.target.checked ? "done" : "todo")}
                    />
                    <span className="pe-task-title" dir="auto">
                      {t.title}
                    </span>
                  </label>
                  <div className="pe-task-actions">
                    <button type="button" className="pe-icon-button pe-icon-button--small" disabled={busy !== null}
                      onClick={() => setEditing(t)} aria-label={`Edit “${t.title}”`}><Pencil size={14} aria-hidden="true" /></button>
                    <button type="button" className="pe-icon-button pe-icon-button--small" disabled={busy === t.id} onClick={() => void remove(t)} aria-label={`Delete “${t.title}”`}>
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                  {editing?.id === t.id && <form className="pe-task-edit" onSubmit={async (e) => {
                    e.preventDefault();
                    if (await upsert({ ...editing, title: editing.title.trim() }, t.status)) setEditing(null);
                  }}>
                    <label>Task name<input className="pe-input" dir="auto" required maxLength={300} value={editing.title}
                      onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></label>
                    <label>Stage<select className="pe-input" value={editing.stage}
                      onChange={(e) => setEditing({ ...editing, stage: e.target.value as StageKey })}>
                      {STAGES.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                    </select></label>
                    <label>Due date<input className="pe-input" type="date" value={editing.dueDate ?? ""}
                      onChange={(e) => setEditing({ ...editing, dueDate: e.target.value || null })} /></label>
                    <div className="pe-dialog-actions">
                      <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => setEditing(null)}>Cancel</button>
                      <button type="submit" className="pe-btn pe-btn--primary pe-btn--small" disabled={!editing.title.trim() || busy === t.id}>Save task</button>
                    </div>
                  </form>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
