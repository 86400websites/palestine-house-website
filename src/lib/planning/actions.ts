"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AI_CONSENT_VERSION } from "./ai/config";
import { findQuestion, parseGuidedAnswer } from "./guided";
import { getPlanningSession, isUuid, loadEventBundle } from "./queries";
import { createServiceClient } from "@/lib/supabase/service";
import { selectCatalogueIds } from "./catalogue";
import { isVersionConflict, SAVE_TIMEOUT_MS } from "./version-conflict";
import { replacesLegacyCatalogueNotes } from "./catalogue-legacy";
import { PLAN_SECTION_KEYS, STAGE_KEYS } from "./stages";
import type { ActionErrorCode, ActionResult, EventBundle, EventPatch, PlanningEvent } from "./types";

/* Event-planning writes (EP1).

   The authoritative authorisation lives in the 0035 RPCs: each one resolves
   the caller from auth.uid() (never from an argument), re-checks
   is_approved(), and proves ownership of the event inside the database.
   These actions add: a live session + approval check, zod validation of
   every input, neutral error copy (never a Postgres or provider message), and
   revalidation of the list pages. Owner ids are never accepted from the
   client — there is no parameter for one. */

const SAVE_FAILED = "We couldn't save that. Please try again.";

function fail(code: ActionErrorCode, error?: string): { ok: false; error: string; code: ActionErrorCode } {
  const copy: Record<ActionErrorCode, string> = {
    auth: "Your session has expired. Please sign in again.",
    pending: "Event planning is available once your community access is approved.",
    conflict: "This event changed in another window. We've reloaded the latest version — please check and try again.",
    invalid: "Some of those details couldn't be saved. Please check them and try again.",
    limit: "You've reached the limit for this list.",
    unknown: SAVE_FAILED,
  };
  return { ok: false, error: error ?? copy[code], code };
}

function fromPgError(error: { code?: string; hint?: string } | null): { ok: false; error: string; code: ActionErrorCode } {
  switch (error?.code) {
    case "42501":
      return fail("auth", "This event isn't available.");
    case "40001":
    case "PT409":
      return fail("conflict");
    case "22023":
    case "22P02":
    case "22007":
    case "22008":
    case "23514":
      return fail("invalid");
    case "P0001":
      return fail(
        "limit",
        error.hint === "event_limit"
          ? "You've reached the limit of 100 events. Delete or archive an old one to make room."
          : "This event has reached its task limit.",
      );
    default:
      return fail("unknown");
  }
}

type ApprovedSession = Extract<Awaited<ReturnType<typeof getPlanningSession>>, { ok: true }>;

async function session(): Promise<{ error: ReturnType<typeof fail> } | { s: ApprovedSession }> {
  const s = await getPlanningSession();
  if (!s.ok) return { error: fail(s.reason) };
  return { s };
}

function revalidateLists(eventId?: string) {
  revalidatePath("/my-events");
  revalidatePath("/dashboard");
  if (eventId) revalidatePath(`/my-events/${eventId}`);
}

/* ---- schemas ------------------------------------------------------------ */

const uuid = z.string().refine(isUuid, "invalid id");
const stage = z.enum(STAGE_KEYS);
const shortText = (max: number) => z.string().trim().max(max).nullable();

const planSchema = z
  .record(z.string(), z.string().max(6000).nullable())
  .refine((o) => Object.keys(o).every((k) => (PLAN_SECTION_KEYS as readonly string[]).includes(k)), "invalid section");

const decisionSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().min(1).max(500),
  stage,
  status: z.enum(["confirmed", "suggested"]),
  subject: z.literal("attendance").optional(),
  value: z.number().int().min(1).max(100000).optional(),
  replaces: z.string().min(1).max(40).optional(),
}).refine((d) => (d.subject === "attendance") === (d.value !== undefined), "invalid structured decision");

const patchSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    category: shortText(80),
    description: shortText(2000),
    purpose: shortText(1500),
    audience: shortText(1500),
    expected_attendance: z.number().int().min(1).max(100000).nullable(),
    budget_amount: z.number().min(0).max(9_999_999_999).nullable(),
    currency: z.string().regex(/^[A-Za-z]{3}$/).nullable(),
    event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    timezone: shortText(64),
    venue: shortText(300),
    location: shortText(300),
    languages: shortText(200),
    accessibility: shortText(1000),
    current_stage: stage,
    plan: planSchema,
    decisions: z.array(decisionSchema).max(60),
    open_questions: z
      .array(z.object({ id: z.string().min(1).max(40), text: z.string().trim().min(1).max(300), stage }))
      .max(12),
    proposals: z
      .array(
        z.object({
          id: z.string().min(1).max(40),
          field: z.string(),
          value: z.union([z.string().max(2000), z.number()]),
          note: z.string().max(300).optional(),
        }),
      )
      .max(20),
    summary: shortText(2000),
    next_step: shortText(400),
  })
  .partial()
  .strict();

/* Empty strings mean "clear this", which the database stores as NULL. */
function normalisePatch(patch: EventPatch): EventPatch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    out[k] = typeof v === "string" && v.trim() === "" && k !== "title" ? null : v;
  }
  if (typeof out.currency === "string") out.currency = out.currency.toUpperCase();
  return out as EventPatch;
}

/* ---- create ------------------------------------------------------------- */

const createSchema = z.object({
  clientId: uuid,
  firstMessage: z.string().trim().max(2000).optional(),
  category: z.string().trim().max(80).optional(),
  /* "ai": store the first message as the opening chat turn (the workspace
     then asks the assistant to reply). "guided": store it as the event
     description, answering the guided opening question. */
  mode: z.enum(["ai", "guided"]),
});

function provisionalTitle(category: string | undefined, now = new Date()): string {
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(now);
  return category ? `${category} · ${date}` : `New event · ${date}`;
}

export async function createEventAction(input: z.input<typeof createSchema>): Promise<ActionResult<{ eventId: string }>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase } = auth.s;
  const { clientId, firstMessage, category, mode } = parsed.data;
  const first = firstMessage?.trim() || undefined;

  const { data: eventId, error } = await supabase.rpc("planning_create_event", {
    p_client_id: clientId,
    p_title: provisionalTitle(category),
    p_category: category ?? null,
    p_first_message: mode === "ai" ? (first ?? null) : null,
  });
  if (error || typeof eventId !== "string") return fromPgError(error);

  if (mode === "guided" && first) {
    const q = findQuestion("idea-description")!;
    const { error: gErr } = await supabase.rpc("planning_save_guided_answer", {
      p_event_id: eventId,
      p_expected_version: null,
      p_patch: { description: first.slice(0, 2000) },
      p_question_client_id: eventId,
      p_question: q.prompt,
      p_answer_client_id: clientId,
      p_answer: first,
    });
    if (gErr) {
      // Keep the same create key available for a retry of the second write.
      revalidateLists();
      return fail("unknown", "The event was created, but its description could not be confirmed. Try again here to save it to the same event.");
    }
  }

  revalidateLists();
  return { ok: true, data: { eventId } };
}

/* ---- update ------------------------------------------------------------- */

/* The saved version, compared before writing (see version-conflict.ts). The
   database still decides; an unreadable row is left for it to refuse. */
async function movedOn(supabase: SupabaseClient, eventId: string, expected: number | null): Promise<boolean> {
  if (expected === null) return false;
  const { data } = await supabase.from("planning_events").select("version").eq("id", eventId).maybeSingle();
  return typeof data?.version === "number" && data.version !== expected;
}

export async function updateEventAction(
  eventId: string,
  expectedVersion: number | null,
  patch: EventPatch,
): Promise<ActionResult<{ version: number; bundle: EventBundle | null }>> {
  if (!isUuid(eventId)) return fail("invalid");
  if (expectedVersion !== null && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) return fail("invalid");
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success || Object.keys(parsed.data).length === 0) return fail("invalid");

  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;

  if (await movedOn(supabase, eventId, expectedVersion)) return fail("conflict");
  const { data, error } = await supabase.rpc("planning_update_event", {
    p_event_id: eventId,
    p_expected_version: expectedVersion,
    p_patch: normalisePatch(parsed.data as EventPatch),
  }).abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
  // On "conflict" the client calls reloadEventAction and reconciles.
  if (error) return fromPgError(error);
  const row = (Array.isArray(data) ? data[0] : data) as { version: number } | undefined;
  if (!row) return fail("unknown");

  // Event + tasks only: a plan edit never changes the conversation.
  const bundle = await loadEventBundle(supabase, userId, eventId, 0);
  revalidateLists(eventId);
  return { ok: true, data: { version: row.version, bundle } };
}

