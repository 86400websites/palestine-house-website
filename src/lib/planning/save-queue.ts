/* Unsaved edits and how they reach the database (F2).

   Every edit on the plan form is held here under its own path until the
   database confirms it. Edits made close together travel in one request;
   only one request is ever in flight; and an edit typed while a request is
   on its way simply waits for the next one. Nothing leaves this list because
   a request failed, a field lost focus or a page changed: only a confirmed
   save, or the organiser's own choice, removes it.

   Free of React and of the network so that every path can be tested. */

import { reconciledFieldPatch } from "./review";
import type { ActionResult, EventBundle, EventPatch, PlanningEvent } from "./types";

export const PROP_OF: Record<string, keyof PlanningEvent> = {
  title: "title", category: "category", description: "description", purpose: "purpose", audience: "audience",
  expected_attendance: "expectedAttendance", budget_amount: "budgetAmount", currency: "currency", event_date: "eventDate",
  start_time: "startTime", end_time: "endTime", timezone: "timezone", venue: "venue", location: "location",
  languages: "languages", accessibility: "accessibility", current_stage: "currentStage", decisions: "decisions",
  open_questions: "openQuestions", proposals: "proposals", summary: "summary", next_step: "nextStep",
};

/* A column name, or "plan.<section>". */
export type EditPath = string;
type Edit = { value: unknown; base: unknown; force?: boolean };
export type SaveConflict = { path: EditPath; mine: unknown; theirs: unknown };
export type QueueState = {
  unsaved: number;
  saving: boolean;
  failed: string | null;
  savedOnce: boolean;
  conflicts: SaveConflict[];
  invalid: Record<EditPath, string>;
};
type SendResult = ActionResult<{ version: number; bundle: EventBundle | null }>;

export type SaveQueueHost = {
  event: () => PlanningEvent;
  apply: (bundle: EventBundle) => void;
  send: (version: number, patch: EventPatch) => Promise<SendResult>;
  reload: () => Promise<ActionResult<EventBundle>>;
  changed: () => void;
  makeId: () => string;
};

export function savedValue(path: EditPath, event: PlanningEvent): unknown {
  if (path.startsWith("plan.")) return event.plan[path.slice(5) as keyof PlanningEvent["plan"]] ?? null;
  return event[PROP_OF[path]] ?? null;
}

const plain = (v: unknown) => (typeof v === "string" ? v.trim() || null : v ?? null);
const same = (a: unknown, b: unknown) => {
  const [x, y] = [plain(a), plain(b)];
  return typeof x === "object" || typeof y === "object" ? JSON.stringify(x) === JSON.stringify(y) : String(x) === String(y);
};

/* What the database stores for a value as typed. */
export function columnValue(path: EditPath, value: unknown): { ok: true; value: unknown } | { ok: false; message: string } {
  const v = plain(value);
  if (path === "title" && v === null) return { ok: false, message: "Give your event a title." };
  if (v === null) return { ok: true, value: null };
  if (path === "expected_attendance") {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 100000 ? { ok: true, value: n } : { ok: false, message: "Enter a whole number of guests, from 1 to 100,000." };
  }
  if (path === "budget_amount") {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 9_999_999_999 ? { ok: true, value: Math.round(n * 1000) / 1000 } : { ok: false, message: "Enter an amount of zero or more." };
  }
  return { ok: true, value: path.startsWith("plan.") ? value : v };
}

export class SaveQueue {
  private edits = new Map<EditPath, Edit>();
  private conflicts = new Map<EditPath, SaveConflict>();
  private invalid = new Map<EditPath, string>();
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failed: string | null = null;
  private savedOnce = false;
  private retries = 0;

  constructor(private readonly host: SaveQueueHost, private readonly delay = 900) {}

  state(): QueueState {
    return {
      unsaved: this.edits.size, saving: this.running !== null, failed: this.failed, savedOnce: this.savedOnce,
      conflicts: [...this.conflicts.values()], invalid: Object.fromEntries(this.invalid),
    };
  }

  /* The newest saved copy, also just after a flush, before React redraws. */
  current(): PlanningEvent {
    return this.host.event();
  }

  has(path: EditPath): boolean {
    return this.edits.has(path);
  }
  value(path: EditPath): unknown {
    const edit = this.edits.get(path);
    return edit ? edit.value : savedValue(path, this.host.event());
  }

  /* An edit as it is typed. Saved a moment after the last change. */
  edit(path: EditPath, value: unknown): void {
    this.put(path, value, false);
    this.schedule(this.delay);
    this.host.changed();
  }

  /* An explicit save of several values at once; resolves true only when the
     database has confirmed every one of them. */
  async save(patch: EventPatch): Promise<boolean> {
    const paths = (Object.entries(patch) as [string, unknown][]).flatMap(([key, value]): [EditPath, unknown][] =>
      key === "plan" ? Object.entries(value as object).map(([section, text]) => [`plan.${section}`, text]) : [[key, value]]);
    for (const [path, value] of paths) this.put(path, value, true);
    this.host.changed();
    await this.flush();
    return paths.every(([path]) => !this.edits.has(path));
  }

