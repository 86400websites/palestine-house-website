import { makeEvent } from "../../unit/planning-fixtures";
import type { EventBundle, EventPatch, PlanningEvent } from "../../../src/lib/planning/types";

const key = "darb-local-browser-fixture";
const id = "00000000-0000-4000-8000-000000000001";
export function read(): EventBundle {
  const stored = localStorage.getItem(key);
  return stored ? JSON.parse(stored) : { event: makeEvent({ id, title: "Palestine Food Nights", titleIsProvisional: false, status: "planning", purpose: "Palestinian food and storytelling", audience: "Local non-Palestinian community", venue: "Palestine House", decisions: [{ id: "confirmed-tables", text: "Use shared tables", stage: "idea", status: "confirmed" }], proposals: [{ id: "venue-proposal", field: "venue", value: "Community Hall" }], expectedAttendance: 50, budgetAmount: 1500, currency: "GBP", startTime: "18:00", endTime: "21:00", acceptedResources: [] }), tasks: [], messages: [], pendingDrafts: [], hasOlderMessages: false };
}
export function write(bundle: EventBundle) { localStorage.setItem(key, JSON.stringify(bundle)); }
export async function createEventAction(input: { firstMessage?: string }) {
  const bundle = read();
  if (input.firstMessage) bundle.messages = [{ id: "opening", clientId: "opening", role: "user", content: input.firstMessage, status: "complete", createdAt: new Date().toISOString() }];
  write(bundle); return { ok: true, data: { eventId: id } };
}
export async function reloadEventAction() { return { ok: true, data: read() }; }
export async function updateEventAction(_id: string, version: number, patch: EventPatch) {
  const bundle = read();
  if (version !== bundle.event.version) return { ok: false, code: "conflict", error: "This event changed. Please review it again." };
  if (patch.plan) bundle.event.plan = { ...bundle.event.plan, ...patch.plan } as PlanningEvent["plan"];
  if (patch.title) bundle.event.title = patch.title;
  if (patch.expected_attendance !== undefined) bundle.event.expectedAttendance = patch.expected_attendance;
  if (patch.decisions) bundle.event.decisions = patch.decisions;
  if (patch.proposals) bundle.event.proposals = patch.proposals;
  bundle.event.version += 1; write(bundle);
  return { ok: true, data: { version: bundle.event.version, bundle } };
}
export async function resolvePendingDraftAction(_event: string, draftId: string, accept: boolean, edited: PlanningEvent["plan"] | null, attendance?: unknown) {
  if (attendance) return { ok: false, code: "unknown", error: "Attendance correction requires the unavailable 0047 migration." };
  const bundle = read(); const draft = bundle.pendingDrafts?.find((item) => item.id === draftId);
  if (!draft) return { ok: false, code: "conflict", error: "This update is no longer pending." };
  const baseVersion = (draft as typeof draft & { baseVersion?: number }).baseVersion;
  if (accept && (baseVersion !== bundle.event.version || Object.keys(edited ?? draft.draft).some((key) => draft.basePlan[key as keyof PlanningEvent["plan"]] !== bundle.event.plan[key as keyof PlanningEvent["plan"]]))) return { ok: false, code: "conflict", error: "The event changed. Please request an updated suggestion." };
  if (accept && edited) { bundle.event.plan = { ...bundle.event.plan, ...edited }; bundle.event.version += 1; }
  bundle.pendingDrafts = bundle.pendingDrafts?.filter((item) => item.id !== draftId); write(bundle);
  return { ok: true, data: bundle };
}
export async function acceptCatalogueAction(_event: string, version: number, ids: string[]) {
  const bundle = read();
  if (bundle.event.version !== version || ids.some((item) => item !== "00000000-0000-4000-8000-000000000010")) return { ok: false, code: "conflict", error: "Please review this resource again." };
  bundle.event.acceptedResources = [{ id: ids[0], title: "[Sample] Film", collection: "films", category: "film" }];
  bundle.event.version += 1; write(bundle); return { ok: true, data: bundle };
}
export async function setAiConsentAction() { return { ok: true, data: {} }; }
export async function setEventStatusAction() { return { ok: true, data: {} }; }
export async function deleteEventAction() { return { ok: true, data: {} }; }
export async function upsertTaskAction() { return { ok: true, data: {} }; }
export async function deleteTaskAction() { return { ok: true, data: {} }; }
export async function saveGuidedAnswerAction() { return { ok: false, code: "unknown", error: "Guided mode is not simulated." }; }
export async function removeCatalogueAction() { return { ok: false, code: "unknown", error: "Not simulated." }; }
export async function transitionDecisionAction() { return { ok: false, code: "unknown", error: "0047 is not simulated." }; }
/* Saves or dismisses one review, as the 0049 transaction does. */
export async function applyReviewAction(input: { expectedVersion: number; patch: EventPatch; acceptDrafts: string[]; dismissDrafts: string[]; taskRevisions?: { id: string; old_title: string; new_title: string; status: "todo" }[] }) {
  const bundle = read();
  if (input.expectedVersion !== bundle.event.version) return { ok: false, code: "conflict", error: "The event changed. Please request an updated suggestion." };
  if (input.taskRevisions?.some((r) => !bundle.tasks.some((t) => t.id === r.id && t.title === r.old_title && t.status === r.status))) return { ok: false, code: "conflict", error: "The task changed." };
  const saved = Object.keys(input.patch).length ? await updateEventAction(id, input.expectedVersion, input.patch) : null;
  if (saved && !saved.ok) return saved;
  const next = read();
  for (const r of input.taskRevisions ?? []) next.tasks = next.tasks.map((task) => task.id === r.id ? { ...task, title: r.new_title } : task);
  const done = new Set([...input.acceptDrafts, ...input.dismissDrafts]);
  next.pendingDrafts = next.pendingDrafts?.filter((d) => !done.has(d.id));
  write(next);
  return { ok: true, data: next };
}
export async function dismissReplyExtrasAction() { return { ok: true, data: null }; }
