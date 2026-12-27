/* The AI provider boundary (EP1).

   The event-planning experience talks to this interface only. Gemini is one
   implementation (./gemini.ts); swapping provider later means writing another
   adapter that yields text chunks and throws AiProviderError — the route, the
   memory layer, the UI and the database do not change.

   Errors carry a CODE, never the provider's raw message: upstream bodies can
   contain request details and must not reach the partner or the logs
   verbatim. */

export type AiTurn = { role: "user" | "model"; text: string };

export type AiChatRequest = {
  systemInstruction: string;
  turns: AiTurn[];
  maxOutputTokens: number;
  signal: AbortSignal;
};

export type AiProviderErrorCode =
  | "not_configured" // no key / model
  | "auth" // key rejected
  | "region" // provider refuses the caller's location
  | "model_unavailable" // model name unknown or retired
  | "quota" // free quota exhausted (HTTP 429 RESOURCE_EXHAUSTED)
  | "rate_limited" // too many requests right now
  | "unavailable" // provider 5xx / overloaded
  | "timeout"
  | "network"
  | "blocked" // safety block on prompt or reply
  | "bad_response"
  | "aborted"; // caller cancelled

export class AiProviderError extends Error {
  readonly code: AiProviderErrorCode;
  readonly status: number | null;
  constructor(code: AiProviderErrorCode, status: number | null = null) {
    super(`ai_provider_${code}`);
    this.name = "AiProviderError";
    this.code = code;
    this.status = status;
  }
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  streamChat(request: AiChatRequest): AsyncGenerator<string, { finishReason: string | null }, void>;
}
