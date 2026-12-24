/**
 * scripts/verify-notify-admins.ts — who is emailed by the contact and apply forms (PL1-FIX-01).
 *
 *   pnpm exec tsx scripts/verify-notify-admins.ts
 *
 * Runs the real contact route, the real apply action and src/lib/resend/notify-admins.ts
 * against a fake Supabase and a fake Resend, because a Preview must never email an admin and so cannot show it. Offline:
 * every request is answered here, any other address is an error, and no real key is read.
 */

import Module, { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";

const nodeRequire = createRequire(__filename);
/* Next's after(), cookies and redirect need a live request, and "server-only" refuses to load
   outside a server build: stand-ins for just those, and for the visitor's own session, which
   signs up and saves the application. The work after() was given is run and awaited here. */
let afterwards: Promise<unknown>[] = [];
class Redirect extends Error {}
const visitorSession = {
  auth: {
    getUser: async () => ({ data: { user: null } }),
    signUp: async () => ({ data: { user: { id: "c0000000-0000-4000-8000-000000000001" } }, error: null }),
  },
  from: () => ({
    select: () => ({ eq: () => ({ limit: async () => ({ data: [] }) }) }),
    insert: async () => ({ error: null }),
  }),
};
const STAND_INS: Record<string, unknown> = {
  "server-only": {},
  "next/server": {
    NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
    after: (work: () => Promise<unknown>) => void afterwards.push(work()),
  },
  "next/headers": { cookies: async () => ({}), headers: async () => new Headers() },
  "next/navigation": {
    redirect: (to: string) => {
      throw new Redirect(to);
    },
  },
  "@/lib/supabase/server": { createClient: async () => visitorSession },
  /* The real one, unless a check needs it to throw: its own calls return errors and never do. */
  "@supabase/supabase-js": {
    createClient: (...args: Parameters<typeof createClient>) => {
      if (broken === "leaky") throw new Error(`could not reach ${PEOPLE[0].email}`);
      return createClient(...args);
    },
  },
};
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const load = loader._load;
loader._load = function (id, ...rest) {
  return STAND_INS[id] ?? load.call(this, id, ...rest);
};

const INBOX = "inbox@house.invalid";
const PEOPLE = [
  { id: "a0000000-0000-4000-8000-000000000001", email: "first@admin.invalid", roster: true, approved: true },
  { id: "a0000000-0000-4000-8000-000000000002", email: "Second@Admin.invalid", roster: true, approved: true },
  { id: "a0000000-0000-4000-8000-000000000003", email: "waiting@admin.invalid", roster: true, approved: false },
  { id: "a0000000-0000-4000-8000-000000000004", email: "INBOX@house.invalid", roster: true, approved: true },
  { id: "b0000000-0000-4000-8000-000000000001", email: "member@partner.invalid", roster: false, approved: true },
];
type Mail = { to: string | string[]; from: string; reply_to?: string; subject: string; text: string };

let single: Mail[] = [];
let batches: Mail[][] = [];
let logs: string[] = [];
let broken: "" | "supabase" | "batch" | "single" | "leaky" | "recheck" = "";
/* Something another admin does just before one step of the lookup is answered. */
let meanwhile: { before: "approvals" | "address"; change: () => void } | undefined;
const interrupt = (step: "approvals" | "address") => {
  if (meanwhile?.before !== step) return;
  meanwhile.change();
  meanwhile = undefined;
};
let rosterReads = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const body = () => JSON.parse(String(init?.body));
  if (url.host === "api.resend.com") {
    if (url.pathname === "/emails") {
      single.push(body());
      if (broken === "single") return Response.json({ name: "x", message: "no" }, { status: 422 });
      return Response.json({ id: "1" });
    }
    batches.push(body());
    if (broken === "batch") return Response.json({ name: "rate_limit_exceeded", message: "no" }, { status: 429 });
    return Response.json({ data: [] });
  }
  if (url.host !== "db.invalid") throw new Error(`unexpected request to ${url.host}`);
  if (broken === "supabase") return Response.json({ message: "down" }, { status: 500 });
  if (url.pathname === "/rest/v1/admins") {
    rosterReads += 1;
    if (broken === "recheck" && rosterReads > 1) return Response.json({ message: "down" }, { status: 500 });
    return Response.json(PEOPLE.filter((p) => p.roster).map((p) => ({ user_id: p.id })));
  }
  if (url.pathname === "/rest/v1/profiles") {
    interrupt("approvals");
    const asked = url.searchParams.get("id") ?? "";
    const wantsApproved = url.searchParams.get("is_approved") === "eq.true";
    return Response.json(
      PEOPLE.filter((p) => asked.includes(p.id) && (!wantsApproved || p.approved)).map((p) => ({ id: p.id })),
    );
  }
  const id = /^\/auth\/v1\/admin\/users\/([\w-]+)$/.exec(url.pathname)?.[1];
  const person = PEOPLE.find((p) => p.id === id);
  if (!person) throw new Error(`unexpected Supabase request: ${url.pathname}`);
  interrupt("address");
  return Response.json({ id: person.id, email: person.email });
};
for (const level of ["info", "error", "warn"] as const) {
  console[level] = (...args: unknown[]) => void logs.push(args.join(" "));
}

