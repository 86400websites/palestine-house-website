import { test } from "node:test";
import assert from "node:assert/strict";
import { SaveQueue, type SaveQueueHost } from "../../src/lib/planning/save-queue";
import type { EventPatch, PlanningEvent } from "../../src/lib/planning/types";
import { PROP_OF } from "../../src/lib/planning/save-queue";
import { makeEvent } from "./planning-fixtures";

/* A stand-in for the database: version-checked, slow and able to fail. */
function setup(initial: Partial<PlanningEvent> = {}) {
  let db = makeEvent(initial);
  let local = db;
  let fail: string | null = null;
  const sent: EventPatch[] = [];
  let n = 0;
  const write = (event: PlanningEvent, patch: EventPatch) => {
    const next = { ...event, version: event.version + 1 } as Record<string, unknown> & PlanningEvent;
    for (const [k, v] of Object.entries(patch)) if (k === "plan") next.plan = { ...event.plan, ...(v as object) }; else (next as Record<string, unknown>)[PROP_OF[k]] = v;
    return next;
  };
  const bundle = () => ({ event: db, messages: [], hasOlderMessages: false, tasks: [] });
  const host: SaveQueueHost = {
    event: () => local, apply: (b) => { local = b.event; }, changed: () => {}, makeId: () => `id-${(n += 1)}`,
    reload: async () => ({ ok: true, data: bundle() }),
    send: async (version, patch) => {
      sent.push(patch);
      await new Promise((r) => setTimeout(r, 5));
      if (fail === "throw") throw new Error("offline");
      if (fail) return { ok: false, code: "unknown", error: fail };
      if (version !== db.version) return { ok: false, code: "conflict", error: "conflict" };
      if (patch.venue === "REFUSED") return { ok: false, code: "invalid", error: "Not accepted." };
      db = write(db, patch);
      return { ok: true, data: { version: db.version, bundle: bundle() } };
    },
  };
  return { queue: new SaveQueue(host, 10), sent, db: () => db, elsewhere: (p: EventPatch) => { db = write(db, p); }, failWith: (f: string | null) => { fail = f; } };
}

test("rapid edits to many fields travel in one request and all are stored", async () => {
  const t = setup();
  t.queue.edit("venue", "Pal"); t.queue.edit("venue", "Palestine House"); t.queue.edit("expected_attendance", "100");
  t.queue.edit("budget_amount", "1500"); t.queue.edit("plan.programme", "Welcome | 30"); t.queue.edit("purpose", "Share food");
  assert.equal(t.queue.state().unsaved, 5);
  assert.equal(await t.queue.flush(), true);
  assert.equal(t.sent.length, 1);
  assert.equal(t.db().venue, "Palestine House"); assert.equal(t.db().expectedAttendance, 100);
  assert.equal(t.db().budgetAmount, 1500); assert.equal(t.db().plan.programme, "Welcome | 30"); assert.equal(t.db().purpose, "Share food");
});

test("an edit typed while a save is on its way is kept and saved next", async () => {
  const t = setup();
  t.queue.edit("venue", "A");
  const first = t.queue.flush();
  t.queue.edit("venue", "AB"); t.queue.edit("location", "London");
  await first; assert.equal(await t.queue.flush(), true);
  assert.equal(t.db().venue, "AB"); assert.equal(t.db().location, "London");
});

test("a failed save keeps every edit, says so, and Retry stores them", async () => {
  const t = setup();
  t.failWith("throw");
  t.queue.edit("venue", "Hall"); t.queue.edit("location", "London");
  assert.equal(await t.queue.flush(), false);
  assert.equal(t.queue.state().unsaved, 2); assert.ok(t.queue.state().failed);
  assert.equal(t.queue.value("venue"), "Hall");
  t.failWith(null);
  assert.equal(await t.queue.retry(), true);
  assert.equal(t.db().venue, "Hall"); assert.equal(t.queue.state().failed, null);
});

test("another window's change to a different field is kept and mine is added to it", async () => {
  const t = setup();
  t.queue.edit("venue", "Hall"); t.elsewhere({ location: "Leeds" });
  assert.equal(await t.queue.flush(), true);
  assert.equal(t.db().venue, "Hall"); assert.equal(t.db().location, "Leeds");
});

test("another window's change to the same field is never overwritten without a choice", async () => {
  const t = setup({ venue: "Old" });
  t.queue.edit("venue", "Mine"); t.queue.edit("location", "London"); t.elsewhere({ venue: "Theirs" });
  assert.equal(await t.queue.flush(), false);
  assert.equal(t.db().venue, "Theirs"); assert.equal(t.db().location, "London");
  assert.deepEqual(t.queue.state().conflicts, [{ path: "venue", mine: "Mine", theirs: "Theirs" }]);
  t.queue.resolve("venue", true); await t.queue.flush();
  assert.equal(t.db().venue, "Mine");
  t.queue.edit("venue", "Again"); t.elsewhere({ venue: "Newer" }); await t.queue.flush();
  t.queue.resolve("venue", false);
  assert.equal(t.queue.state().unsaved, 0); assert.equal(t.db().venue, "Newer");
});

test("an incomplete number waits without blocking other fields", async () => {
  const t = setup({ expectedAttendance: 50 });
  t.queue.edit("expected_attendance", "0"); t.queue.edit("venue", "Hall");
  await t.queue.flush();
  assert.equal(t.db().expectedAttendance, 50); assert.equal(t.db().venue, "Hall");
  assert.match(t.queue.state().invalid.expected_attendance, /whole number/);
  t.queue.edit("expected_attendance", "100"); await t.queue.flush();
  assert.equal(t.db().expectedAttendance, 100);
});

test("one value the database refuses does not hold the rest back", async () => {
  const t = setup();
  t.queue.edit("venue", "REFUSED"); t.queue.edit("location", "London"); t.queue.edit("purpose", "Share");
  await t.queue.flush();
  assert.equal(t.db().location, "London"); assert.equal(t.db().purpose, "Share");
  assert.equal(t.queue.state().invalid.venue, "Not accepted.");
});

test("typed attendance also updates the decision that states it", async () => {
  const t = setup({ expectedAttendance: 50, budgetAmount: 1500, currency: "GBP", decisions: [
    { id: "a", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed" },
    { id: "b", text: "Shared tables", stage: "idea", status: "confirmed" }] });
  t.queue.edit("expected_attendance", "100"); await t.queue.flush();
  assert.deepEqual(t.db().decisions.map((d) => d.text).sort(), ["Expected attendance: 100 guests", "Shared tables"]);
  assert.equal(t.db().budgetAmount, 1500);
});

test("unsaved edits survive a refresh, and a stale one asks first", async () => {
  const t = setup({ venue: "Old" });
  t.queue.edit("venue", "Mine"); t.queue.edit("location", "London");
  const stored = t.queue.serialise();
  const later = setup({ venue: "Changed since" });
  assert.equal(later.queue.restore(stored), 2);
  await later.queue.flush();
  assert.equal(later.db().location, "London"); assert.equal(later.db().venue, "Changed since");
  assert.equal(later.queue.state().conflicts.length, 1);
  assert.equal(later.queue.restore("not json"), 0);
  t.queue.discard();
});

test("an explicit save reports failure and success honestly", async () => {
  const t = setup();
  t.failWith("down"); assert.equal(await t.queue.save({ venue: "Hall" }), false);
  t.failWith(null); assert.equal(await t.queue.save({ venue: "Hall", plan: { team: "Hosts" } }), true);
  assert.equal(t.db().plan.team, "Hosts");
  t.queue.discard();
});
