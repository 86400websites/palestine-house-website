/* Browser-only, synthetic fixture. All server actions and AI are mocked. */
import React from "react";
import { createRoot } from "react-dom/client";
import { PeWorkspace } from "../../../src/components/planning/pe-workspace";
import { PeEventsList } from "../../../src/components/planning/pe-events-list";
import { PeStartComposer } from "../../../src/components/planning/pe-start-composer";
import { PePlanEditor } from "../../../src/components/planning/pe-plan-view";
import { PwToastProvider } from "../../../src/components/workspace-v2/pw-toast";
import { read, write } from "./actions";

window.fetch = async (input, init) => {
  if (String(input) !== "/api/agent") return new Response("Blocked in fixture", { status: 403 });
  const body = JSON.parse(String(init?.body));
  const bundle = read();
  const stamp = new Date().toISOString();
  const opening = bundle.messages.find((m) => m.clientId === body.clientMessageId);
  if (!opening) bundle.messages.push({ id: body.clientMessageId, clientId: body.clientMessageId, role: "user", content: body.message, status: "complete", createdAt: stamp });
  const failureKey = `fixture-failed-${body.clientMessageId}`;
  if (body.message.includes("[fixture failure]") && !sessionStorage.getItem(failureKey)) {
    sessionStorage.setItem(failureKey, "1"); write(bundle);
    const failure = [{ type: "start", turnId: "mock-failure" }, { type: "delta", text: "A partial local response." }, { type: "error", code: "network", message: "The connection dropped. Please retry.", retryable: true, partial: true }];
    return new Response(failure.map((line) => JSON.stringify(line)).join("\n") + "\n", { headers: { "content-type": "application/x-ndjson" } });
  }
  const response = /[\u0600-\u06ff]/u.test(body.message)
    ? "يمكن أن تجمع الأمسية الطعام الفلسطيني والحكايات حول طاولات مشتركة. هل تفضلون حكايات قصيرة أم نقاشاً موجهاً؟"
    : "For your food and storytelling evening, welcome local guests at shared tables and introduce each dish with a short personal story. Would you prefer brief stories or a hosted conversation?";
  bundle.messages = [...bundle.messages.filter((m) => m.clientId !== body.assistantClientId), { id: body.assistantClientId, clientId: body.assistantClientId, role: "assistant", content: response, status: "complete", createdAt: stamp }];
  const draftId = `draft-${body.assistantClientId}`;
  bundle.pendingDrafts = [...(bundle.pendingDrafts ?? []).filter((d) => d.id !== draftId), { id: draftId, draft: { programme: `Welcome | 30\nShared dinner | 90\nStories | ${50 + bundle.messages.length}` }, basePlan: bundle.event.plan, baseVersion: bundle.event.version, createdAt: stamp } as (NonNullable<typeof bundle.pendingDrafts>[number] & { baseVersion: number })];
  write(bundle);
  const lines = [
    { type: "start", turnId: "mock-turn" },
    { type: "delta", text: response.slice(0, Math.ceil(response.length / 2)) },
    { type: "delta", text: response.slice(Math.ceil(response.length / 2)) },
    { type: "done", messageId: body.assistantClientId, clientId: body.assistantClientId, event: bundle.event, tasks: bundle.tasks, memorySaved: true, draftStored: true, choices: ["Use brief personal stories", "Use a hosted conversation"], catalogueMatches: [{ id: "00000000-0000-4000-8000-000000000010", title: "[Sample] Film", collection: "films", category: "film" }] },
  ];
  let position = 0;
  return new Response(new ReadableStream({ async pull(controller) {
    if (position === lines.length) { controller.close(); return; }
    await new Promise((resolve) => setTimeout(resolve, 75));
    controller.enqueue(new TextEncoder().encode(`${JSON.stringify(lines[position++])}\n`));
  } }), { headers: { "content-type": "application/x-ndjson" } });
};

const bundle = read();
const arabic = new URLSearchParams(location.search).has("ar");
const path = location.pathname;
const view = path === "/my-events/new" ? <PeStartComposer aiAvailable initialPathId={null} arabic={arabic} />
  : path.endsWith("/plan") ? <PePlanEditor initial={bundle} />
  : path.startsWith("/my-events/") ? <PeWorkspace initial={bundle} ai={{ available: true, consented: true, consentVersion: "fixture" }} initialView="chat" arabic={arabic} />
  : <PeEventsList events={[{ event: bundle.event, percent: 35, openTasks: 0 }]} />;
createRoot(document.getElementById("root")!).render(<div className="pw-root"><PwToastProvider>{view}</PwToastProvider></div>);
