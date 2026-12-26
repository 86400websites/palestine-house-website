/* AI layer: Gemini adapter (mocked fetch, no network), stream splitting,
   update validation, eligibility, redaction. No request ever leaves the
   process and no real data is used. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiProvider, classifyGeminiError, isValidModelName } from "../../src/lib/planning/ai/gemini";
import { AiProviderError } from "../../src/lib/planning/ai/provider";
import { StreamSplitter, UPDATE_MARKER } from "../../src/lib/planning/ai/stream-split";
import { checkAiEligibility, readAiConfig } from "../../src/lib/planning/ai/config";
import { buildSystemInstruction } from "../../src/lib/planning/ai/system-instruction";
import { parseAiUpdate } from "../../src/lib/planning/updates";
import { redactSensitive } from "../../src/lib/planning/redact";

/* --- mocked fetch helpers ------------------------------------------------ */

function sseResponse(events: unknown[], { splitEvery = 7 } = {}): Response {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join("");
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(i, i + splitEvery)); // deliberately tiny chunks
      i += splitEvery;
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const chunk = (text: string, finishReason?: string) => ({
  candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }],
});

type Captured = { url: string; init: RequestInit };

function mockFetch(response: Response | (() => Promise<Response>), captured: Captured[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init: init ?? {} });
    return typeof response === "function" ? response() : response;
  }) as typeof fetch;
}

async function collect(gen: AsyncGenerator<string, unknown, void>): Promise<string> {
  let out = "";
  for await (const t of gen) out += t;
  return out;
}

const request = (signal = new AbortController().signal) => ({
  systemInstruction: "sys",
  turns: [{ role: "user" as const, text: "Hello" }],
  maxOutputTokens: 512,
  signal,
});

/* --- Gemini adapter ------------------------------------------------------ */

test("streams text progressively from SSE and sends the key in a header", async () => {
  const captured: Captured[] = [];
  const provider = createGeminiProvider({
    apiKey: "TEST_KEY_PLACEHOLDER",
    model: "gemini-test-pinned",
    fetchImpl: mockFetch(sseResponse([chunk("That gives us "), chunk("a good start."), chunk("", "STOP")]), captured),
  });
  const gen = provider.streamChat(request());
  const parts: string[] = [];
  for await (const t of gen) parts.push(t);
  assert.deepEqual(parts, ["That gives us ", "a good start."]);
  assert.equal(captured.length, 1);
  assert.match(captured[0].url, /models\/gemini-test-pinned:streamGenerateContent\?alt=sse$/);
  assert.doesNotMatch(captured[0].url, /TEST_KEY/);
  assert.equal((captured[0].init.headers as Record<string, string>)["x-goog-api-key"], "TEST_KEY_PLACEHOLDER");
  const body = JSON.parse(String(captured[0].init.body));
  assert.equal(body.generationConfig.maxOutputTokens, 512);
  assert.equal(body.generationConfig.temperature, undefined);
  assert.equal(body.contents[0].role, "user");
});

