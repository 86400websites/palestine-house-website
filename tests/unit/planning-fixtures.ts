/* Test fixtures for the event-planning unit tests (EP1). Plain objects only —
   no database, no network, no real user data. */

import type { PlanningEvent, PlanningMessage, PlanningTask } from "../../src/lib/planning/types";

export function makeEvent(overrides: Partial<PlanningEvent> = {}): PlanningEvent {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "Untitled event",
    titleIsProvisional: true,
    category: null,
    status: "draft",
    statusBeforeArchive: null,
    currentStage: "idea",
    description: null,
    purpose: null,
    audience: null,
    expectedAttendance: null,
    budgetAmount: null,
    currency: null,
    eventDate: null,
    startTime: null,
    endTime: null,
    timezone: null,
    venue: null,
    location: null,
    languages: null,
    accessibility: null,
    plan: {},
    fieldSources: {},
    decisions: [],
    openQuestions: [],
    proposals: [],
    summary: null,
    nextStep: null,
    version: 1,
    lastActivityAt: "2026-12-01T10:00:00Z",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

let seq = 0;
export function msg(role: PlanningMessage["role"], content: string, status: PlanningMessage["status"] = "complete"): PlanningMessage {
  seq += 1;
  return {
    id: `m${seq}`,
    clientId: `c${seq}`,
    role,
    content,
    status,
    createdAt: new Date(Date.UTC(2026, 11, 1, 10, seq)).toISOString(),
  };
}

export function task(overrides: Partial<PlanningTask> = {}): PlanningTask {
  seq += 1;
  return {
    id: `t${seq}`,
    title: `Task ${seq}`,
    stage: "logistics",
    status: "todo",
    source: "user",
    dueDate: null,
    completedAt: null,
    ...overrides,
  };
}

export function idMaker(prefix = "id"): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}
