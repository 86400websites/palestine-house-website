/* Google Gemini adapter (EP1) — the official REST streaming endpoint with
   native fetch, no SDK and no new dependency.

     POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse
     header  x-goog-api-key: <GEMINI_API_KEY>      (server-side only)

   The key travels in a header (never the URL, so it cannot land in a log
   line), is read from the server environment by ./config.ts, and never leaves
   this module. The model name is validated before it is put in the path.

   Generation config sends only maxOutputTokens: current Gemini releases
   deprecate sampling parameters (temperature/top_p/top_k), and sending them
   is not needed for this assistant.

   Pre-stream fallback: if the streaming request fails BEFORE any text has
   been produced, with a transient failure (provider 5xx, network error, or a
   stream that ended empty without a safety block), ONE non-streamed
   generateContent call is made on the SAME model. Never after text has been
   shown, never on 429 (quota / rate limit), auth, model, location, safety or
   caller-abort errors, and never more than once.

   The model must be named explicitly (GEMINI_MODEL); moving aliases such as
   "*-latest" are refused so the model never changes underneath the app.

   Every failure becomes an AiProviderError with a code; the upstream body is
   read only to classify it and is never re-thrown or logged. */

import { AiProviderError, type AiChatRequest, type AiProvider } from "./provider";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const MODEL_NAME = /^[a-z0-9][a-z0-9.-]{1,62}$/;

type FetchLike = typeof fetch;

/* Well-formed AND pinned: a changing alias ("gemini-flash-latest") is not
   accepted, so the model never changes without a deliberate config edit. */
export function isValidModelName(model: string): boolean {
  return MODEL_NAME.test(model) && !/(^|-)latest$/.test(model);
}

const FALLBACK_CODES = new Set(["unavailable", "network", "bad_response"]);

type GeminiErrorBody = {
  error?: { code?: number; status?: string; message?: string; details?: { reason?: string }[] };
};

/* Classify an error response WITHOUT exposing it. */
export function classifyGeminiError(status: number, body: GeminiErrorBody | null): AiProviderError {
  const s = body?.error?.status ?? "";
  const msg = (body?.error?.message ?? "").toLowerCase();
  const reasons = (body?.error?.details ?? []).map((d) => d.reason ?? "");

  if (reasons.includes("API_KEY_INVALID") || status === 401 || s === "UNAUTHENTICATED") {
    return new AiProviderError("auth", status);
  }
  if (s === "FAILED_PRECONDITION" && msg.includes("location")) {
    return new AiProviderError("region", status);
  }
  if (status === 403 || s === "PERMISSION_DENIED") return new AiProviderError("auth", status);
  if (status === 404 || s === "NOT_FOUND") return new AiProviderError("model_unavailable", status);
  if (status === 429 || s === "RESOURCE_EXHAUSTED") {
    return new AiProviderError(/per ?day|daily|quota/.test(msg) ? "quota" : "rate_limited", status);
  }
  if (status >= 500) return new AiProviderError("unavailable", status);
  return new AiProviderError("bad_response", status);
}

type GeminiChunk = {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: GeminiErrorBody["error"];
};

const BLOCK_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"]);

