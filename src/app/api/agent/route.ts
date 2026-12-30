import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { betaPolicy } from "@/lib/planning/beta";
import { createServiceClient } from "@/lib/supabase/service";
import { AI_CONSENT_VERSION, checkAiEligibility } from "@/lib/planning/ai/config";
import { createGeminiProvider, isValidModelName } from "@/lib/planning/ai/gemini";
import { AiProviderError, type AiProviderErrorCode } from "@/lib/planning/ai/provider";
import { StreamSplitter } from "@/lib/planning/ai/stream-split";
import { buildSystemInstruction } from "@/lib/planning/ai/system-instruction";
import { explicitAttendance, explicitAttendanceExperimentEnabled, isExplicitAttendanceChange } from "@/lib/planning/explicit-facts";
import { catalogueCard, catalogueContext, matchesForReply, rankCatalogue, selectCatalogueIds, wantsCatalogue, type CatalogueItem } from "@/lib/planning/catalogue";
import { buildModelContext, mergeAiUpdate, selectRecentMessages } from "@/lib/planning/memory";
import { isRtlText } from "@/lib/planning/format";
import { asksForActions, outstandingTasks } from "@/lib/planning/open-items";
import { requestedChanges } from "@/lib/planning/reconcile";
import { computeProgress } from "@/lib/planning/progress";
import { getPlanningSession, isUuid, loadEventBundle, mapExtras, readServerAiConfig, type ExtrasRow } from "@/lib/planning/queries";
import { isVersionConflict, SAVE_TIMEOUT_MS } from "@/lib/planning/version-conflict";
import { redactSensitive } from "@/lib/planning/redact";
import { readableReply } from "@/lib/planning/ai/internal-data";
import { choicesForReply, readAiUpdate } from "@/lib/planning/updates";
import type { AgentErrorCode, AgentStreamEvent } from "@/lib/planning/types";

/* POST /api/agent — the Event Planning Assistant (EP1).

   The integration architecture the owner specified:

     chat UI → this Route Handler → [auth · approval · event ownership ·
     validation · rate limit · system instruction · event memory] → Gemini
     (streaming) → streamed back to the chat UI.

   Order of gates, each failing closed with a neutral message:
     1. live AI configured (config.ts) — checked first so a request never
        touches the database when AI is off. No location check of any kind;
     2. a signed-in session (401) and live approval (403);
     3. a strict, size-capped JSON body (zod);
     4. AI-processing consent at the current version (428);
     5. planning_claim_ai_turn: event ownership + approval in the database,
        one in-flight reply per event, the shared per-user rate limit, and
        duplicate prevention on the client's message id — the user's message
        is stored here, exactly once.
   Only then is the provider called, with the server-side system instruction,
   the event's structured memory and a bounded window of recent turns — all
   loaded from Supabase on the server and redacted. Nothing the client sends
   is used as an instruction, an owner id or conversation history.

   The reply streams to the client as newline-delimited JSON
   (AgentStreamEvent). The client may cancel (Stop generating); a disconnect
   or timeout aborts the upstream request, and whatever text had arrived is
   saved as an interrupted reply so Retry can regenerate it (same assistant
   client id → the interrupted reply is replaced, not duplicated).

   GEMINI_API_KEY is read in readServerAiConfig() on the server and is passed
   only to the provider module. It is never returned, logged or sent to the
   browser. Provider errors are mapped to codes; raw bodies never leave. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 16 * 1024;

const bodySchema = z
  .object({
    eventId: z.string().refine(isUuid),
    clientMessageId: z.string().refine(isUuid),
    assistantClientId: z.string().refine(isUuid),
    message: z.string().trim().min(1).max(2000),
  })
  .strict()
  .refine(({ clientMessageId, assistantClientId }) => clientMessageId !== assistantClientId);

/* "Choose Review plan update" and the like: a promise that an update came. */
const POINTS_TO_UPDATE = /review (?:the |your )?plan update|راجع(?:وا)? تحديث الخطة/iu;

