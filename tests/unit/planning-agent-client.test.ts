/* The browser stream reader for /api/agent, with a mocked fetch. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { streamAgentReply } from "../../src/lib/planning/agent-client";

const ids = {
  eventId: "00000000-0000-4000-8000-000000000001",
  clientMessageId: "00000000-0000-4000-8000-000000000002",
  assistantClientId: "00000000-0000-4000-8000-000000000003",
};

function ndjson(lines: unknown[], { chunk = 5, failAfter }: { chunk?: number; failAfter?: number } = {}): Response {
  const bytes = new TextEncoder().encode(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (failAfter !== undefined && i >= failAfter) return c.error(new TypeError("network"));
      if (i >= bytes.length) return c.close();
      c.enqueue(bytes.slice(i, i + chunk));
      i += chunk;
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
}

test("deltas arrive progressively and the final event is returned", async () => {
  const deltas: string[] = [];
  let started = false;
  let sentBody: Record<string, unknown> = {};
  const res = await streamAgentReply({
    ...ids,
    message: "Hello",
    signal: new AbortController().signal,
    onStart: () => (started = true),
    onDelta: (t) => deltas.push(t),
    fetchImpl: (async (_url: string, init: RequestInit) => {
      sentBody = JSON.parse(String(init.body));
      return ndjson([
        { type: "start", turnId: "t1" },
        { type: "delta", text: "That gives us " },
        { type: "delta", text: "a good start." },
        { type: "done", messageId: "m1", clientId: ids.assistantClientId, event: null, tasks: null, memorySaved: true,
          choices: ["Host a filmmaker Q&A", "Hold a guided audience discussion"] },
      ]);
    }) as typeof fetch,
  });
  assert.equal(started, true);
  assert.equal(deltas.join(""), "That gives us a good start.");
  assert.equal(res.type, "done");
  assert.deepEqual(res.type === "done" && res.choices, ["Host a filmmaker Q&A", "Hold a guided audience discussion"]);
  // Only ids and the message are sent — no instructions, history or owner.
  assert.deepEqual(Object.keys(sentBody).sort(), ["assistantClientId", "clientMessageId", "eventId", "message"]);
});

test("legacy and malformed choice data do not discard the completed reply", async () => {
  for (const choices of [undefined, ["Only one option"], [{ text: "Unexpected object" }, "Discussion"]]) {
    const result = await streamAgentReply({
      ...ids,
      message: "How long should the screening be?",
      signal: new AbortController().signal,
      onDelta: () => {},
      fetchImpl: async () => ndjson([{ type: "done", choices, memorySaved: true }]),
    });
    assert.equal(result.type, "done");
    assert.equal(result.type === "done" && result.choices, undefined);
  }
});

test("a recovered duplicate reply preserves the durable-draft signal without another request", async () => {
  let calls = 0;
  const result = await streamAgentReply({
    ...ids, message: "Show my plan", signal: new AbortController().signal, onDelta: () => {},
    fetchImpl: async () => {
      calls += 1;
      return ndjson([{ type: "done", duplicate: true, draftStored: true, reply: "Saved reply", memorySaved: true }]);
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.type, "done");
  assert.equal(result.type === "done" && result.draftStored, true);
  assert.equal(result.type === "done" && result.reply, "Saved reply");
});

test("temporary draft retains the event version from generation", async () => {
  const result = await streamAgentReply({
    ...ids, message: "Update the programme", signal: new AbortController().signal, onDelta: () => {},
    fetchImpl: async () => ndjson([{ type: "done", memorySaved: true, planDraft: { programme: "Shared tables" }, planDraftBaseVersion: 7 }]),
  });
  assert.equal(result.type, "done");
  if (result.type === "done") {
    assert.equal(result.planDraftBaseVersion, 7);
    assert.equal(result.planDraft?.programme, "Shared tables");
  }
});

test("a JSON error response is passed through", async () => {
  const res = await streamAgentReply({
    ...ids,
    message: "Hi",
    signal: new AbortController().signal,
    onDelta: () => {},
    fetchImpl: (async () =>
      new Response(JSON.stringify({ type: "error", code: "rate_limited", message: "Wait", retryable: true }), {
        status: 429,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch,
  });
  assert.deepEqual(res, { type: "error", code: "rate_limited", message: "Wait", retryable: true });
});

test("a dropped connection mid-stream is a retryable network error marked partial", async () => {
  const res = await streamAgentReply({
    ...ids,
    message: "Hi",
    signal: new AbortController().signal,
    onDelta: () => {},
    fetchImpl: (async () => ndjson([{ type: "start", turnId: "t" }, { type: "delta", text: "Partial answer here" }], { chunk: 8, failAfter: 40 })) as unknown as typeof fetch,
  });
  assert.equal(res.type, "error");
  assert.equal(res.type === "error" && res.code, "network");
  assert.equal(res.type === "error" && res.retryable, true);
});

test("Stop (abort) resolves as cancelled, never throws", async () => {
  const ac = new AbortController();
  const res = await streamAgentReply({
    ...ids,
    message: "Hi",
    signal: ac.signal,
    onDelta: () => ac.abort(),
    fetchImpl: (async (_u: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`${JSON.stringify({ type: "delta", text: "x" })}\n`));
          init.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
    }) as typeof fetch,
  });
  assert.equal(res.type === "error" && res.code, "cancelled");
});

test("fetch failure is a friendly network error", async () => {
  const res = await streamAgentReply({
    ...ids,
    message: "Hi",
    signal: new AbortController().signal,
    onDelta: () => {},
    fetchImpl: (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch,
  });
  assert.equal(res.type === "error" && res.code, "network");
});