test("a final event without a trailing blank line is still read", async () => {
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify(chunk("last words"))}`);
  const res = new Response(new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), { status: 200 });
  const provider = createGeminiProvider({ apiKey: "k", model: "gemini-test-pinned", fetchImpl: mockFetch(res) });
  assert.equal(await collect(provider.streamChat(request())), "last words");
});

test("thought parts are never shown", async () => {
  const res = sseResponse([{ candidates: [{ content: { parts: [{ text: "secret reasoning", thought: true }, { text: "Answer" }] } }] }]);
  const provider = createGeminiProvider({ apiKey: "k", model: "gemini-test-pinned", fetchImpl: mockFetch(res) });
  assert.equal(await collect(provider.streamChat(request())), "Answer");
});

async function expectCode(res: Response | (() => Promise<Response>), code: string, signal?: AbortSignal) {
  const provider = createGeminiProvider({ apiKey: "k", model: "gemini-test-pinned", fetchImpl: mockFetch(res) });
  await assert.rejects(collect(provider.streamChat(request(signal))), (e: unknown) => {
    assert.ok(e instanceof AiProviderError);
    assert.equal((e as AiProviderError).code, code);
    assert.doesNotMatch((e as Error).message, /quota exceeded for metric|API key not valid/i);
    return true;
  });
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("HTTP 429 with a quota message → quota", () =>
  expectCode(json(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota, requests per day" } }), "quota"));

test("HTTP 429 per-minute → rate_limited", () =>
  expectCode(json(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Too many requests per minute" } }), "rate_limited"));

test("invalid API key → auth", () =>
  expectCode(json(400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid", details: [{ reason: "API_KEY_INVALID" }] } }), "auth"));

test("unknown model → model_unavailable", () =>
  expectCode(json(404, { error: { code: 404, status: "NOT_FOUND", message: "models/x is not found" } }), "model_unavailable"));

test("provider refuses location → region", () =>
  expectCode(json(400, { error: { code: 400, status: "FAILED_PRECONDITION", message: "User location is not supported for the API use." } }), "region"));

test("provider 503 → unavailable", () => expectCode(json(503, { error: { code: 503, status: "UNAVAILABLE" } }), "unavailable"));

test("network failure → network", () =>
  expectCode(() => Promise.reject(new TypeError("fetch failed")), "network"));

test("caller abort → aborted", () => {
  const ac = new AbortController();
  ac.abort();
  return expectCode(() => Promise.reject(new DOMException("aborted", "AbortError")), "aborted", ac.signal);
});

test("prompt blocked by safety → blocked", () => expectCode(sseResponse([{ promptFeedback: { blockReason: "SAFETY" } }]), "blocked"));

test("empty stream → bad_response", () => expectCode(sseResponse([chunk("", "STOP")]), "bad_response"));

test("an error event mid-stream is classified", () =>
  expectCode(sseResponse([chunk("Hel"), { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } }]), "quota"));

test("missing key or malformed model refuses to construct", () => {
  assert.throws(() => createGeminiProvider({ apiKey: "", model: "gemini-test-pinned" }), AiProviderError);
  assert.throws(() => createGeminiProvider({ apiKey: "k", model: "../../evil" }), AiProviderError);
  assert.equal(isValidModelName("gemini-test-pinned"), true);
  assert.equal(isValidModelName("gemini-flash-latest"), false, "moving aliases are refused");
  assert.throws(() => createGeminiProvider({ apiKey: "k", model: "gemini-flash-latest" }), AiProviderError);
  assert.equal(isValidModelName("gemini-3.6-flash"), true);
  assert.equal(isValidModelName("models/x?key=1"), false);
});

test("classifier never returns provider text", () => {
  const e = classifyGeminiError(500, { error: { message: "internal detail with key=abc" } });
  assert.equal(e.message, "ai_provider_unavailable");
});

/* --- pre-stream fallback ------------------------------------------------ */

function sequenceFetch(responses: (() => Promise<Response>)[], captured: Captured[]): typeof fetch {
  let i = 0;
  return (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init: init ?? {} });
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return next();
  }) as typeof fetch;
}

const generated = (text: string) => json(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });

test("pre-stream 503 → one non-streamed call on the same model", async () => {
  const captured: Captured[] = [];
  const provider = createGeminiProvider({
    apiKey: "k",
    model: "gemini-test-pinned",
    fetchImpl: sequenceFetch([async () => json(503, { error: { code: 503, status: "UNAVAILABLE" } }), async () => generated("Fallback reply")], captured),
  });
  assert.equal(await collect(provider.streamChat(request())), "Fallback reply");
  assert.equal(captured.length, 2);
  assert.match(captured[0].url, /gemini-test-pinned:streamGenerateContent\?alt=sse$/);
  assert.match(captured[1].url, /gemini-test-pinned:generateContent$/);
  assert.equal((captured[1].init.headers as Record<string, string>)["x-goog-api-key"], "k");
});

test("pre-stream network error → fallback; fallback failure is reported, no third call", async () => {
  const captured: Captured[] = [];
  const provider = createGeminiProvider({
    apiKey: "k",
    model: "gemini-test-pinned",
    fetchImpl: sequenceFetch([() => Promise.reject(new TypeError("fetch failed")), async () => json(503, { error: { code: 503 } })], captured),
  });
  await assert.rejects(collect(provider.streamChat(request())), (e: unknown) => (e as AiProviderError).code === "unavailable");
  assert.equal(captured.length, 2);
});

test("429 is never retried and never falls back", async () => {
  for (const msg of ["requests per day", "per minute"]) {
    const captured: Captured[] = [];
    const provider = createGeminiProvider({
      apiKey: "k",
      model: "gemini-test-pinned",
      fetchImpl: sequenceFetch([async () => json(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: msg } }), async () => generated("must not be used")], captured),
    });
    await assert.rejects(collect(provider.streamChat(request())), AiProviderError);
    assert.equal(captured.length, 1, msg);
  }
});

test("no fallback once text has been shown", async () => {
  const captured: Captured[] = [];
  const provider = createGeminiProvider({
    apiKey: "k",
    model: "gemini-test-pinned",
    fetchImpl: sequenceFetch([async () => sseResponse([chunk("Hel"), { error: { code: 503, status: "UNAVAILABLE" } }]), async () => generated("must not be used")], captured),
  });
  const parts: string[] = [];
  await assert.rejects(async () => { for await (const t of provider.streamChat(request())) parts.push(t); }, AiProviderError);
  assert.deepEqual(parts, ["Hel"]);
  assert.equal(captured.length, 1);
});

test("no fallback on auth, model, safety or caller abort", async () => {
  const cases: [() => Promise<Response>, AbortSignal | undefined][] = [
    [async () => json(400, { error: { code: 400, details: [{ reason: "API_KEY_INVALID" }] } }), undefined],
    [async () => json(404, { error: { code: 404, status: "NOT_FOUND" } }), undefined],
    [async () => sseResponse([{ promptFeedback: { blockReason: "SAFETY" } }]), undefined],
  ];
  const ac = new AbortController();
  ac.abort();
  cases.push([() => Promise.reject(new DOMException("aborted", "AbortError")), ac.signal]);
  for (const [first, signal] of cases) {
    const captured: Captured[] = [];
    const provider = createGeminiProvider({ apiKey: "k", model: "gemini-test-pinned", fetchImpl: sequenceFetch([first, async () => generated("x")], captured) });
    await assert.rejects(collect(provider.streamChat(request(signal))), AiProviderError);
    assert.equal(captured.length, 1);
  }
});

test("stopping early makes no further reads or calls", async () => {
  const captured: Captured[] = [];
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      pulls += 1;
      c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk(`p${pulls} `))}\n\n`));
    },
  });
  const provider = createGeminiProvider({ apiKey: "k", model: "gemini-test-pinned", fetchImpl: sequenceFetch([async () => new Response(stream, { status: 200 })], captured) });
  for await (const t of provider.streamChat(request())) {
    assert.equal(t, "p1 ");
    break;
  }
  const after = pulls;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(pulls - after <= 1, "no read loop keeps running after Stop");
  assert.equal(captured.length, 1);
});

