/* View-model shapes for event planning (EP1).

   Kept free of server imports so Client Components can import the prop types
   (the same split as src/lib/workspace-v2/types.ts vs content.ts). The shapes
   mirror the planning_ tables in migration 0035. */

import type { FactKey, PlanSectionKey, StageKey } from "./stages";

export type EventStatus = "draft" | "planning" | "ready" | "completed" | "archived";

export const EVENT_STATUSES: readonly EventStatus[] = [
  "draft",
  "planning",
  "ready",
  "completed",
  "archived",
];

export const STATUS_LABELS: Record<EventStatus, string> = {
  draft: "Draft",
  planning: "Planning",
  ready: "Ready",
  completed: "Completed",
  archived: "Archived",
};

export type FactSource = "manual" | "guided" | "conversation";

export type Decision = {
  id: string;
  text: string;
  stage: StageKey;
  status: "confirmed" | "suggested";
  subject?: "attendance";
  value?: number;
  /* The id of the confirmed decision this one superseded. */
  replaces?: string;
};

export type OpenQuestion = { id: string; text: string; stage: StageKey };

/* A value the assistant would like to change but may not, because the
   partner set it by hand. Shown with Accept / Dismiss. */
export type Proposal = { id: string; field: FactKey; value: string | number; note?: string };
export type AcceptedResource = { id: string; title: string; collection: string; category: string };

export type PlanningEvent = {
  id: string;
  title: string;
  titleIsProvisional: boolean;
  category: string | null;
  status: EventStatus;
  statusBeforeArchive: EventStatus | null;
  currentStage: StageKey;
  description: string | null;
  purpose: string | null;
  audience: string | null;
  expectedAttendance: number | null;
  budgetAmount: number | null;
  currency: string | null;
  eventDate: string | null; // YYYY-MM-DD
  startTime: string | null; // HH:MM
  endTime: string | null; // HH:MM
  timezone: string | null;
  venue: string | null;
  location: string | null;
  languages: string | null;
  accessibility: string | null;
  plan: Partial<Record<PlanSectionKey, string>>;
  acceptedResources?: AcceptedResource[];
  fieldSources: Partial<Record<FactKey, FactSource>>;
  decisions: Decision[];
  openQuestions: OpenQuestion[];
  proposals: Proposal[];
  summary: string | null;
  nextStep: string | null;
  version: number;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
};

export type EventBundle = {
  event: PlanningEvent;
  messages: PlanningMessage[];
  hasOlderMessages: boolean;
  tasks: PlanningTask[];
  pendingDrafts?: PendingPlanDraft[];
  decisionHistory?: DecisionHistory[];
};

export type PendingPlanDraft = { id: string; draft: PlanningEvent["plan"]; basePlan: PlanningEvent["plan"]; createdAt: string; baseVersion?: number };
export type DecisionHistory = { id: string; decision: Decision; disposition: "superseded" | "withdrawn"; replacementId: string | null; createdAt: string };

export type MessageRole = "user" | "assistant" | "guide";

/* What came with a reply besides its text, kept so a refresh loses nothing. */
export type CatalogueMatch = { id: string; title: string; collection: string; category: string; description?: string; sample?: boolean };
export type ReplyUpdateStatus = "none" | "ok" | "partial" | "unreadable";
export type ReplyExtras = { choices?: string[]; catalogueMatches?: CatalogueMatch[]; updateStatus?: ReplyUpdateStatus };

export type PlanningMessage = ReplyExtras & {
  id: string;
  clientId: string;
  role: MessageRole;
  content: string;
  status: "complete" | "interrupted";
  createdAt: string;
};

export type TaskStatus = "suggested" | "todo" | "done";

export type PlanningTask = {
  id: string;
  title: string;
  stage: StageKey;
  status: TaskStatus;
  source: "user" | "assistant" | "guided";
  dueDate: string | null;
  completedAt: string | null;
};

/* Why live AI is or is not offered, decided on the server per request.
   `reason` drives honest copy in the UI; it never carries provider detail. */
export type AiAvailability =
  | { available: true; consented: boolean; consentVersion: string }
  | {
      available: false;
      reason: "disabled" | "not_configured";
    };

/* The editable subset of an event, as a partner patch. Keys are the
   snake_case column names the RPC whitelists. */
export type EventPatch = Partial<{
  title: string;
  category: string | null;
  description: string | null;
  purpose: string | null;
  audience: string | null;
  expected_attendance: number | null;
  budget_amount: number | null;
  currency: string | null;
  event_date: string | null;
  start_time: string | null;
  end_time: string | null;
  timezone: string | null;
  venue: string | null;
  location: string | null;
  languages: string | null;
  accessibility: string | null;
  current_stage: StageKey;
  plan: Partial<Record<PlanSectionKey, string | null>>;
  decisions: Decision[];
  open_questions: OpenQuestion[];
  proposals: Proposal[];
  summary: string | null;
  next_step: string | null;
}>;

/* Mutation results returned by every planning Server Action. */
export type ActionErrorCode = "conflict" | "auth" | "pending" | "invalid" | "limit" | "unknown";

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: string; code: ActionErrorCode };

/* Stream protocol between /api/agent and the chat UI: newline-delimited JSON,
   one event per line. */
export type AgentStreamEvent =
  | { type: "start"; turnId: string }
  | { type: "delta"; text: string }
  | {
      type: "done";
      messageId: string | null;
      clientId: string;
      event: PlanningEvent | null;
      tasks: PlanningTask[] | null;
      /* false when the reply was saved but the plan update could not be. */
      memorySaved: boolean;
      choices?: string[];
      planDraft?: PlanningEvent["plan"];
      planDraftBaseVersion?: number;
      draftStored?: boolean;
      catalogueMatches?: CatalogueMatch[];
      /* How the plan update inside the reply fared; "partial" and
         "unreadable" are shown with a way to ask for it again. */
      updateStatus?: ReplyUpdateStatus;
      /* Set when the message had already been answered (a resend): the saved
         reply, so nothing is generated twice. */
      duplicate?: boolean;
      reply?: string;
    }
  | { type: "error"; code: AgentErrorCode; message: string; retryable: boolean; partial?: boolean };

export type AgentErrorCode =
  | "unauthenticated"
  | "pending"
  | "not_found"
  | "invalid"
  | "ai_unavailable"
  | "consent_required"
  | "busy"
  | "rate_limited"
  | "quota"
  | "timeout"
  | "provider"
  | "network"
  | "blocked"
  | "cancelled"
  | "save_failed";
