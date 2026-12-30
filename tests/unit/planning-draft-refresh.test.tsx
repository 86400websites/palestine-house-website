/* Mocked stream and database fixture; no provider or hosted database calls. */
import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { streamAgentReply } from "../../src/lib/planning/agent-client";

// Next supplies this marker at build time; the isolated Node fixture has no server runtime.
const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
const originalLoad = loader._load;
loader._load = function (...args) { return args[0] === "server-only" ? {} : originalLoad.apply(this, args); };

test("stored drafts appear after a zero-message refresh and remain until resolved", async () => {
  const { loadEventBundle } = await import("../../src/lib/planning/queries");
  const { WorkspaceProvider } = await import("../../src/components/planning/pe-workspace-context");
  const { PeChat } = await import("../../src/components/planning/pe-chat");
  const { PwToastProvider } = await import("../../src/components/workspace-v2/pw-toast");
  loader._load = originalLoad;
  (globalThis as typeof globalThis & { React: typeof React }).React = React;

  const eventId = "00000000-0000-4000-8000-000000000001";
  const draft = { id: "draft-1", event_id: eventId, state: "pending", draft: { programme: "Shared tables" }, base_plan: {}, created_at: "2026-12-01" };
  let rows = [draft];
  let failDrafts = false;
  // Accepting or dismissing the review also settles the proposal that came with it.
  let proposals: { id: string; field: string; value: number }[] = [{ id: "p100", field: "expected_attendance", value: 100 }];
  const db = { from(table: string) {
    const filters: Record<string, string> = {};
    const q = {
      select() { return q; }, eq(key: string, value: string) { filters[key] = value; return q; },
      order() { return q; }, limit() { return q; },
      maybeSingle: async () => ({ data: { id: eventId, title: "Food night", status: "planning", current_stage: "idea", version: 1, plan: {}, start_time: null, end_time: null, budget_amount: null, expected_attendance: 50, decisions: [{ id: "old", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed" }], proposals }, error: null }),
      then(resolve: (value: unknown) => void) {
        const data = table === "planning_pending_drafts" ? rows.filter((r) => r.event_id === filters.event_id && r.state === filters.state) : [];
        return Promise.resolve({ data, error: table === "planning_pending_drafts" && failDrafts ? { message: "unavailable" } : null }).then(resolve);
      },
    };
    return q;
  } } as unknown as Parameters<typeof loadEventBundle>[0];

  const completed = await streamAgentReply({ eventId, clientMessageId: "user", assistantClientId: "assistant", message: "Plan", signal: new AbortController().signal, onDelta: () => {},
    fetchImpl: async () => new Response(JSON.stringify({ type: "done", draftStored: true, memorySaved: true }) + "\n", { headers: { "content-type": "application/x-ndjson" } }) });
  assert.equal(completed.type === "done" && completed.draftStored, true);
  const refreshed = await loadEventBundle(db, "owner", eventId, 0, true);
  assert.equal(refreshed?.pendingDrafts?.length, 1);
  const render = (bundle: NonNullable<typeof refreshed>) => renderToStaticMarkup(<PwToastProvider><WorkspaceProvider initial={bundle} ai={{ available: true, consented: true, consentVersion: "1" }}><PeChat /></WorkspaceProvider></PwToastProvider>);
  assert.equal((render(refreshed!).match(/>Review plan update<\/button>/g) ?? []).length, 1);
  assert.match(render(refreshed!), /Expected attendance: 50 to 100/);
  // A duplicate completion or another message loads the same single durable row.
  assert.equal((await loadEventBundle(db, "owner", eventId, 0, true))?.pendingDrafts?.length, 1);
  assert.equal((await loadEventBundle(db, "owner", eventId))?.pendingDrafts?.length, 1);
  rows = [{ ...draft, state: "accepted" }];
  proposals = [];
  const accepted = await loadEventBundle(db, "owner", eventId, 0, true);
  assert.doesNotMatch(render(accepted!), /Review plan update/);
  rows = [{ ...draft, state: "dismissed" }];
  assert.equal((await loadEventBundle(db, "owner", eventId, 0, true))?.pendingDrafts?.length, 0);
  failDrafts = true;
  assert.equal((await loadEventBundle(db, "owner", eventId, 0, true))?.pendingDrafts, undefined);
});