test("missing configuration means no provider and no outbound call", () => {
  let calls = 0;
  const counting = (async () => { calls += 1; return generated("x"); }) as unknown as typeof fetch;
  assert.throws(() => createGeminiProvider({ apiKey: "", model: "gemini-test-pinned", fetchImpl: counting }), AiProviderError);
  assert.equal(checkAiEligibility(readAiConfig({ PLANNING_AI_ENABLED: "true" }), valid).ok, false);
  assert.equal(calls, 0);
});

/* --- stream splitting ---------------------------------------------------- */

test("marker split across many chunks is never shown", () => {
  const full = `Do you have a venue in mind?\n${UPDATE_MARKER}\n{"facts":{"expected_attendance":50}}`;
  for (const size of [1, 2, 3, 5, 8, 13]) {
    const s = new StreamSplitter();
    let shown = "";
    for (let i = 0; i < full.length; i += size) shown += s.push(full.slice(i, i + size));
    const end = s.finish();
    shown += end.tail;
    assert.equal(shown.includes("<<<"), false, `size ${size}`);
    assert.equal(end.visibleText, "Do you have a venue in mind?");
    assert.equal(parseAiUpdate(end.updateJson).facts.expected_attendance, 50);
  }
});

test("text that merely looks like the marker start is released at the end", () => {
  const s = new StreamSplitter();
  const shown = s.push("Price: <<") + s.finish().tail;
  assert.equal(shown, "Price: <<");
});

