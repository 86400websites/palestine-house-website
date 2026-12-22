/* Browser side of /api/agent (EP1): sends one message and reads the
   newline-delimited JSON stream, calling onDelta as text arrives. Resolves
   with the final "done" or "error" event. Never throws for expected
   failures; an AbortSignal (Stop generating) resolves with code "cancelled".

   Only ids and the message text are sent — never a system instruction,
   history or owner id; the server loads all context itself. */

import type { AgentErrorCode, AgentStreamEvent } from "./types";
import { validatePlanDraft, validateReplyChoices } from "./updates";

type Final = Extract<AgentStreamEvent, { type: "done" } | { type: "error" }>;

export async function streamAgentReply(options: {
  eventId: string;
  clientMessageId: string;
  assistantClientId: string;
  message: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onStart?: () => void;
  fetchImpl?: typeof fetch;
}): Promise<Final> {
  const doFetch = options.fetchImpl ?? fetch;
  const fail = (code: AgentErrorCode, message: string, retryable: boolean, partial = false): Final => ({
    type: "error",
    code,
    message,
    retryable,
    partial,
  });

  let res: Response;
  try {
    res = await doFetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId: options.eventId,
        clientMessageId: options.clientMessageId,
        assistantClientId: options.assistantClientId,
        message: options.message,
      }),
      signal: options.signal,
      cache: "no-store",
    });
  } catch {
    if (options.signal.aborted) return fail("cancelled", "Stopped.", true);
    return fail("network", "We couldn't reach the assistant. Check your connection and try again.", true);
  }

  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !res.body || !type.includes("ndjson")) {
    try {
      const body = (await res.json()) as AgentStreamEvent;
      if (body.type === "error") return body;
    } catch {
      /* fall through */
    }
    return fail("provider", "Something went wrong. Please try again.", true);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawText = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let ev: AgentStreamEvent;
        try {
          ev = JSON.parse(line) as AgentStreamEvent;
        } catch {
          continue;
        }
        if (ev.type === "start") options.onStart?.();
        else if (ev.type === "delta") {
          sawText = true;
          options.onDelta(ev.text);
        } else if (ev.type === "done") {
          const choices = validateReplyChoices(ev.choices);
          return { ...ev, choices: choices.length ? choices : undefined, planDraft: validatePlanDraft(ev.planDraft) };
        } else if (ev.type === "error") return ev;
      }
      if (done) break;
    }
  } catch {
    if (options.signal.aborted) return fail("cancelled", "Stopped.", true, sawText);
    return fail("network", "The connection dropped while the assistant was replying. Try again.", true, sawText);
  }
  if (options.signal.aborted) return fail("cancelled", "Stopped.", true, sawText);
  return fail("provider", "The reply ended unexpectedly. Please try again.", true, sawText);
}
