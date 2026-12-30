import "server-only";

import { cache } from "react";
import { betaPolicy } from "./beta";
import { createClient } from "@/lib/supabase/server";
import { getMyProfile } from "@/lib/auth/profile";
import { AI_CONSENT_VERSION, checkAiEligibility, readAiConfig } from "./ai/config";
import { isValidModelName } from "./ai/gemini";
import { readableReply } from "./ai/internal-data";
import { validateReplyChoices } from "./updates";
import { computeProgress, type PlanProgress } from "./progress";
import { isStageKey, type StageKey } from "./stages";
import type {
  AiAvailability,
  Decision,
  DecisionHistory,
  EventBundle,
  EventStatus,
  OpenQuestion,
  PlanningEvent,
  PlanningMessage,
  PlanningTask,
  Proposal,
  CatalogueMatch,
  ReplyExtras,
  ReplyUpdateStatus,
} from "./types";

/* Server-side reads for event planning (EP1).

   Every read runs on the caller's own session through the user-scoped
   Supabase client — never a service key — so RLS (owner + is_approved(), on
   every row, from migration 0035) is the authoritative filter. Each read also
   filters by the caller's user id as defence in depth, and every page that
   uses these helpers runs its own approval check first (two gates, as
   everywhere on the platform). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/* ---- row mapping -------------------------------------------------------- */

type EventRow = {
  id: string;
  title: string;
  title_is_provisional: boolean;
  category: string | null;
  status: EventStatus;
  status_before_archive: EventStatus | null;
  current_stage: string;
  description: string | null;
  purpose: string | null;
  audience: string | null;
  expected_attendance: number | null;
  budget_amount: number | string | null;
  currency: string | null;
  event_date: string | null;
  start_time: string | null;
  end_time: string | null;
  timezone: string | null;
  venue: string | null;
  location: string | null;
  languages: string | null;
  accessibility: string | null;
  plan: Record<string, string> | null;
  field_sources: Record<string, string> | null;
  decisions: Decision[] | null;
  open_questions: OpenQuestion[] | null;
  proposals: Proposal[] | null;
  summary: string | null;
  next_step: string | null;
  version: number;
  last_activity_at: string;
  created_at: string;
  updated_at: string;
};

export const EVENT_COLUMNS =
  "id,title,title_is_provisional,category,status,status_before_archive,current_stage,description,purpose,audience,expected_attendance,budget_amount,currency,event_date,start_time,end_time,timezone,venue,location,languages,accessibility,plan,field_sources,decisions,open_questions,proposals,summary,next_step,version,last_activity_at,created_at,updated_at";

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