/* Re-read approved catalogue metadata at save time. No client-supplied title
   is accepted and the owner's event/version are checked under session RLS. */
export async function acceptCatalogueAction(eventId: string, expectedVersion: number, ids: string[]): Promise<ActionResult<EventBundle>> {
  if (!isUuid(eventId) || !Number.isInteger(expectedVersion) || expectedVersion < 1 || !Array.isArray(ids) || ids.length < 1 || ids.length > 3 || !ids.every(isUuid) || new Set(ids).size !== ids.length) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;
  const bundle = await loadEventBundle(supabase, userId, eventId, 0);
  if (!bundle || bundle.event.status === "archived") return fail("auth");
  if (bundle.event.version !== expectedVersion) return fail("conflict");
  const server = createServiceClient();
  if (!server) return fail("unknown");
  const { data, error } = await server.rpc("darb_ai_catalogue_read");
  if (error || !Array.isArray(data)) return fail("unknown");
  const selected = selectCatalogueIds(ids, data);
  if (!selected) return fail("invalid", "A selected resource is no longer available. Please review again.");
  const stored = await server.rpc("planning_server_accept_resources", { p_user_id: userId, p_event_id: eventId, p_version: expectedVersion, p_ids: ids, p_metadata: selected.map(({ id, title, collection, category }) => ({ id, title, collection, category })) });
  if (stored.error) return fromPgError(stored.error);
  const fresh = await loadEventBundle(supabase, userId, eventId);
  if (!fresh || !fresh.event.acceptedResources) return fail("unknown", "The resource was saved, but could not be loaded. Reopen the event.");
  return { ok: true, data: fresh };
}

export async function removeCatalogueAction(eventId: string, expectedVersion: number, resourceId: string): Promise<ActionResult<EventBundle>> {
  if (!isUuid(eventId) || !isUuid(resourceId) || !Number.isInteger(expectedVersion) || expectedVersion < 1) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;
  if (await movedOn(supabase, eventId, expectedVersion)) return fail("conflict");
  const { error } = await supabase.rpc("planning_remove_resource", { p_event_id: eventId, p_version: expectedVersion, p_resource_id: resourceId });
  if (error) return fromPgError(error);
  const bundle = await loadEventBundle(supabase, userId, eventId);
  if (!bundle || !bundle.event.acceptedResources) return fail("unknown");
  return { ok: true, data: bundle };
}

/* Re-read an event (after a conflict, or to refresh after streaming). */
export async function reloadEventAction(eventId: string): Promise<ActionResult<EventBundle>> {
  if (!isUuid(eventId)) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  // A streaming refresh needs pending drafts even though it doesn't reload messages.
  const bundle = await loadEventBundle(auth.s.supabase, auth.s.userId, eventId, 0, true);
  if (!bundle) return fail("auth", "This event isn't available.");
  return { ok: true, data: bundle };
}

export async function resolvePendingDraftAction(eventId: string, draftId: string, accept: boolean, edited: PlanningEvent["plan"] | null, attendance?: { proposalId: string; decisionId: string; current: number }): Promise<ActionResult<EventBundle>> {
  if (!isUuid(eventId) || !isUuid(draftId) || typeof accept !== "boolean") return fail("invalid");
  if (attendance && (!accept || typeof attendance.proposalId !== "string" || !attendance.proposalId || attendance.proposalId.length > 40 || typeof attendance.decisionId !== "string" || !attendance.decisionId || attendance.decisionId.length > 40 || !Number.isInteger(attendance.current) || attendance.current < 1 || attendance.current > 100000)) return fail("invalid");
  const parsed = edited === null ? null : planSchema.safeParse(edited);
  if (parsed && !parsed.success) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;
  const own = await loadEventBundle(supabase, userId, eventId, 0);
  if (!own) return fail("auth", "This event isn't available.");
  const draft = await supabase.from("planning_pending_drafts").select("id,draft").eq("event_id", eventId).eq("id", draftId).maybeSingle();
  if (draft.error || !draft.data) return fail("auth", "This update isn't available.");
  const proposed = parsed?.data ?? draft.data.draft as PlanningEvent["plan"];
  if (accept && !attendance && own.event.proposals.some((p) => p.field === "expected_attendance")) {
    return fail("conflict", "Review the pending attendance change before saving this update.");
  }
  if (accept && replacesLegacyCatalogueNotes(own.event.plan.programme, proposed.programme)) {
    return fail("conflict", "Older library notes are embedded in the programme. Review and reconcile them manually before replacing it.");
  }
  const { error } = attendance ? await supabase.rpc("planning_resolve_draft_attendance", { p_draft_id: draftId, p_edited: parsed?.data ?? null, p_proposal_id: attendance.proposalId, p_decision_id: attendance.decisionId, p_reviewed_attendance: attendance.current }) : await supabase.rpc("planning_resolve_draft", { p_draft_id: draftId, p_accept: accept, p_edited: parsed?.data ?? null });
  if (error) return fromPgError(error);
  const bundle = await loadEventBundle(supabase, userId, eventId);
  if (!bundle) return fail("unknown");
  revalidateLists(eventId);
  return { ok: true, data: bundle };
}