let failed = 0;
function check(name: string, ok: boolean, detail: unknown = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`);
}

const BASE_ENV: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://db.invalid",
  SUPABASE_SECRET_KEY: "fake",
  RESEND_API_KEY: "fake",
  RESEND_FROM_EMAIL: "from@house.invalid",
  RESEND_TO_EMAIL: INBOX,
  VERCEL_ENV: "production",
};
function prepare(env: Record<string, string | undefined>, fault: typeof broken) {
  for (const [k, v] of Object.entries({ ...BASE_ENV, ...env })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  [single, batches, logs, afterwards, broken] = [[], [], [], [], fault];
  rosterReads = 0;
}
async function submit(env: Record<string, string | undefined> = {}, fault: typeof broken = "") {
  prepare(env, fault);
  const { POST } = nodeRequire("../src/app/api/resend/contact/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };
  const res = await POST(
    new Request("https://site.invalid/api/resend/contact", {
      method: "POST",
      body: JSON.stringify({ name: "Visitor", email: "visitor@example.invalid", subject: "Hello", message: "A question." }),
    }),
  );
  await Promise.all(afterwards);
  return { status: res.status, body: (await res.json()) as unknown };
}
/* Where the applicant is sent, or what the form tells them instead. */
async function apply(env: Record<string, string | undefined> = {}, fault: typeof broken = "") {
  prepare(env, fault);
  const { applyAction } = nodeRequire("../src/lib/auth/actions.ts") as {
    applyAction: (prev: unknown, form: FormData) => Promise<unknown>;
  };
  const form = new FormData();
  for (const [k, v] of Object.entries(APPLICANT)) form.set(k, v);
  const end = await applyAction({ ok: false, error: null }, form).catch((e: unknown) => {
    if (e instanceof Redirect) return e.message;
    throw e;
  });
  await Promise.all(afterwards);
  return end;
}
const APPLICANT = {
  name: "Applicant",
  email: "applicant@example.invalid",
  password: "not-a-real-one",
  city: "Lisbon",
  why: "A reason.",
};

async function main() {
  const EXPECTED = {
    from: "from@house.invalid",
    reply_to: "visitor@example.invalid",
    subject: "Contact form: Hello",
    text: "Name: Visitor\nEmail: visitor@example.invalid\nSubject: Hello\n\nA question.",
  };
  const same = (m: Mail) => Object.entries(EXPECTED).every(([k, v]) => m[k as keyof Mail] === v);

  let r = await submit();
  const copies = batches.flat();
  check("the visitor is told it was sent", r.status === 200);
  check("the business inbox gets its one email, as before", single.length === 1 && single[0].to === INBOX && same(single[0]), single);
  check(
    "each approved admin gets one copy; no unapproved admin, member or second inbox copy",
    copies.map((m) => m.to).sort().join() === "first@admin.invalid,second@admin.invalid",
    copies,
  );
  check("a copy says what the inbox says, and names one recipient", copies.every((m) => same(m) && typeof m.to === "string"));
  check("no address is logged or returned", !/\.invalid/i.test(logs.join() + JSON.stringify(r.body)), logs);

  for (const [name, env] of [
    ["a Preview", { VERCEL_ENV: "preview" }],
    ["a local production build", { VERCEL_ENV: undefined, NODE_ENV: "production" }],
  ] as const) {
    r = await submit(env);
    check(`${name} emails no admin, and the inbox as before`, r.status === 200 && batches.length === 0 && single.length === 1);
  }

  for (const [name, env, fault] of [
    ["the secret key is missing", { SUPABASE_SECRET_KEY: undefined }, ""],
    ["Supabase is down", {}, "supabase"],
    ["Resend refuses the copies", {}, "batch"],
  ] as const) {
    r = await submit(env, fault);
    check(`${name}: the form still works, and it is logged`, r.status === 200 && single.length === 1 && logs.some((l) => l.startsWith("[notify-admins]")) && !/\.invalid/i.test(logs.join()), logs);
  }

  r = await submit({}, "single");
  check("the inbox email fails: the visitor is told, as before, and no copy goes out", r.status === 502 && batches.length === 0, r);

  /* Someone stops being an admin between the first read and the send (review round 1, finding 1). */
  const [first, second, waiting] = PEOPLE;
  for (const [name, before, change, undo, expected] of [
    ["an admin removed meanwhile", "address", () => (first.roster = false), () => (first.roster = true), "second@admin.invalid"],
    ["an admin whose approval is withdrawn meanwhile", "address", () => (second.approved = false), () => (second.approved = true), "first@admin.invalid"],
    [
      "a waiting admin taken off the list, then approved as a partner,",
      "approvals",
      () => Object.assign(waiting, { roster: false, approved: true }),
      () => Object.assign(waiting, { roster: true, approved: false }),
      "first@admin.invalid,second@admin.invalid",
    ],
  ] as const) {
    meanwhile = { before, change };
    r = await submit();
    undo();
    const to = batches.flat().map((m) => m.to).sort().join();
    check(`${name} gets no copy; the others do`, r.status === 200 && single.length === 1 && to === expected, to);
  }
  r = await submit({}, "recheck");
  check("the last check cannot be made: no copy goes out, and it is logged", r.status === 200 && single.length === 1 && batches.length === 0 && logs.some((l) => l.startsWith("[notify-admins]")), logs);
  r = await submit({}, "leaky");
  check("an error that names an address is not repeated in the log", r.status === 200 && batches.length === 0 && logs.join() === "[notify-admins] failed: Error", logs);

  /* The apply form: the inbox and the applicant as before, and the same copies. */
  let end = await apply();
  const toInbox = single.filter((m) => m.to === INBOX);
  const applied = batches.flat();
  check("an application takes the applicant to their dashboard", end === "/dashboard", end);
  check(
    "the inbox and the applicant get one email each, as before",
    single.length === 2 &&
      toInbox.length === 1 &&
      toInbox[0].subject === "New application: Applicant — Lisbon" &&
      toInbox[0].reply_to === APPLICANT.email &&
      single.some((m) => m.to === APPLICANT.email),
    single,
  );
  check(
    "each approved admin gets one copy of what the inbox got, and nobody else does",
    applied.map((m) => m.to).sort().join() === "first@admin.invalid,second@admin.invalid" &&
      applied.every((m) => m.subject === toInbox[0].subject && m.text === toInbox[0].text && m.reply_to === APPLICANT.email),
    applied,
  );
  check("no password is in any email, and no address is logged", !JSON.stringify([single, batches]).includes(APPLICANT.password) && !/\.invalid/i.test(logs.join()), logs);
  end = await apply({ VERCEL_ENV: "preview" });
  check("an application on a Preview emails no admin", end === "/dashboard" && batches.length === 0 && single.length === 2);
  for (const fault of ["supabase", "batch", "single"] as const) {
    end = await apply({}, fault);
    check(`an application still goes through when the emails fail (${fault})`, end === "/dashboard", { end, logs });
  }

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
}
void main();
