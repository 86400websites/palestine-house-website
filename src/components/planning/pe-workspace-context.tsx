"use client";

import * as React from "react";
import { reloadEventAction, updateEventAction } from "@/lib/planning/actions";
import { computeProgress, type PlanProgress } from "@/lib/planning/progress";
import type {
  AiAvailability,
  EventBundle,
  EventPatch,
  PlanningEvent,
  PlanningMessage,
  PlanningTask,
  PendingPlanDraft,
  DecisionHistory,
} from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { SaveQueue, savedValue, type EditPath, type QueueState } from "@/lib/planning/save-queue";
import { newClientId, type SaveState } from "./pe-primitives";

/* Workspace state (EP1): the event, its conversation and tasks, unsaved
   edits and the AI availability, shared by every panel.

   SAVING. Every edit goes through one SaveQueue (save-queue.ts). It stays
   there, and is shown to the organiser, until the database confirms it. A
   copy is kept in this browser tab so that a refresh or a dropped connection
   does not lose it, and leaving the page saves first or asks. */

export type UiMessage = PlanningMessage & {
  ui?: "sending" | "streaming" | "failed";
  error?: string;
  retryable?: boolean;
  /* user messages: the assistant client id their reply uses (stable across
     retries, so a regenerated reply replaces an interrupted one). */
  replyClientId?: string;
};

type Ctx = {
  event: PlanningEvent;
  tasks: PlanningTask[];
  messages: UiMessage[];
  pendingDrafts: PendingPlanDraft[];
  decisionHistory: DecisionHistory[] | null;
  hasOlderMessages: boolean;
  progress: PlanProgress;
  ai: AiAvailability;
  saveState: SaveState;
  setEvent: (e: PlanningEvent) => void;
  setTasks: React.Dispatch<React.SetStateAction<PlanningTask[]>>;
  setMessages: React.Dispatch<React.SetStateAction<UiMessage[]>>;
  setAi: React.Dispatch<React.SetStateAction<AiAvailability>>;
  applyBundle: (b: EventBundle, opts?: { messages?: boolean }) => void;
  queue: SaveQueue;
  edits: QueueState;
  /* A suggested update that could not be stored, kept until it is reviewed. */
  addTemporaryDraft: (draft: PlanningEvent["plan"], baseVersion?: number) => void;
  clearDrafts: (ids: readonly string[]) => void;
  save: (patch: EventPatch) => Promise<boolean>;
  reload: (requireDrafts?: boolean) => Promise<boolean>;
  setSaveState: (s: SaveState) => void;
};

const WorkspaceContext = React.createContext<Ctx | null>(null);

export function useWorkspace(): Ctx {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}

export const TEMPORARY_DRAFT = "temporary-";
const storeKey = (eventId: string) => `ph-darb-unsaved:${eventId}`;