/* The database does not have a function from a migration that has not been
   applied yet. */
const isMissing = (error: { code?: string } | null) => error?.code === "PGRST202" || error?.code === "42883";

const reviewSchema = z.object({
  eventId: uuid,
  expectedVersion: z.number().int().min(1),
  patch: patchSchema,
  acceptDrafts: z.array(uuid).max(20),
  dismissDrafts: z.array(uuid).max(20),
  acceptTasks: z.array(uuid).max(60),
  dismissTasks: z.array(uuid).max(60),
  taskRevisions: z.array(z.object({ id: uuid, old_title: z.string().min(1).max(300), new_title: z.string().trim().min(1).max(300), status: z.literal("todo") })).max(100).default([]),
}).strict();

const ATTENDED: Partial<Record<keyof EventPatch, keyof PlanningEvent>> = {
  expected_attendance: "expectedAttendance", budget_amount: "budgetAmount", currency: "currency", event_date: "eventDate",
  start_time: "startTime", end_time: "endTime", venue: "venue", location: "location",
};

/* A second tap, or a retry after a lost answer, finds the work already done. */
function reviewAlreadySaved(bundle: EventBundle, input: z.infer<typeof reviewSchema>): boolean {
  const { event, tasks, pendingDrafts } = bundle;
  const drafts = new Set([...input.acceptDrafts, ...input.dismissDrafts]);
  if (!pendingDrafts || pendingDrafts.some((d) => drafts.has(d.id))) return false;
  if (tasks.some((t) => t.status === "suggested" && (input.acceptTasks.includes(t.id) || input.dismissTasks.includes(t.id)))) return false;
  if (input.taskRevisions.some((r) => !tasks.some((t) => t.id === r.id && t.status === "todo" && t.title === r.new_title))) return false;
  for (const [key, prop] of Object.entries(ATTENDED)) {
    const wanted = (input.patch as Record<string, unknown>)[key];
    if (wanted !== undefined && wanted !== event[prop!]) return false;
  }
  if (Object.entries(input.patch.plan ?? {}).some(([k, v]) => (event.plan[k as keyof PlanningEvent["plan"]] ?? "").trim() !== (v ?? "").trim())) return false;
  const texts = new Set(event.decisions.filter((d) => d.status === "confirmed").map((d) => d.text));
  if ((input.patch.decisions ?? []).some((d) => d.status === "confirmed" && !texts.has(d.text))) return false;
  if (input.patch.proposals && event.proposals.length > input.patch.proposals.length) return false;
  return true;
}

/* Saves one review: details, sections, decisions, drafts and tasks together.
   Migration 0049 is required so draft validation and saving are atomic. */