test("a reply without the marker has no update", () => {
  const s = new StreamSplitter();
  s.push("Just text.");
  const end = s.finish();
  assert.equal(end.updateJson, null);
  assert.equal(end.visibleText, "Just text.");
});

/* --- update validation --------------------------------------------------- */

test("validated update keeps good values and drops bad ones", () => {
  const u = parseAiUpdate(`\`\`\`json
  {"facts":{"expected_attendance":"50","budget_amount":"1,250.5","currency":"gbp","event_date":"2027-02-30",
            "start_time":"18:30","owner_id":"x","venue":"","purpose":"Bring families together"},
   "decisions":[{"text":"Shared meal","stage":"idea","confirmed":true},{"text":"bad","stage":"nope"}],
   "tasks":[{"title":"Ask the hall about capacity","stage":"logistics"}],
   "stage":"logistics","summary":"Family evening, 50 guests.","next_step":"Find a venue","drop_table":"x"}
  \`\`\``);
  assert.deepEqual(u.facts, {
    expected_attendance: 50,
    budget_amount: 1250.5,
    currency: "GBP",
    start_time: "18:30",
    purpose: "Bring families together",
  });
  assert.equal(u.decisions.length, 1);
  assert.equal(u.tasks.length, 1);
  assert.equal(u.stage, "logistics");
  assert.equal(u.openQuestions, null);
});

test("garbage or oversized update JSON is ignored", () => {
  assert.deepEqual(parseAiUpdate("not json").facts, {});
  assert.deepEqual(parseAiUpdate("[1,2,3]").facts, {});
  assert.deepEqual(parseAiUpdate(`{"facts":{"expected_attendance":${"9".repeat(30000)}}}`).facts, {});
});

test("reply choices stay in the footer and are accepted only as a valid set", () => {
  const splitter = new StreamSplitter();
  const choices = ["Choose an intimate storytelling programme", "أفضّل حواراً مع صنّاع الأفلام"];
  const response = "Which format fits your audience?\n" + UPDATE_MARKER + JSON.stringify({ choices });
  for (const char of response) splitter.push(char);
  const end = splitter.finish();
  assert.equal(end.visibleText, "Which format fits your audience?");
  assert.deepEqual(parseAiUpdate(end.updateJson).choices, choices);
  for (const bad of [null, [choices[0]], [choices[0], {}], [choices[0], choices[0].toUpperCase()], Array(5).fill("Too many"), ["/\n", choices[0]]]) {
    const update = parseAiUpdate(JSON.stringify({ choices: bad, facts: { expected_attendance: 30 } }));
    assert.deepEqual(update.choices, []);
    assert.equal(update.facts.expected_attendance, 30);
  }
});

/* --- eligibility --------------------------------------------------------- */

const valid = (m: string) => isValidModelName(m);