const NO_STORE = { "Cache-Control": "no-store" };

function errorJson(status: number, code: AgentErrorCode, message: string, retryable = false) {
  const body: AgentStreamEvent = { type: "error", code, message, retryable };
  return NextResponse.json(body, { status, headers: NO_STORE });
}

const COPY: Record<string, string> = {
  ai_unavailable: "The assistant isn't available right now. Your conversation is here; please try again shortly.",
  quota: "The assistant has reached its free usage limit for now. Your plan is saved — keep going with guided planning and try the assistant again later.",
  rate_limited: "The assistant is busy right now. Please wait a minute and try again.",
  timeout: "The assistant took too long to reply. Your message is saved — try again.",
  network: "We couldn't reach the assistant. Your message is saved — try again.",
  blocked: "The assistant couldn't respond to that. Try rephrasing your message.",
  provider: "The assistant couldn't finish that reply. Your message is saved — try again.",
  save_failed: "The reply couldn't be saved. Please try again.",
};

function mapProviderError(code: AiProviderErrorCode): { code: AgentErrorCode; retryable: boolean } {
  switch (code) {
    case "quota":
      return { code: "quota", retryable: false };
    case "rate_limited":
      return { code: "rate_limited", retryable: true };
    case "timeout":
      return { code: "timeout", retryable: true };
    case "network":
    case "unavailable":
      return { code: "network", retryable: true };
    case "blocked":
      return { code: "blocked", retryable: false };
    case "bad_response":
      return { code: "provider", retryable: true };
    default:
      // not_configured · auth · model_unavailable · a provider-side refusal
      // ("region"): an operator problem, not
      // the partner's — same neutral copy, no retry loop.
      return { code: "ai_unavailable", retryable: false };
  }
}