export async function applyReviewAction(input: z.input<typeof reviewSchema>): Promise<ActionResult<EventBundle>> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;
  const d = parsed.data;
  const current = await loadEventBundle(supabase, userId, d.eventId, 0, true);
  if (!current) return fail("auth", "This event isn't available.");
  if (d.patch.plan && replacesLegacyCatalogueNotes(current.event.plan.programme, d.patch.plan.programme)) {
    return fail("invalid", "Older library notes are embedded in the programme. Review and reconcile them manually before replacing it.");
  }
  const patch = normalisePatch(d.patch as EventPatch);
  const finish = async (): Promise<ActionResult<EventBundle>> => {
    const bundle = await loadEventBundle(supabase, userId, d.eventId, 0, true);
    if (!bundle) return fail("unknown", "Your changes were saved, but the plan couldn't be reloaded. Refresh the page.");
    revalidateLists(d.eventId);
    return { ok: true, data: bundle };
  };

  if (current.event.version !== d.expectedVersion) return reviewAlreadySaved(current, d) ? finish() : fail("conflict");
  const applied = await supabase.rpc(d.taskRevisions.length ? "planning_apply_review_with_task_revisions" : "planning_apply_review", {
    p_event_id: d.eventId, p_expected_version: d.expectedVersion, p_patch: patch,
    p_accept_drafts: d.acceptDrafts, p_dismiss_drafts: d.dismissDrafts, p_accept_tasks: d.acceptTasks, p_dismiss_tasks: d.dismissTasks,
    ...(d.taskRevisions.length ? { p_task_revisions: d.taskRevisions } : {}),
  }).abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
  if (!applied.error) return finish();
  if (isVersionConflict(applied.error) && reviewAlreadySaved(current, d)) return finish();
  // A non-atomic fallback could save stale draft text before validating the
  // stored baseline. Keep the review pending until the migration is present.
  if (isMissing(applied.error)) return fail("unknown", "Review saving is temporarily unavailable. Your suggestions are still waiting.");
  return fromPgError(applied.error);
}

/* Library matches or an update notice the organiser has dealt with. */
export async function dismissReplyExtrasAction(messageId: string, what: "matches" | "notice"): Promise<ActionResult> {
  if (!isUuid(messageId) || (what !== "matches" && what !== "notice")) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { error } = await auth.s.supabase.rpc("planning_dismiss_reply_extras", { p_message_id: messageId, p_what: what });
  // Nothing was stored for this reply, so nothing can come back.
  if (error && !isMissing(error) && error.code !== "42501") return fromPgError(error);
  return { ok: true, data: null };
}

export async function transitionDecisionAction(eventId: string, expectedVersion: number, decisionId: string, replacement: string | null, attendance: number | null): Promise<ActionResult<EventBundle>> {
  if (!isUuid(eventId) || !Number.isInteger(expectedVersion) || expectedVersion < 1 || typeof decisionId !== "string" || decisionId.length < 1 || decisionId.length > 40 ||
    (replacement !== null && (typeof replacement !== "string" || !replacement.trim() || replacement.trim().length > 500)) ||
    (attendance !== null && (!Number.isInteger(attendance) || attendance < 1 || attendance > 100000 || replacement === null))) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;
  if (await movedOn(supabase, eventId, expectedVersion)) return fail("conflict");
  const { error } = await supabase.rpc("planning_transition_decision", { p_event_id: eventId, p_expected_version: expectedVersion, p_decision_id: decisionId, p_replacement: replacement?.trim() ?? null, p_attendance: attendance });
  if (error) return fromPgError(error);
  const bundle = await loadEventBundle(supabase, userId, eventId);
  if (!bundle) return fail("unknown");
  revalidateLists(eventId);
  return { ok: true, data: bundle };
}

/* ---- status / delete ---------------------------------------------------- */

const statusSchema = z.enum(["draft", "planning", "ready", "completed", "archived", "restore"]);

export async function setEventStatusAction(
  eventId: string,
  status: z.input<typeof statusSchema>,
): Promise<ActionResult<{ status: string; version: number }>> {
  const parsed = statusSchema.safeParse(status);
  if (!isUuid(eventId) || !parsed.success) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;

  const { data, error } = await auth.s.supabase.rpc("planning_set_status", {
    p_event_id: eventId,
    p_status: parsed.data,
  });
  if (error) return fromPgError(error);
  const row = (Array.isArray(data) ? data[0] : data) as { status: string; version: number } | undefined;
  if (!row) return fail("unknown");
  revalidateLists(eventId);
  return { ok: true, data: row };
}

export async function deleteEventAction(eventId: string, confirmation: string): Promise<ActionResult> {
  if (!isUuid(eventId) || confirmation !== "delete") return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { error } = await auth.s.supabase.rpc("planning_delete_event", {
    p_event_id: eventId,
    p_confirm: "delete",
  });
  if (error) return fromPgError(error);
  revalidateLists();
  return { ok: true, data: null };
}

