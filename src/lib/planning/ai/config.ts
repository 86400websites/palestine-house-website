/* Live-AI configuration and eligibility (EP1). Pure: takes the environment
   and request facts as arguments so it can be unit-tested; the server code
   passes process.env and the request headers.

   OFF BY DEFAULT. Live AI is offered only when ALL of these hold:
     1. PLANNING_AI_ENABLED === "true" — set by the developer only after
        verifying the model, the free-tier eligibility and the terms
        (GEMINI-SETUP.md). Anything else, including unset, means off.
     2. GEMINI_API_KEY is present (server-only; there is no NEXT_PUBLIC_
        variant and there must never be one).
     3. GEMINI_MODEL is set explicitly to a pinned model name (no default, no
        "*-latest" alias), verified by the developer as eligible for this
        project and plan. It is never changed automatically, never upgraded,
        and there is no fallback model or provider.
     4. DARB_TEST_SUPABASE_SECRET_KEY is present (server-only). Since migration 0036 the
        AI-turn RPCs are callable by the server role only; without the key
        there is no AI path at all.
   There is no country or location check: the assistant is offered to every
   approved partner wherever they are. The server never reads, stores or
   classifies a user's location.

   When any condition fails, the guided planner is used. It works for every
   approved partner and is labelled as guided planning, never as AI. */

export const AI_CONSENT_VERSION = "2026-12";

export type AiConfig = {
  enabled: boolean;
  apiKey: string | null;
  model: string | null;
  maxOutputTokens: number;
  serverKeyPresent: boolean;
  requestTimeoutMs: number;
  firstTokenTimeoutMs: number;
};

type Env = Record<string, string | undefined>;

function intFrom(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function readAiConfig(env: Env): AiConfig {
  return {
    enabled: env.PLANNING_AI_ENABLED === "true",
    apiKey: env.GEMINI_API_KEY?.trim() || null,
    model: env.GEMINI_MODEL?.trim() || null,
    maxOutputTokens: intFrom(env.GEMINI_MAX_OUTPUT_TOKENS, 2048, 256, 4096),
    // Per-user and project-wide limits live in the database policy
    // (planning_ai_policy, migration 0036) — never in request arguments.
    serverKeyPresent: Boolean(env.DARB_TEST_SUPABASE_SECRET_KEY?.trim()),
    requestTimeoutMs: intFrom(env.PLANNING_AI_TIMEOUT_MS, 55000, 10000, 58000),
    firstTokenTimeoutMs: intFrom(env.PLANNING_AI_FIRST_TOKEN_TIMEOUT_MS, 20000, 5000, 30000),
  };
}

export type Eligibility =
  | { ok: true }
  | { ok: false; reason: "disabled" | "not_configured" };

export function checkAiEligibility(
  config: AiConfig,
  isValidModel: (model: string) => boolean,
): Eligibility {
  if (!config.enabled) return { ok: false, reason: "disabled" };
  if (!config.apiKey || !config.model || !isValidModel(config.model) || !config.serverKeyPresent) {
    return { ok: false, reason: "not_configured" };
  }
  return { ok: true };
}