  private put(path: EditPath, value: unknown, force: boolean): void {
    const existing = this.edits.get(path);
    const base = existing ? existing.base : savedValue(path, this.host.event());
    this.conflicts.delete(path);
    const checked = columnValue(path, value);
    if (checked.ok) this.invalid.delete(path);
    else this.invalid.set(path, checked.message);
    // Typing a value back to what is saved leaves nothing to save.
    if (!force && !this.running && same(value, base)) this.edits.delete(path);
    else this.edits.set(path, { value, base, force });
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, ms);
  }

  /* Sends everything that can be sent now. True when nothing is left. */
  flush(): Promise<boolean> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.running) return this.running.then(() => (this.batch().length && !this.failed ? this.flush() : this.edits.size === 0));
    if (!this.batch().length) return Promise.resolve(this.edits.size === 0);
    this.failed = null;
    this.running = this.run().finally(() => {
      this.running = null;
      this.host.changed();
    });
    this.host.changed();
    return this.running;
  }

  retry(): Promise<boolean> {
    this.retries = 0;
    return this.flush();
  }

  /* The organiser's answer to "this was also changed elsewhere". */
  resolve(path: EditPath, keepMine: boolean): void {
    const conflict = this.conflicts.get(path);
    const edit = this.edits.get(path);
    if (!conflict || !edit) return;
    this.conflicts.delete(path);
    if (keepMine) {
      this.edits.set(path, { ...edit, base: conflict.theirs, force: true });
      void this.flush();
    } else this.edits.delete(path);
    this.host.changed();
  }

  discard(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.edits.clear(); this.conflicts.clear(); this.invalid.clear();
    this.failed = null;
    this.host.changed();
  }

  /* Stops the timers. Unsaved edits are sent, not dropped. */
  dispose(): void {
    void this.flush();
  }

  /* For recovery after a refresh or a closed connection. */
  serialise(): string | null {
    return this.edits.size ? JSON.stringify([...this.edits].map(([path, e]) => [path, e.value, e.base])) : null;
  }
  restore(raw: string | null): number {
    let list: unknown;
    try { list = JSON.parse(raw ?? "[]"); } catch { return 0; }
    if (!Array.isArray(list)) return 0;
    let restored = 0;
    for (const item of list) {
      if (!Array.isArray(item) || typeof item[0] !== "string") continue;
      const [path, value, base] = item as [string, unknown, unknown];
      if (!(path in PROP_OF) && !path.startsWith("plan.")) continue;
      const current = savedValue(path, this.host.event());
      if (same(current, value)) continue;
      this.edits.set(path, { value, base });
      const checked = columnValue(path, value);
      if (!checked.ok) this.invalid.set(path, checked.message);
      if (!same(current, base)) this.conflicts.set(path, { path, mine: value, theirs: current });
      restored += 1;
    }
    if (restored) { this.schedule(this.delay); this.host.changed(); }
    return restored;
  }

  private batch(): EditPath[] {
    return [...this.edits.keys()].filter((p) => !this.conflicts.has(p) && !this.invalid.has(p));
  }

  private patchFor(paths: readonly EditPath[]): EventPatch {
    const patch: Record<string, unknown> = {};
    const plan: Record<string, unknown> = {};
    for (const path of paths) {
      const checked = columnValue(path, this.edits.get(path)!.value);
      if (!checked.ok) continue;
      if (path.startsWith("plan.")) plan[path.slice(5)] = checked.value;
      else patch[path] = checked.value;
    }
    if (Object.keys(plan).length) patch.plan = plan;
    const { decisions, ...rest } = patch as EventPatch;
    const event = this.host.event();
    const out = reconciledFieldPatch(decisions ? { ...event, decisions } : event, rest, this.host.makeId);
    if (decisions && !out.decisions) out.decisions = decisions;
    return out;
  }

  private async run(): Promise<boolean> {
    let conflicts = 0;
    let single = false;
    while (true) {
      const all = this.batch();
      if (!all.length) break;
      const paths = single ? all.slice(0, 1) : all;
      const sent = new Map(paths.map((p) => [p, this.edits.get(p)!]));
      let result: SendResult;
      try {
        result = await this.host.send(this.host.event().version, this.patchFor(paths));
      } catch {
        result = { ok: false, code: "unknown", error: "We couldn't reach the server. Your changes are kept here." };
      }
      if (result.ok) {
        if (result.data.bundle) this.host.apply(result.data.bundle);
        for (const [path, edit] of sent) {
          const now = this.edits.get(path);
          if (now === edit) this.edits.delete(path);
          else if (now) this.edits.set(path, { ...now, base: savedValue(path, this.host.event()) });
        }
        this.savedOnce = true;
        this.retries = 0;
        this.host.changed();
        continue;
      }
      if (result.code === "conflict" && conflicts < 4) {
        conflicts += 1;
        let fresh: ActionResult<EventBundle>;
        try { fresh = await this.host.reload(); } catch { fresh = { ok: false, code: "unknown", error: "" }; }
        if (fresh.ok) {
          this.host.apply(fresh.data);
          for (const [path, edit] of sent) {
            const theirs = savedValue(path, fresh.data.event);
            if (same(theirs, edit.base)) continue;
            if (same(theirs, edit.value)) {
              if (this.edits.get(path) === edit) this.edits.delete(path);
            } else this.conflicts.set(path, { path, mine: this.edits.get(path)?.value ?? edit.value, theirs });
          }
          this.host.changed();
          continue;
        }
      }
      if (result.code === "invalid" && paths.length > 1) {
        // One value the database refuses must not hold the others back.
        single = true;
        continue;
      }
      if (result.code === "invalid" && this.edits.get(paths[0]) === sent.get(paths[0])) {
        this.invalid.set(paths[0], result.error);
        this.host.changed();
        continue;
      }
      this.failed = result.error;
      if (result.code !== "auth" && result.code !== "pending" && this.retries < 3) {
        this.retries += 1;
        this.schedule(4000 * 3 ** (this.retries - 1));
      }
      return false;
    }
    return this.edits.size === 0;
  }
}