/* ---- tasks -------------------------------------------------------------- */

const taskSchema = z.object({
  eventId: uuid,
  taskId: uuid.nullable(),
  clientId: uuid.nullable(),
  title: z.string().trim().min(1).max(300),
  stage,
  status: z.enum(["suggested", "todo", "done"]),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export async function upsertTaskAction(input: z.input<typeof taskSchema>): Promise<ActionResult<{ taskId: string }>> {
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  if (!parsed.data.taskId && !parsed.data.clientId) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const d = parsed.data;
  const { data, error } = await auth.s.supabase.rpc("planning_upsert_task", {
    p_event_id: d.eventId,
    p_task_id: d.taskId,
    p_client_id: d.clientId,
    p_title: d.title,
    p_stage: d.stage,
    p_status: d.status,
    p_due_date: d.dueDate ?? null,
  });
  if (error || typeof data !== "string") return fromPgError(error);
  revalidateLists(d.eventId);
  return { ok: true, data: { taskId: data } };
}

export async function deleteTaskAction(eventId: string, taskId: string): Promise<ActionResult> {
  if (!isUuid(eventId) || !isUuid(taskId)) return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { error } = await auth.s.supabase.rpc("planning_delete_task", { p_task_id: taskId });
  if (error) return fromPgError(error);
  revalidateLists(eventId);
  return { ok: true, data: null };
}

/* ---- guided planning ---------------------------------------------------- */

const guidedSchema = z.object({
  eventId: uuid,
  expectedVersion: z.number().int().min(1).nullable(),
  questionId: z.string().min(1).max(60),
  answer: z.string().max(4000),
  currency: z.string().max(3).nullable().optional(),
  questionClientId: uuid,
  answerClientId: uuid,
});

export async function saveGuidedAnswerAction(
  input: z.input<typeof guidedSchema>,
): Promise<ActionResult<{ version: number; bundle: EventBundle | null }>> {
  const parsed = guidedSchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const d = parsed.data;
  const q = findQuestion(d.questionId);
  if (!q) return fail("invalid");

  const auth = await session();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth.s;

  // Validate the answer server-side against the CURRENT plan text.
  const current = q.plan ? await loadEventBundle(supabase, userId, d.eventId, 0) : null;
  if (q.plan && !current) return fail("auth", "This event isn't available.");
  if (current) {
    const saved = await supabase.from("planning_messages").select("id")
      .eq("event_id", d.eventId).eq("client_id", d.answerClientId).eq("role", "user").maybeSingle();
    if (saved.error) return fromPgError(saved.error);
    if (saved.data) {
      return { ok: true, data: { version: current.event.version, bundle: await loadEventBundle(supabase, userId, d.eventId) } };
    }
  }
  const answer = parseGuidedAnswer(q, d.answer, {
    currency: d.currency ?? null,
    existingPlanText: q.plan ? current?.event.plan[q.plan] ?? null : null,
  });
  if (!answer.ok) return fail("invalid", answer.error);

  if (current && d.expectedVersion && current.event.version !== d.expectedVersion) return fail("conflict");
  const { data, error } = await supabase.rpc("planning_save_guided_answer", {
    p_event_id: d.eventId,
    p_expected_version: d.expectedVersion ?? current?.event.version ?? null,
    p_patch: answer.patch,
    p_question_client_id: d.questionClientId,
    p_question: q.prompt,
    p_answer_client_id: d.answerClientId,
    p_answer: answer.display,
  });
  if (error) return fromPgError(error);
  const row = (Array.isArray(data) ? data[0] : data) as { version: number } | undefined;
  if (!row) return fail("unknown");
  const bundle = await loadEventBundle(supabase, userId, d.eventId);
  revalidateLists(d.eventId);
  return { ok: true, data: { version: row.version, bundle } };
}

/* ---- AI consent --------------------------------------------------------- */

export async function setAiConsentAction(granted: boolean): Promise<ActionResult<{ granted: boolean }>> {
  if (typeof granted !== "boolean") return fail("invalid");
  const auth = await session();
  if ("error" in auth) return auth.error;
  const { error } = await auth.s.supabase.rpc("planning_set_ai_consent", {
    p_version: AI_CONSENT_VERSION,
    p_granted: granted,
  });
  if (error) return fromPgError(error);
  return { ok: true, data: { granted } };
}