export async function POST(request: NextRequest) {
  // 1. Configuration only (no location check).
  if (!betaPolicy().ready) return errorJson(503, "ai_unavailable", COPY.ai_unavailable);
  const config = readServerAiConfig();
  const eligibility = checkAiEligibility(config, isValidModelName);
  if (!eligibility.ok) return errorJson(503, "ai_unavailable", COPY.ai_unavailable);

  // 2. Session + live approval.
  const session = await getPlanningSession();
  if (!session.ok) {
    return session.reason === "auth"
      ? errorJson(401, "unauthenticated", "Your session has expired. Please sign in again.")
      : errorJson(403, "pending", "Darb is available to invited organisers with approved Beta accounts.");
  }
  const { supabase } = session;
  const user = { id: session.userId };

  // 3. Body: size-capped, strict.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return errorJson(413, "invalid", "That message is too long.");
  let raw = "";
  let bytes = 0;
  const reader = request.body?.getReader();
  if (!reader) return errorJson(400, "invalid", "That message couldn't be read.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return errorJson(413, "invalid", "That message is too long.");
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    return errorJson(400, "invalid", "That message couldn't be read.");
  } finally {
    reader.releaseLock();
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return errorJson(400, "invalid", "That message couldn't be read.");
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return errorJson(400, "invalid", "Please write a message of up to 2,000 characters.");
  const { eventId, clientMessageId, assistantClientId, message } = parsed.data;

  // 4. Consent at the current version.
  const { data: consent } = await supabase
    .from("planning_user_settings")
    .select("ai_consent_version,ai_consent_at")
    .eq("user_id", user.id)
    .maybeSingle();
  const c = consent as { ai_consent_version: string | null; ai_consent_at: string | null } | null;
  if (!c?.ai_consent_at || c.ai_consent_version !== AI_CONSENT_VERSION) {
    return errorJson(428, "consent_required", "Please review how the assistant uses your information first.");
  }

  // Archived events are read-only until restored.
  const { data: statusRow } = await supabase
    .from("planning_events")
    .select("status")
    .eq("id", eventId)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!statusRow) return errorJson(404, "not_found", "This event isn't available.");
  if ((statusRow as { status: string }).status === "archived") {
    return errorJson(409, "invalid", "Restore this event to keep planning.");
  }

  // 5. Claim the turn through the server-trusted boundary (migration 0036):
  //    the AI-turn RPCs accept only the server role. The user id passed is
  //    the one verified above by auth.getUser(); ownership, approval,
  //    consent version, per-user quota and the project-wide cap are all
  //    re-checked in the database from the server-owned policy. Every READ
  //    below stays on the partner's own session under RLS.
  const server = createServiceClient();
  if (!server) return errorJson(503, "ai_unavailable", COPY.ai_unavailable);
  const { data: claimRows, error: claimError } = await server.rpc("planning_server_claim_ai_turn", {
    p_user_id: user.id,
    p_event_id: eventId,
    p_client_id: clientMessageId,
    p_content: message,
  });
  if (claimError) {
    return claimError.code === "42501"
      ? errorJson(404, "not_found", "This event isn't available.")
      : errorJson(500, "save_failed", "Your message couldn't be saved. Please try again.", true);
  }
  const claim = (Array.isArray(claimRows) ? claimRows[0] : claimRows) as
    | { status: string; turn_id: string | null; user_message_id: string | null; assistant_content: string | null; memory_saved: boolean }
    | undefined;
  if (!claim) return errorJson(500, "save_failed", "Your message couldn't be saved. Please try again.", true);

  switch (claim.status) {
    case "archived":
      return errorJson(409, "invalid", "Restore this event to keep planning.");
    case "consent_required":
      return errorJson(428, "consent_required", "Please review how the assistant uses your information first.");
    case "busy":
      return errorJson(409, "busy", "The assistant is still replying to your previous message.", true);
    case "rate_limited_minute":
      return errorJson(429, "rate_limited", "You're sending messages quickly. Please wait a minute and try again.", true);
    case "project_cap":
      return errorJson(429, "quota", COPY.quota);
    case "rate_limited_day":
      return errorJson(429, "rate_limited", "You've reached today's assistant limit. Guided planning is still available, and your plan is saved.");
    case "duplicate": {
      const bundle = await loadEventBundle(supabase, user.id, eventId, 0);
      // A client may have lost the completed response after the draft was
      // saved. Re-expose it without issuing a second provider request.
      const pending = claim.turn_id ? await supabase.from("planning_pending_drafts").select("id").eq("event_id", eventId).eq("turn_id", claim.turn_id).eq("state", "pending").maybeSingle() : null;
      const saved = await supabase.from("planning_messages").select("id").eq("event_id", eventId).eq("client_id", assistantClientId).eq("role", "assistant").maybeSingle();
      const savedId = saved.data ? (saved.data as { id: string }).id : null;
      const kept = savedId ? await supabase.from("planning_reply_extras").select("message_id,choices,matches,update_status").eq("message_id", savedId).maybeSingle() : null;
      const done: AgentStreamEvent = {
        ...(kept && !kept.error && kept.data ? mapExtras(kept.data as ExtrasRow) : {}),
        type: "done",
        messageId: savedId,
        clientId: assistantClientId,
        event: bundle?.event ?? null,
        tasks: bundle?.tasks ?? null,
        memorySaved: claim.memory_saved,
        duplicate: true,
        reply: claim.assistant_content ? readableReply(claim.assistant_content) : undefined,
        draftStored: Boolean(pending && !pending.error && pending.data),
      };
      return new Response(`${JSON.stringify(done)}\n`, {
        headers: { "Content-Type": "application/x-ndjson; charset=utf-8", ...NO_STORE },
      });
    }
    case "ok":
      break;
    default:
      return errorJson(500, "save_failed", "Your message couldn't be saved. Please try again.", true);
  }
  const turnId = claim.turn_id!;
  const userMessageId = claim.user_message_id;

  // Load the authorised context from the database (never from the client).
  let bundle = await loadEventBundle(supabase, user.id, eventId, 40);
  const retired = (bundle?.decisionHistory ?? []).map((h) => h.decision);
  if (!bundle) {
    await server.rpc("planning_server_finish_ai_turn", {
      p_user_id: user.id, p_turn_id: turnId, p_status: "failed", p_assistant_client_id: null,
      p_assistant_content: null, p_interrupted: false, p_error_code: "context_load",
    });
    return errorJson(500, "save_failed", "Your plan couldn't be loaded. Please try again.", true);
  }

  // Preserve a narrow, explicit attendance statement independently of the AI
  // response. A manual value changes only on an explicit change command. The
  // server RPC rechecks ownership, approval and optimistic version; retries
  // that already saved the same value do nothing.
  // The proposed RPC is not deployed. Enable this experiment explicitly in
  // local development only after its migration is approved and installed.
  const attendance = explicitAttendanceExperimentEnabled(process.env) ? explicitAttendance(message) : null;
  if (attendance !== null && (bundle.event.fieldSources.expected_attendance !== "manual" || isExplicitAttendanceChange(message)) && bundle.event.expectedAttendance !== attendance) {
    const { error } = await server.rpc("planning_server_save_explicit_attendance", {
      p_user_id: user.id, p_turn_id: turnId,
      p_expected_version: bundle.event.version, p_attendance: attendance,
      p_explicit_change: isExplicitAttendanceChange(message),
    });
    if (error) {
      await server.rpc("planning_server_finish_ai_turn", {
        p_user_id: user.id, p_turn_id: turnId, p_status: "failed", p_assistant_client_id: null,
        p_assistant_content: null, p_interrupted: false, p_error_code: "memory_save",
      });
      return errorJson(500, "save_failed", "Your message was saved, but the attendance update could not be saved. Please retry.", true);
    }
    bundle = await loadEventBundle(supabase, user.id, eventId, 40) ?? bundle;
  }

  // History ends at the message being answered; an interrupted reply being
  // regenerated (same assistant client id) is left out.
  const cut = bundle.messages.findIndex((m) => m.id === userMessageId);
  const history = (cut === -1 ? bundle.messages : bundle.messages.slice(0, cut + 1)).filter(
    (m) => m.clientId !== assistantClientId,
  );
  const turns = selectRecentMessages(history, 12, 6000, bundle.event.expectedAttendance);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    turns.push({ role: "user", text: redactSensitive(message).text });
  }
  // The curated TEST projection is optional. Failure leaves ordinary planning
  // available; the full Program member RPC is never used for model context.
  const accepted = bundle.event.acceptedResources ?? [];
  let matches: CatalogueItem[] = [];
  let currentAccepted = accepted;
  if (wantsCatalogue(message)) {
    try {
      const result = await server.rpc("darb_ai_catalogue_read");
      if (!result.error) {
        const theme = [bundle.event.title, bundle.event.category, bundle.event.purpose, bundle.event.audience, bundle.event.description].filter(Boolean).join(" ");
        matches = rankCatalogue(message, result.data, theme);
        // A resource withdrawn from the Library is not recommended again. It
        // stays in the plan until the organiser removes it.
        currentAccepted = accepted.filter((item) => {
          const current = selectCatalogueIds([item.id], result.data)?.[0];
          return current?.title === item.title && current.collection === item.collection && current.category === item.category;
        });
      }
    } catch {
      // No catalogue data is required for a normal assistant turn.
    }
  }
  const requested = requestedChanges(message, bundle.event);
  const systemInstruction = buildSystemInstruction(
    buildModelContext({ ...bundle.event, acceptedResources: currentAccepted }, bundle.tasks, computeProgress(bundle.event, bundle.tasks), requested),
  ) + catalogueContext(matches);
  const organiserWords = history.filter((m) => m.role === "user").slice(-12).map((m) => m.content).concat(message).join("\n");

  const provider = createGeminiProvider({ apiKey: config.apiKey!, model: config.model! });
  const upstream = new AbortController();
  let clientGone = false;
  let timedOut = false;
  const onClientAbort = () => {
    clientGone = true;
    upstream.abort();
  };
  request.signal.addEventListener("abort", onClientAbort, { once: true });
  if (request.signal.aborted) onClientAbort();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (ev: AgentStreamEvent) => {
        if (closed || clientGone) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
        } catch {
          closed = true;
        }
      };

      const overall = setTimeout(() => {
        timedOut = true;
        upstream.abort();
      }, config.requestTimeoutMs);
      let firstToken: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        timedOut = true;
        upstream.abort();
      }, config.firstTokenTimeoutMs);

      const splitter = new StreamSplitter();
      let failure: { code: AgentErrorCode; retryable: boolean; reason: string } | null = null;

      let finishReason: string | null = null;

      send({ type: "start", turnId });
      try {
        const gen = provider.streamChat({
          systemInstruction,
          turns,
          maxOutputTokens: config.maxOutputTokens,
          signal: upstream.signal,
        });
        while (true) {
          const step = await gen.next();
          if (step.done) {
            finishReason = step.value.finishReason;
            break;
          }
          const piece = step.value;
          if (firstToken) {
            clearTimeout(firstToken);
            firstToken = null;
          }
          const visible = splitter.push(piece);
          if (visible) send({ type: "delta", text: visible });
        }
      } catch (err) {
        const code = err instanceof AiProviderError ? err.code : "network";
        if (code === "aborted" || upstream.signal.aborted) {
          failure = timedOut
            ? { code: "timeout", retryable: true, reason: "timeout" }
            : { code: "cancelled", retryable: true, reason: "cancelled" };
        } else {
          const mapped = mapProviderError(code);
          failure = { ...mapped, reason: code };
        }
        // Operational signal only: a code, never content or provider text.
        console.error(`[agent] turn_failed reason=${failure.reason}`);
      } finally {
        clearTimeout(overall);
        if (firstToken) clearTimeout(firstToken);
        request.signal.removeEventListener("abort", onClientAbort);
      }

      const end = splitter.finish();
      if (end.tail) send({ type: "delta", text: end.tail });
      const replyText = end.visibleText;

      if (!failure && !replyText) failure = { code: "provider", retryable: true, reason: "empty" };

      if (failure) {
        // Keep any partial reply, marked interrupted, so Retry can replace it.
        await server.rpc("planning_server_finish_ai_turn", {
          p_user_id: user.id,
          p_turn_id: turnId,
          p_status: failure.code === "cancelled" ? "cancelled" : "failed",
          p_assistant_client_id: replyText ? assistantClientId : null,
          p_assistant_content: replyText || null,
          p_interrupted: Boolean(replyText),
          p_error_code: failure.reason.replace(/[^a-z_]/g, "").slice(0, 40) || "unknown",
        });
        if (failure.code !== "cancelled") {
          send({
            type: "error",
            code: failure.code,
            message: COPY[failure.code] ?? COPY.provider,
            retryable: failure.retryable,
            partial: Boolean(replyText),
          });
        }
        if (!closed) {
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }
        return;
      }

      // Save the reply first; only a database-confirmed save is reported.
      const { data: assistantMessageId, error: finishError } = await server.rpc("planning_server_finish_ai_turn", {
        p_user_id: user.id,
        p_turn_id: turnId,
        p_status: "completed",
        p_assistant_client_id: assistantClientId,
        p_assistant_content: replyText,
        p_interrupted: false,
        p_error_code: null,
      });
      if (finishError || typeof assistantMessageId !== "string") {
        console.error("[agent] save_failed stage=finish");
        send({ type: "error", code: "save_failed", message: COPY.save_failed, retryable: true, partial: true });
        if (!closed) {
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }
        return;
      }

      // Then the structured memory: validated, merged against the LATEST
      // saved copy, applied once; one retry on a concurrent edit.
      let memorySaved = true;
      const read = readAiUpdate(end.updateJson);
      const update = read.update;
      // A reply that ran out of room before its plan data, or that points to
      // an update it did not include, is reported instead of passing quietly.
      const missingUpdate = end.updateJson === null && (finishReason === "MAX_TOKENS" || POINTS_TO_UPDATE.test(replyText));
      const updateStatus = missingUpdate ? "unreadable" as const : read.status;
      let draftBaseVersion = bundle.event.version;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const latest = await loadEventBundle(supabase, user.id, eventId, 0);
        if (!latest) {
          memorySaved = false;
          break;
        }
        const merged = mergeAiUpdate(latest.event, update, () => crypto.randomUUID(), message, { organiserWords, tasks: latest.tasks, retired });
        // Asked what is left, the plan itself knows: anything still missing
        // becomes a suggested task even when the model lists it only in prose.
        const tasks = asksForActions(message)
          ? [...outstandingTasks(latest.event, [...latest.tasks, ...merged.tasks.map((t) => ({ title: t.title, status: "suggested" as const }))], isRtlText(message)).slice(0, 3), ...merged.tasks].slice(0, 5)
          : merged.tasks;
        const { data: applied, error: applyError } = await server.rpc("planning_server_apply_ai_update", {
          p_user_id: user.id,
          p_turn_id: turnId,
          p_expected_version: latest.event.version,
          p_patch: merged.patch,
          p_tasks: tasks,
        }).abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
        if (!applyError) {
          const row = Array.isArray(applied) ? applied[0] : applied;
          if (latest.event.version === bundle.event.version && typeof row?.version === "number") draftBaseVersion = row.version;
          break;
        }
        if (!isVersionConflict(applyError) || attempt === 1) {
          memorySaved = false;
          console.error(`[agent] memory_update_failed code=${applyError.code ?? "unknown"}`);
          break;
        }
      }

      let draftStored = false;
      if (update.planDraft) {
        try {
          const stored = await server.rpc("planning_server_store_draft", { p_user_id: user.id, p_turn_id: turnId, p_draft: update.planDraft, p_base_plan: bundle.event.plan, p_base_version: draftBaseVersion });
          draftStored = !stored.error && typeof stored.data === "string";
        } catch { /* The response is usable, but the proposed draft is temporary. */ }
      }
      const offered = choicesForReply(replyText, update.choices.length ? update.choices : end.inlineChoices);
      const cards = matchesForReply(replyText, matches, accepted, message).map((item) => catalogueCard(item, isRtlText(replyText)));
      if (offered.length || cards.length || updateStatus === "partial" || updateStatus === "unreadable") {
        // Kept with the reply so a refresh loses nothing. Optional: without
        // migration 0049 they simply last until the page is left.
        await server.rpc("planning_server_store_reply_extras", {
          p_user_id: user.id, p_turn_id: turnId, p_choices: offered, p_matches: cards, p_update_status: updateStatus,
        }).then(({ error }) => { if (error && error.code !== "PGRST202") console.error(`[agent] extras_failed code=${error.code ?? "unknown"}`); }, () => {});
      }
      const fresh = await loadEventBundle(supabase, user.id, eventId, 0);
      send({
        type: "done",
        messageId: typeof assistantMessageId === "string" ? assistantMessageId : null,
        clientId: assistantClientId,
        event: fresh?.event ?? null,
        tasks: fresh?.tasks ?? null,
        memorySaved,
        choices: offered.length ? offered : undefined,
        planDraft: draftStored ? undefined : update.planDraft,
        planDraftBaseVersion: !draftStored && update.planDraft ? draftBaseVersion : undefined,
        draftStored,
        catalogueMatches: cards.length ? cards : undefined,
        updateStatus,
      });
      if (!closed) {
        closed = true;
        try { controller.close(); } catch { /* already closed */ }
      }
    },
    cancel() {
      clientGone = true;
      upstream.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "X-Accel-Buffering": "no",
      ...NO_STORE,
    },
  });
}