export function WorkspaceProvider({
  initial,
  ai: initialAi,
  children,
}: {
  initial: EventBundle;
  ai: AiAvailability;
  children: React.ReactNode;
}) {
  const { showToast } = usePwToast();
  const [event, setEventState] = React.useState(initial.event);
  const [tasks, setTasks] = React.useState(initial.tasks);
  const [messages, setMessages] = React.useState<UiMessage[]>(initial.messages);
  const [pendingDrafts, setPendingDrafts] = React.useState<PendingPlanDraft[]>(initial.pendingDrafts ?? []);
  const [decisionHistory, setDecisionHistory] = React.useState<DecisionHistory[] | null>(initial.decisionHistory ?? null);
  const [hasOlderMessages, setHasOlder] = React.useState(initial.hasOlderMessages);
  const [ai, setAi] = React.useState(initialAi);
  const [taskState, setSaveState] = React.useState<SaveState>({ status: "idle" });

  const eventRef = React.useRef(event);

  const setEvent = React.useCallback((e: PlanningEvent) => {
    // Never move backwards: a late response must not replace a newer copy.
    if (e.version < eventRef.current.version && e.id === eventRef.current.id) return;
    // A reply carries the event without its resources when they could not be read.
    const next = e.acceptedResources === undefined && eventRef.current.acceptedResources ? { ...e, acceptedResources: eventRef.current.acceptedResources } : e;
    eventRef.current = next;
    setEventState(next);
  }, []);

  const applyBundle = React.useCallback(
    (b: EventBundle, opts: { messages?: boolean } = {}) => {
      if (b.event.version < eventRef.current.version) return;
      eventRef.current = b.event;
      setEventState(b.event);
      setTasks(b.tasks);
      if (b.pendingDrafts) setPendingDrafts((prev) => [...prev.filter((d) => d.id.startsWith(TEMPORARY_DRAFT)), ...b.pendingDrafts!]);
      if (b.decisionHistory) setDecisionHistory(b.decisionHistory);
      if (opts.messages) {
        setMessages(b.messages);
        setHasOlder(b.hasOlderMessages);
      }
    },
    [],
  );

  const reload = React.useCallback(async (requireDrafts = false) => {
    const res = await reloadEventAction(eventRef.current.id).catch(() => null);
    if (res?.ok) { applyBundle(res.data); return !requireDrafts || res.data.pendingDrafts !== undefined; }
    return false;
  }, [applyBundle]);

  const [, refresh] = React.useReducer((n: number) => n + 1, 0);
  const applyRef = React.useRef(applyBundle);
  applyRef.current = applyBundle;
  const queueRef = React.useRef<SaveQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new SaveQueue({
      event: () => eventRef.current,
      apply: (b) => applyRef.current(b),
      send: (version, patch) => updateEventAction(eventRef.current.id, version, patch),
      reload: () => reloadEventAction(eventRef.current.id),
      makeId: newClientId,
      changed: () => {
        const q = queueRef.current!;
        try {
          const kept = q.serialise();
          if (kept) window.sessionStorage.setItem(storeKey(eventRef.current.id), kept);
          else window.sessionStorage.removeItem(storeKey(eventRef.current.id));
        } catch { /* Storage can be switched off; saving still works. */ }
        refresh();
      },
    });
  }
  const queue = queueRef.current;
  const edits = queue.state();

  React.useEffect(() => {
    let kept: string | null = null;
    try { kept = window.sessionStorage.getItem(storeKey(eventRef.current.id)); } catch { /* as above */ }
    if (kept && queue.restore(kept)) showToast("We brought back changes that had not been saved.");
    const online = () => { if (queue.state().unsaved) void queue.retry(); };
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("online", online);
      queue.dispose();
    };
  }, [queue, showToast]);

  const save = React.useCallback(async (patch: EventPatch) => {
    const ok = await queue.save(patch);
    const { failed } = queue.state();
    if (!ok && failed) showToast(failed);
    return ok;
  }, [queue, showToast]);

  const addTemporaryDraft = React.useCallback((draft: PlanningEvent["plan"], baseVersion?: number) => {
    setPendingDrafts((prev) => [{ id: `${TEMPORARY_DRAFT}${newClientId()}`, draft, basePlan: eventRef.current.plan, createdAt: new Date().toISOString(), baseVersion }, ...prev]);
  }, []);
  const clearDrafts = React.useCallback((ids: readonly string[]) => {
    setPendingDrafts((prev) => prev.filter((d) => !ids.includes(d.id)));
  }, []);

  /* One status for the whole page, tasks included. */
  const saveState: SaveState = edits.saving ? { status: "saving" }
    : edits.conflicts.length ? { status: "attention" }
    : edits.failed ? { status: "error", retry: () => void queue.retry() }
    : Object.keys(edits.invalid).length ? { status: "attention" }
    : edits.unsaved ? { status: "unsaved" }
    : taskState.status !== "idle" ? taskState
    : { status: edits.savedOnce ? "saved" : "idle" };

  const progress = React.useMemo(() => computeProgress(event, tasks), [event, tasks]);

  const value: Ctx = {
    event,
    tasks,
    messages,
    pendingDrafts,
    decisionHistory,
    hasOlderMessages,
    progress,
    ai,
    saveState,
    queue,
    edits,
    addTemporaryDraft,
    clearDrafts,
    setEvent,
    setTasks,
    setMessages,
    setAi,
    applyBundle,
    save,
    reload,
    setSaveState,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/* One editable value: what the organiser typed until it is saved, and the
   saved value otherwise. */
export function useField(path: EditPath) {
  const { event, queue, edits } = useWorkspace();
  const pending = queue.has(path);
  const value = queue.value(path);
  return {
    value: value === null || value === undefined ? "" : String(value),
    saved: savedValue(path, event),
    pending,
    error: edits.invalid[path] ?? null,
    set: (next: string) => queue.edit(path, next),
    commit: () => { if (pending) void queue.flush(); },
  };
}