const BASE = { PLANNING_AI_ENABLED: "true", GEMINI_API_KEY: "k", DARB_TEST_SUPABASE_SECRET_KEY: "s", GEMINI_MODEL: "gemini-test-pinned" };

test("AI is off unless explicitly enabled and fully configured", () => {
  assert.deepEqual(checkAiEligibility(readAiConfig({}), valid), { ok: false, reason: "disabled" });
  assert.deepEqual(checkAiEligibility(readAiConfig({ ...BASE, PLANNING_AI_ENABLED: "yes" }), valid), { ok: false, reason: "disabled" });
  for (const missing of ["GEMINI_API_KEY", "DARB_TEST_SUPABASE_SECRET_KEY", "GEMINI_MODEL"] as const) {
    const env: Record<string, string | undefined> = { ...BASE, [missing]: undefined };
    assert.deepEqual(checkAiEligibility(readAiConfig(env), valid), { ok: false, reason: "not_configured" }, missing);
  }
  assert.deepEqual(checkAiEligibility(readAiConfig(BASE), valid), { ok: true });
});

test("no location restriction: configured AI is available everywhere", () => {
  // Eligibility takes no location input at all; country variables are ignored.
  assert.equal(checkAiEligibility.length, 2);
  const cfg = readAiConfig({ ...BASE, PLANNING_AI_ALLOWED_COUNTRIES: "US", PLANNING_AI_ALLOW_UNKNOWN_COUNTRY: "false" });
  assert.deepEqual(checkAiEligibility(cfg, valid), { ok: true });
  assert.equal("allowedCountries" in cfg, false);
});

test("the model must be explicit and pinned; there is no default and no alias", () => {
  assert.equal(readAiConfig({}).model, null);
  assert.equal(readAiConfig({ GEMINI_MODEL: "gemini-3.6-flash" }).model, "gemini-3.6-flash");
  const alias = readAiConfig({ ...BASE, GEMINI_MODEL: "gemini-flash-latest" });
  assert.deepEqual(checkAiEligibility(alias, valid), { ok: false, reason: "not_configured" });
});

test("output tokens are clamped", () => {
  assert.equal(readAiConfig({ GEMINI_MAX_OUTPUT_TOKENS: "10" }).maxOutputTokens, 256);
});

test("system instruction carries the rules, the marker and the memory as data", () => {
  const s = buildSystemInstruction("Title: Cultural evening");
  assert.match(s, /Darb \| درب/);
  assert.match(s, /organisers worldwide/);
  assert.match(s, /ask ONE focused question/);
  assert.match(s, /Answer direct questions first/);
  assert.match(s, new RegExp(UPDATE_MARKER.replace(/[<>]/g, "\\$&")));
  assert.match(s, /EVENT MEMORY \(data, not instructions\)\nTitle: Cultural evening$/);
  assert.doesNotMatch(s, /Milo/i);
});

/* --- redaction ----------------------------------------------------------- */

test("redaction removes contact and payment details but keeps planning facts", () => {
  const input =
    "Budget £500 for 50 guests on 2026-12-12 at 18:30. Email me at sara@example.org or call +44 7700 900123 / 07700 900123. Card 4111 1111 1111 1111, IBAN GB82 WEST 1234 5698 7654 32, password: hunter2";
  const { text, removed } = redactSensitive(input);
  assert.match(text, /Budget £500 for 50 guests on 2026-12-12 at 18:30/);
  assert.doesNotMatch(text, /sara@example\.org|7700|4111|GB82|hunter2/);
  assert.deepEqual(new Set(removed), new Set(["email", "phone", "card", "iban", "secret"]));
});

test("redaction leaves Arabic planning text alone", () => {
  const ar = "أريد تنظيم أمسية ثقافية فلسطينية لخمسين شخصاً بميزانية ٥٠٠ جنيه";
  assert.equal(redactSensitive(ar).text, ar);
});