export function createGeminiProvider(options: {
  apiKey: string;
  model: string;
  fetchImpl?: FetchLike;
}): AiProvider {
  const { apiKey, model } = options;
  const doFetch: FetchLike = options.fetchImpl ?? fetch;

  if (!apiKey || !isValidModelName(model)) {
    throw new AiProviderError("not_configured");
  }

  const streamer = {
    async *streamOnce(request: AiChatRequest, body: object) {
      let res: Response;
      try {
        res = await doFetch(`${ENDPOINT}/${model}:streamGenerateContent?alt=sse`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(body),
          signal: request.signal,
          cache: "no-store",
        });
      } catch {
        if (request.signal.aborted) throw new AiProviderError("aborted");
        throw new AiProviderError("network");
      }

      if (!res.ok || !res.body) {
        let parsed: GeminiErrorBody | null = null;
        try {
          parsed = (await res.json()) as GeminiErrorBody;
        } catch {
          parsed = null;
        }
        throw classifyGeminiError(res.status, parsed);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finishReason: string | null = null;
      let produced = 0;

      try {
        while (true) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch {
            if (request.signal.aborted) throw new AiProviderError("aborted");
            throw new AiProviderError("network");
          }
          const done = chunk.done;
          // On end-of-stream, terminate a final event that arrived without
          // its blank-line separator so it is still processed.
          buffer += done ? `${decoder.decode()}\n\n` : decoder.decode(chunk.value, { stream: true });

          // SSE events are separated by a blank line.
          let sep: number;
          while ((sep = buffer.search(/\r?\n\r?\n/)) !== -1) {
            const rawEvent = buffer.slice(0, sep);
            buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, "");
            const data = rawEvent
              .split(/\r?\n/)
              .filter((l) => l.startsWith("data:"))
              .map((l) => l.slice(5).trimStart())
              .join("\n");
            if (!data || data === "[DONE]") continue;

            let parsed: GeminiChunk;
            try {
              parsed = JSON.parse(data) as GeminiChunk;
            } catch {
              continue;
            }
            if (parsed.error) {
              throw classifyGeminiError(parsed.error.code ?? 500, { error: parsed.error });
            }
            if (parsed.promptFeedback?.blockReason) throw new AiProviderError("blocked");

            const cand = parsed.candidates?.[0];
            for (const part of cand?.content?.parts ?? []) {
              if (part.thought) continue;
              if (typeof part.text === "string" && part.text.length > 0) {
                produced += part.text.length;
                yield part.text;
              }
            }
            if (cand?.finishReason) finishReason = cand.finishReason;
          }
          if (done) break;
        }
      } finally {
        reader.releaseLock();
      }

      if (finishReason && BLOCK_REASONS.has(finishReason) && produced === 0) {
        throw new AiProviderError("blocked");
      }
      if (produced === 0) throw new AiProviderError("bad_response");
      return { finishReason };
    },
  };

  async function generateOnce(request: AiChatRequest, body: object): Promise<string> {
    let res: Response;
    try {
      res = await doFetch(`${ENDPOINT}/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: request.signal,
        cache: "no-store",
      });
    } catch {
      if (request.signal.aborted) throw new AiProviderError("aborted");
      throw new AiProviderError("network");
    }
    let parsed: GeminiChunk | null = null;
    try {
      parsed = (await res.json()) as GeminiChunk;
    } catch {
      parsed = null;
    }
    if (!res.ok) throw classifyGeminiError(res.status, parsed as GeminiErrorBody | null);
    if (!parsed) throw new AiProviderError("bad_response", res.status);
    if (parsed.promptFeedback?.blockReason) throw new AiProviderError("blocked");
    const cand = parsed.candidates?.[0];
    const text = (cand?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
    if (!text) {
      throw new AiProviderError(cand?.finishReason && BLOCK_REASONS.has(cand.finishReason) ? "blocked" : "bad_response");
    }
    return text;
  }

  return {
    name: "gemini",
    model,
    async *streamChat(request: AiChatRequest) {
      const body = {
        systemInstruction: { parts: [{ text: request.systemInstruction }] },
        contents: request.turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        generationConfig: { maxOutputTokens: request.maxOutputTokens },
      };
      let yielded = false;
      const gen = streamer.streamOnce(request, body);
      let finished = false;
      try {
        while (true) {
          // Exactly one outstanding read at a time; cancellation is the
          // caller's AbortSignal, which ends that read.
          const step = await gen.next();
          if (step.done) {
            finished = true;
            return step.value;
          }
          yielded = true;
          yield step.value;
        }
      } catch (err) {
        finished = true;
        const code = err instanceof AiProviderError ? err.code : "network";
        if (yielded || request.signal.aborted || !FALLBACK_CODES.has(code)) throw err;
      } finally {
        // Consumer stopped early: let the inner stream release its reader.
        if (!finished) await gen.return({ finishReason: null });
      }
      // One non-streamed attempt on the same model, before anything was shown.
      yield await generateOnce(request, body);
      return { finishReason: null };
    },
  };
}