export function mapEvent(row: EventRow): PlanningEvent {
  return {
    id: row.id,
    title: row.title,
    titleIsProvisional: row.title_is_provisional,
    category: row.category,
    status: row.status,
    statusBeforeArchive: row.status_before_archive,
    currentStage: (isStageKey(row.current_stage) ? row.current_stage : "idea") as StageKey,
    description: row.description,
    purpose: row.purpose,
    audience: row.audience,
    expectedAttendance: row.expected_attendance,
    budgetAmount: row.budget_amount === null ? null : Number(row.budget_amount),
    currency: row.currency,
    eventDate: row.event_date,
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    timezone: row.timezone,
    venue: row.venue,
    location: row.location,
    languages: row.languages,
    accessibility: row.accessibility,
    plan: row.plan ?? {},
    fieldSources: (row.field_sources ?? {}) as PlanningEvent["fieldSources"],
    decisions: row.decisions ?? [],
    openQuestions: row.open_questions ?? [],
    proposals: row.proposals ?? [],
    summary: row.summary,
    nextStep: row.next_step,
    version: row.version,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type MessageRow = {
  id: string;
  client_id: string;
  role: PlanningMessage["role"];
  content: string;
  status: PlanningMessage["status"];
  created_at: string;
};

export function mapMessage(row: MessageRow): PlanningMessage {
  return {
    id: row.id,
    clientId: row.client_id,
    role: row.role,
    // Replies stored before the reader was hardened may still carry plan data.
    content: row.role === "assistant" ? readableReply(row.content) : row.content,
    status: row.status,
    createdAt: row.created_at,
  };
}

/* Choices, Library matches and the update status saved with a reply
   (migration 0049). The stored JSON is checked again before it is shown. */
export type ExtrasRow = { message_id: string; choices: unknown; matches: unknown; update_status: string | null };

export function mapExtras(row: ExtrasRow): ReplyExtras {
  const choices = validateReplyChoices(row.choices);
  const matches = (Array.isArray(row.matches) ? row.matches : []).filter(
    (m): m is CatalogueMatch => Boolean(m) && typeof m === "object" && isUuid((m as CatalogueMatch).id) && typeof (m as CatalogueMatch).title === "string" && typeof (m as CatalogueMatch).collection === "string",
  );
  const status = (["ok", "partial", "unreadable"] as const).find((s) => s === row.update_status) as ReplyUpdateStatus | undefined;
  return {
    ...(choices.length ? { choices } : {}),
    ...(matches.length ? { catalogueMatches: matches.map((m) => ({ ...m, category: String(m.category ?? "") })) } : {}),
    ...(status ? { updateStatus: status } : {}),
  };
}

type TaskRow = {
  id: string;
  title: string;
  stage: string;
  status: PlanningTask["status"];
  source: PlanningTask["source"];
  due_date: string | null;
  completed_at: string | null;
};

export function mapTask(row: TaskRow): PlanningTask {
  return {
    id: row.id,
    title: row.title,
    stage: (isStageKey(row.stage) ? row.stage : "idea") as StageKey,
    status: row.status,
    source: row.source,
    dueDate: row.due_date,
    completedAt: row.completed_at,
  };
}

/* ---- session ------------------------------------------------------------ */

export type PlanningSession =
  | { ok: true; supabase: Awaited<ReturnType<typeof createClient>>; userId: string }
  | { ok: false; reason: "auth" | "pending" };

/* Authenticated AND approved, read live on every request. */
export async function getPlanningSession(): Promise<PlanningSession> {
  const policy = betaPolicy();
  if (!policy.ready) return { ok: false, reason: "pending" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, reason: "auth" };
  const profile = await getMyProfile();
  if (!profile?.is_approved || !policy.permits(user.id)) return { ok: false, reason: "pending" };
  return { ok: true, supabase, userId: user.id };
}

/* ---- reads -------------------------------------------------------------- */

export type EventSummary = {
  event: PlanningEvent;
  progress: PlanProgress;
  openTasks: number;
};

export const listMyEvents = cache(async (): Promise<EventSummary[]> => {
  const session = await getPlanningSession();
  if (!session.ok) return [];
  const { supabase, userId } = session;

  const { data: rows, error } = await supabase
    .from("planning_events")
    .select(EVENT_COLUMNS)
    .eq("owner_id", userId)
    .order("last_activity_at", { ascending: false })
    .limit(200);
  if (error || !rows) return [];

  const ids = (rows as EventRow[]).map((r) => r.id);
  const tasksByEvent = new Map<string, Pick<PlanningTask, "stage" | "status">[]>();
  if (ids.length > 0) {
    const { data: taskRows } = await supabase
      .from("planning_tasks")
      .select("event_id,stage,status")
      .in("event_id", ids);
    for (const t of (taskRows ?? []) as { event_id: string; stage: string; status: PlanningTask["status"] }[]) {
      const list = tasksByEvent.get(t.event_id) ?? [];
      list.push({ stage: (isStageKey(t.stage) ? t.stage : "idea") as StageKey, status: t.status });
      tasksByEvent.set(t.event_id, list);
    }
  }

  return (rows as EventRow[]).map((row) => {
    const event = mapEvent(row);
    const tasks = tasksByEvent.get(row.id) ?? [];
    return {
      event,
      progress: computeProgress(event, tasks),
      openTasks: tasks.filter((t) => t.status === "todo").length,
    };
  });
});

export type { EventBundle };

export const MESSAGE_WINDOW = 80;

/* One event with its recent conversation and tasks — or null when it does
   not exist, is not the caller's, or the caller is not approved (all three
   look identical, so ids cannot be probed). */
export const getEventBundle = cache(async (eventId: string): Promise<EventBundle | null> => {
  if (!isUuid(eventId)) return null;
  const session = await getPlanningSession();
  if (!session.ok) return null;
  return loadEventBundle(session.supabase, session.userId, eventId);
});

export async function loadEventBundle(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  eventId: string,
  messageWindow = MESSAGE_WINDOW,
  includeAuxiliary = messageWindow > 0,
): Promise<EventBundle | null> {
  const [eventRes, messageRes, taskRes, resourcesRes] = await Promise.all([
    supabase.from("planning_events").select(EVENT_COLUMNS).eq("id", eventId).eq("owner_id", userId).maybeSingle(),
    supabase
      .from("planning_messages")
      .select("id,client_id,role,content,status,created_at")
      .eq("event_id", eventId)
      .order("seq", { ascending: false })
      .limit(messageWindow + 1),
    supabase
      .from("planning_tasks")
      .select("id,title,stage,status,source,due_date,completed_at")
      .eq("event_id", eventId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase.from("planning_accepted_resources").select("resource_id,title,collection,category").eq("event_id", eventId).order("accepted_at", { ascending: true }),
  ]);
  if (eventRes.error || !eventRes.data || messageRes.error || taskRes.error) return null;

  const messageRows = (messageRes.data ?? []) as MessageRow[];
  const replyIds = messageRows.filter((m) => m.role === "assistant").slice(0, 40).map((m) => m.id);
  const [draftsRes, historyRes, extrasRes] = includeAuxiliary ? await Promise.all([
    supabase.from("planning_pending_drafts").select("id,draft,base_plan,created_at").eq("event_id", eventId).eq("state", "pending").order("created_at", { ascending: false }).limit(20),
    supabase.from("planning_decision_history").select("id,decision,disposition,replacement_id,created_at").eq("event_id", eventId).order("created_at", { ascending: false }).limit(100),
    // Optional: absent until migration 0049 is applied.
    replyIds.length ? supabase.from("planning_reply_extras").select("message_id,choices,matches,update_status").eq("event_id", eventId).in("message_id", replyIds) : null,
  ]) : [null, null, null];
  const extras = new Map(extrasRes && !extrasRes.error ? ((extrasRes.data ?? []) as ExtrasRow[]).map((row) => [row.message_id, mapExtras(row)]) : []);
  return {
    event: { ...mapEvent(eventRes.data as EventRow), ...(!resourcesRes.error ? { acceptedResources: (resourcesRes.data ?? []).map((r: { resource_id: string; title: string; collection: string; category: string }) => ({ id: r.resource_id, title: r.title, collection: r.collection, category: r.category })) } : {}) },
    messages: messageRows.slice(0, messageWindow).reverse().map((row) => ({ ...mapMessage(row), ...extras.get(row.id) })),
    hasOlderMessages: messageRows.length > messageWindow,
    tasks: ((taskRes.data ?? []) as TaskRow[]).map(mapTask),
    ...(draftsRes && !draftsRes.error ? { pendingDrafts: (draftsRes.data ?? []).map((row: { id: string; draft: PlanningEvent["plan"]; base_plan: PlanningEvent["plan"]; created_at: string }) => ({ id: row.id, draft: row.draft, basePlan: row.base_plan, createdAt: row.created_at })) } : {}),
    ...(historyRes && !historyRes.error ? { decisionHistory: (historyRes.data ?? []).map((row: { id: string; decision: Decision; disposition: DecisionHistory["disposition"]; replacement_id: string | null; created_at: string }) => ({ id: row.id, decision: row.decision, disposition: row.disposition, replacementId: row.replacement_id, createdAt: row.created_at })) } : {}),
  };
}

/* The partner's most recently active event that is not archived, for the
   dashboard section. */
export const getLatestActiveEvent = cache(async (): Promise<EventSummary | null> => {
  const events = await listMyEvents();
  return events.find((e) => e.event.status !== "archived") ?? null;
});

/* ---- AI availability ---------------------------------------------------- */

export function readServerAiConfig() {
  return readAiConfig(process.env);
}

/* Decided per request on the server: configuration and — when available —
   whether this partner has consented to AI processing. No location check.
   Nothing secret is returned. */
export const getAiAvailability = cache(async (): Promise<AiAvailability> => {
  const config = readServerAiConfig();
  const eligibility = checkAiEligibility(config, isValidModelName);
  if (!eligibility.ok) return { available: false, reason: eligibility.reason };

  const session = await getPlanningSession();
  if (!session.ok) return { available: false, reason: "disabled" };
  const { data } = await session.supabase
    .from("planning_user_settings")
    .select("ai_consent_version,ai_consent_at")
    .eq("user_id", session.userId)
    .maybeSingle();
  const row = data as { ai_consent_version: string | null; ai_consent_at: string | null } | null;
  return {
    available: true,
    consented: Boolean(row?.ai_consent_at) && row?.ai_consent_version === AI_CONSENT_VERSION,
    consentVersion: AI_CONSENT_VERSION,
  };
});
