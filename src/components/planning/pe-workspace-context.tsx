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
import type { SaveState } from "./pe-primitives";

/* Workspace state (EP1): the event, its conversation and tasks, the save
   queue and the AI availability, shared by every panel.

   SAVING. Edits are queued and sent one at a time with the version the
   client last saw. "Saved" appears only after the database confirms. On a
   version conflict (another tab, or an assistant reply that just updated the
   plan) the latest copy is re-read; if nobody else changed the SAME fields,
   the edit is re-applied on top automatically, otherwise the partner's edit
   is not forced through and they are told — nothing is silently overwritten. */

export type UiMessage = PlanningMessage & {
  choices?: readonly string[];
  planDraft?: PlanningEvent["plan"];
  planDraftBaseVersion?: number;
  catalogueMatches?: { id: string; title: string; collection: string; category: string }[];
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

const PROP_OF: Record<string, keyof PlanningEvent> = {
  title: "title",
  category: "category",
  description: "description",
  purpose: "purpose",
  audience: "audience",
  expected_attendance: "expectedAttendance",
  budget_amount: "budgetAmount",
  currency: "currency",
  event_date: "eventDate",
  start_time: "startTime",
  end_time: "endTime",
  timezone: "timezone",
  venue: "venue",
  location: "location",
  languages: "languages",
  accessibility: "accessibility",
  current_stage: "currentStage",
  decisions: "decisions",
  open_questions: "openQuestions",
  proposals: "proposals",
  summary: "summary",
  next_step: "nextStep",
};

function snapshot(event: PlanningEvent, patch: EventPatch): string {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (key === "plan") {
      const sections = Object.keys(patch.plan ?? {});
      out.plan = Object.fromEntries(sections.map((s) => [s, event.plan[s as keyof PlanningEvent["plan"]] ?? null]));
    } else {
      out[key] = event[PROP_OF[key]] ?? null;
    }
  }
  return JSON.stringify(out);
}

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
  const [saveState, setSaveState] = React.useState<SaveState>({ status: "idle" });

  const eventRef = React.useRef(event);
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());

  const setEvent = React.useCallback((e: PlanningEvent) => {
    // Never move backwards: a late response must not replace a newer copy.
    if (e.version < eventRef.current.version && e.id === eventRef.current.id) return;
    eventRef.current = e;
    setEventState(e);
  }, []);

  const applyBundle = React.useCallback(
    (b: EventBundle, opts: { messages?: boolean } = {}) => {
      eventRef.current = b.event;
      setEventState(b.event);
      setTasks(b.tasks);
      if (b.pendingDrafts) setPendingDrafts(b.pendingDrafts);
      if (b.decisionHistory) setDecisionHistory(b.decisionHistory);
      if (opts.messages) {
        setMessages(b.messages);
        setHasOlder(b.hasOlderMessages);
      }
    },
    [],
  );

  const reload = React.useCallback(async (requireDrafts = false) => {
    const res = await reloadEventAction(eventRef.current.id);
    if (res.ok) { applyBundle(res.data); return !requireDrafts || res.data.pendingDrafts !== undefined; }
    return false;
  }, [applyBundle]);

  const save = React.useCallback(
    (patch: EventPatch): Promise<boolean> => {
      const base = snapshot(eventRef.current, patch);
      const run = async (): Promise<boolean> => {
        setSaveState({ status: "saving" });
        const attempt = async (version: number) => updateEventAction(eventRef.current.id, version, patch);
        let res = await attempt(eventRef.current.version);

        if (!res.ok && res.code === "conflict") {
          const fresh = await reloadEventAction(eventRef.current.id);
          if (fresh.ok) {
            applyBundle(fresh.data);
            if (snapshot(fresh.data.event, patch) === base) {
              res = await attempt(fresh.data.event.version);
            } else {
              showToast("That detail was changed elsewhere, so we've kept the latest version. Please check it.");
              setSaveState({ status: "idle" });
              return false;
            }
          }
        }

        if (res.ok) {
          if (res.data.bundle) applyBundle(res.data.bundle);
          setSaveState({ status: "saved" });
          return true;
        }
        setSaveState({ status: "error", retry: () => void save(patch) });
        if (res.code === "auth") showToast(res.error);
        return false;
      };
      const next = queue.current.then(run, run);
      queue.current = next;
      return next;
    },
    [applyBundle, showToast],
  );

  const progress = React.useMemo(() => computeProgress(event, tasks), [event, tasks]);

  const value = React.useMemo<Ctx>(
    () => ({
      event,
      tasks,
      messages,
      pendingDrafts,
      decisionHistory,
      hasOlderMessages,
      progress,
      ai,
      saveState,
      setEvent,
      setTasks,
      setMessages,
      setAi,
      applyBundle,
      save,
      reload,
      setSaveState,
    }),
    [event, tasks, messages, pendingDrafts, decisionHistory, hasOlderMessages, progress, ai, saveState, setEvent, applyBundle, save, reload],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/* A local draft for one editable value: follows the saved value until the
   partner starts editing, then holds their text until it is saved. */
export function useDraft<T>(saved: T): [T, (v: T) => void, boolean, () => void] {
  const [draft, setDraft] = React.useState(saved);
  const [dirty, setDirty] = React.useState(false);
  React.useEffect(() => {
    if (!dirty) setDraft(saved);
  }, [saved, dirty]);
  return [
    draft,
    (v: T) => {
      setDraft(v);
      setDirty(true);
    },
    dirty,
    () => setDirty(false),
  ];
}
