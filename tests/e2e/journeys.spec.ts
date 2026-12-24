import {
  expect,
  request as playwrightRequest,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  ADMIN_MARKERS,
  DECLINED_HEADING,
  PENDING_HEADING,
  TOOLKIT_SECTIONS,
  openPanel,
  probe,
} from "./helpers/app";
import {
  browserImage,
  MP4_START,
  noisePng,
  padded,
  PDF_START,
  ZIP_START,
  type Shot,
  type Upload,
} from "./helpers/realistic-files";
import { ROLES, rolePassword, type RoleName } from "./helpers/roles";
import { expectUploadRouteShut } from "./helpers/upload-route";

/* The write journeys — run ONCE per full run (their own Playwright project,
   serial, desktop), never per-viewport, because several of them send a real,
   TEST-marked email to the HQ inbox or mutate non-production data that the
   viewport specs read.

   Emails per full run: one contact (J1), TWO application pairs (J2 — one
   applicant per decision branch, since a decision is final in the approvals
   UI). Every subject line announces the robot. J3 sends none and writes nothing:
   the Ask HQ form it used to submit left at CR1, and the block in its place only
   links to the contact form.
   All data mutations are on the NON-PRODUCTION project (the Preview's
   database) and every one is reverted or deleted before the journey ends. */

test.describe.configure({ mode: "serial" });

async function roleContext(
  browser: Browser,
  baseURL: string,
  role: keyof typeof ROLES,
): Promise<BrowserContext> {
  return browser.newContext({ baseURL, storageState: ROLES[role].storageState });
}

const TEST_SUBJECT = "ROBOT TEST — automated launch gate (please ignore)";

/* A robot signed in through supabase-js, to ask the database and Storage
   directly what the pages never would. NO signOut(): its default scope is
   global and would revoke the stored sessions other specs are using (AC-010).
   persistSession:false leaves nothing local to clean up. */
async function robotClient(role: RoleName): Promise<{ client: SupabaseClient; userId: string }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  expect(Boolean(url && key), "Supabase env vars missing — cannot probe the database").toBe(true);
  const client = createClient(url!, key!, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({
    email: ROLES[role].email,
    password: rolePassword(role),
  });
  expect(error, `${role} robot could not sign in`).toBeNull();
  return { client, userId: data.user!.id };
}

/* Three distinct 1×1 PNGs, so a member's cover can be told apart by its bytes. */
const PNG_A =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG_B =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQyvYCAAFyANCDqHNDAAAAAElFTkSuQmCC";
const PNG_C =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYYaQLAAKNAQjZ63A7AAAAAElFTkSuQmCC";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const pngFile = (name: string, base64: string) => ({
  name,
  mimeType: "image/png",
  buffer: Buffer.from(base64, "base64"),
});

/* A signed token's lifetime in seconds, read from its payload. The token
   itself is never printed or kept. */
function jwtLifetime(token: string): number | null {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { exp?: unknown; iat?: unknown };
    return typeof payload.exp === "number" && typeof payload.iat === "number"
      ? payload.exp - payload.iat
      : null;
  } catch {
    return null;
  }
}

/* A signed token's claims, never the token itself. */
function jwtClaims(token: string): Record<string, unknown> | null {
  try {
    return JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
  } catch {
    return null;
  }
}
/* What Storage says about a bad or expired token. A refusal that matches this
   proves nothing about the guard, so J14 treats it as a broken test. */
const TOKEN_REFUSAL = /signature|jwt|"exp"|exp" claim|token|expired/i;
/* TUS Upload-Metadata: comma-joined "key base64(value)" pairs. */
function tusMeta(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (header ?? "").split(",")) {
    const [k, v = ""] = pair.trim().split(" ");
    if (k) out[k] = Buffer.from(v, "base64").toString("utf8");
  }
  return out;
}
/* One resumable upload straight to Storage with a given signed token: create,
   then one PATCH, exactly as src/lib/program-library/tus-upload.ts sends them.
   Node's fetch, so neither the Preview bypass header nor a cookie goes to
   Supabase. Response bodies are only regex-tested, never printed. */
async function tusAttempt(objectName: string, token: string, bytes: Buffer, upsert: boolean) {
  const ep = `${process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "")}/storage/v1/upload/resumable/sign`;
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
  const h = {
    "Tus-Resumable": "1.0.0",
    apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    "x-signature": token,
  };
  const created = await fetch(ep, {
    method: "POST",
    headers: {
      ...h,
      "Upload-Length": String(bytes.length),
      "x-upsert": String(upsert),
      "Upload-Metadata": [
        `bucketName ${b64("program-library")}`,
        `objectName ${b64(objectName)}`,
        `contentType ${b64("image/png")}`,
        `cacheControl ${b64("3600")}`,
      ].join(","),
    },
  });
  const createBody = (await created.text()).slice(0, 300);
  if (created.status !== 201) {
    return { create: created.status, patch: null as number | null, body: createBody };
  }
  const url = new URL(created.headers.get("location") ?? "", ep);
  expect(url.host, "TUS Location left the Supabase origin").toBe(new URL(ep).host);
  const patched = await fetch(url, {
    method: "PATCH",
    headers: {
      ...h,
      "Upload-Offset": "0",
      "Content-Type": "application/offset+octet-stream",
    },
    body: new Uint8Array(bytes),
  });
  return { create: 201, patch: patched.status, body: (await patched.text()).slice(0, 300) };
}

test("FM-002 (J1): the contact form works end to end — one marked-TEST email to HQ", async ({
  page,
}) => {
  await page.goto("/contact");
  await page.getByLabel("Your name").fill("ROBOT TEST — launch gate");
  await page.getByLabel("Email address").fill("e2e-contact@robot-test.invalid");
  await page.getByLabel("Subject").fill(TEST_SUBJECT);
  await page
    .getByLabel("Your message")
    .fill(
      "This is an automated test submission from the Palestine House launch gate. No reply needed.",
    );
  await page.getByRole("button", { name: "Send Message" }).click();
  await expect(
    page.getByText("Thank you. Your enquiry has been submitted.").first(),
  ).toBeVisible({ timeout: 30_000 });
});

test("AC-014/AC-015/AD-001/FM-004/FM-005/FM-008/IN-002 (J2): the applicant journeys — apply, duplicate-proof, decline holds, approve unlocks", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(420_000);
  /* Two disposable robot applicants, because a decision is FINAL in the
     approvals UI (Approve/Decline render only while status is pending — by
     design): one applicant proves the declined branch, the other the
     approved branch. Cost, stated: TWO marked-TEST application email pairs
     per full run. */
  const runId = Date.now().toString(36);

  const applyAs = async (email: string, label: string) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await page.goto("/apply");
    await page.getByLabel("Your name").fill(label);
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel(/^Password/).fill(`Gate-${runId}-probe!`);
    await page.getByLabel("City", { exact: true }).fill("Robot Test City");
    await page.getByLabel(/Organization or group name/).fill("Automated Launch Gate");
    await page
      .getByLabel("What interests you about Palestine House?")
      .fill(
        "ROBOT TEST APPLICATION from the automated test suite. Not a real application — the robot admin decides and the account is cleaned up.",
      );
    await page.getByRole("button", { name: "Send Application" }).click();
    // A successful apply signs the applicant in and lands them on the pending
    // dashboard (S6 step 3.5 — the in-form thank-you is a fallback only).
    await page.waitForURL("**/dashboard", { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: PENDING_HEADING })).toBeVisible({
      timeout: 30_000,
    });
    return { context, page };
  };

  const declineEmail = `e2e-applicant-decline-${runId}@robot-test.invalid`;
  const approveEmail = `e2e-applicant-approve-${runId}@robot-test.invalid`;

  // AC-014: apply = sign-up, twice (one applicant per decision branch).
  const d = await applyAs(declineEmail, `ROBOT TEST Applicant D ${runId}`);
  const a = await applyAs(approveEmail, `ROBOT TEST Applicant A ${runId}`);

  // FM-004: a duplicate submission cannot create a second application — the
  // signed-in retry lands back on /dashboard.
  await d.page.goto("/apply");
  const dupForm = d.page.getByLabel("Your name");
  if (await dupForm.isVisible().catch(() => false)) {
    await dupForm.fill(`ROBOT TEST Applicant D ${runId}`);
    await d.page.getByLabel("Email address").fill(declineEmail);
    await d.page.getByLabel(/^Password/).fill(`Gate-${runId}-probe!`);
    await d.page.getByLabel("City", { exact: true }).fill("Robot Test City");
    await d.page
      .getByLabel("What interests you about Palestine House?")
      .fill("ROBOT TEST duplicate probe.");
    await d.page.getByRole("button", { name: "Send Application" }).click();
    await d.page.waitForURL("**/dashboard", { timeout: 45_000 });
  }

  // AD-001: both applications sit in the queue — exactly ONE row each
  // (FM-004's proof). Selecting a row opens the detail pane with the actions.
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  await m.goto("/admin/approvals");
  const declineRow = m.locator("tbody tr").filter({ hasText: declineEmail });
  const approveRow = m.locator("tbody tr").filter({ hasText: approveEmail });
  await expect(declineRow, "one row for the decline applicant").toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(approveRow, "one row for the approve applicant").toHaveCount(1);

  // Decline branch — AC-015's "declined stays locked out".
  await declineRow.click();
  const detail = m.locator("aside");
  await expect(detail).toContainText(declineEmail);
  await detail.getByRole("button", { name: "Decline" }).click();
  await expect(declineRow.getByText("Declined")).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => {
        await d.page.goto("/dashboard");
        return d.page.getByRole("heading", { name: DECLINED_HEADING }).count();
      },
      { timeout: 45_000 },
    )
    .toBeGreaterThan(0);
  // A declined account gets the same truthful answer on every section page (CR1),
  // and waiting for it means the count below reads a finished page.
  // The /program landing and the Program Library hold it too (PL1).
  for (const section of [...TOOLKIT_SECTIONS, "/program", "/program/library"]) {
    await d.page.goto(section);
    await expect(
      d.page.getByRole("heading", { name: DECLINED_HEADING }),
      `no declined notice on ${section}`,
    ).toBeVisible({ timeout: 30_000 });
    expect(
      await d.page.locator('a[href$="/guide"]').count(),
      `declined account saw a guide link on ${section}`,
    ).toBe(0);
  }

  // Approve branch — the one unlock this site has.
  await approveRow.click();
  await expect(detail).toContainText(approveEmail);
  await detail.getByRole("button", { name: "Approve" }).click();
  await expect(approveRow.getByText("Approved")).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => {
        await a.page.goto("/setup");
        return a.page.locator('a[href$="/guide"]').count();
      },
      { timeout: 45_000 },
    )
    .toBeGreaterThan(0);

  await d.context.close();
  await a.context.close();
  await admin.close();
});

test("FM-006 (J3): the Community Contacts block links an approved partner to /contact and submits nothing — and never shows for a pending one", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  /* The block replaced the Ask HQ form at CR1. It holds guidance and a link, so
     this journey writes no row and sends no email: the contact form it leads to is
     opened here and never filled. The old RPC and its table remain in the database,
     unreached; the watcher below is what would notice a page reaching for them. */
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  const writes: string[] = [];
  p.on("request", (request) => {
    if (
      request.method() === "POST" &&
      (request.headers()["next-action"] || request.url().includes("/api/"))
    ) {
      writes.push(request.url());
    }
  });

  await p.goto("/support");
  const block = p.locator("section#community-contacts");
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(
    block.getByRole("heading", { name: "Need a community contact?" }),
  ).toBeVisible();
  await expect(block.locator("form, input, select, textarea, button")).toHaveCount(0);
  await expect(block).toContainText("it does not post a question to community members");
  // The optional Aswātna line: its address and its site, both plain links.
  await expect(block.locator('a[href^="mailto:"]')).toHaveCount(1);
  await expect(block.locator('a[href="https://aswatnastudio.com/"]')).toHaveCount(1);

  const link = block.getByRole("link", { name: "Request Community Contacts" });
  await expect(link).toHaveAttribute("href", "/contact");
  await link.click();
  await p.waitForURL("**/contact", { timeout: 45_000 });
  await expect(p.getByRole("button", { name: "Send Message" })).toBeVisible({
    timeout: 30_000,
  });
  expect(writes, "the Community Contacts walk submitted something").toHaveLength(0);
  await approved.close();

  // Pending: the pending notice, and none of the block in what was sent.
  const pending = await roleContext(browser, baseURL!, "pending");
  const q = await pending.newPage();
  await q.goto("/support");
  await expect(q.getByRole("heading", { name: PENDING_HEADING })).toBeVisible({
    timeout: 30_000,
  });
  await expect(q.locator("#community-contacts")).toHaveCount(0);
  expect(
    (await q.content()).includes("Need a community contact?"),
    "the Community Contacts block reached a pending partner",
  ).toBe(false);
  await pending.close();
});

test("FM-007 (J4): /account saves a display name and changes a password — as the pending partner", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const pending = await roleContext(browser, baseURL!, "pending");
  const p = await pending.newPage();
  await p.goto("/account");

  // Display name: change, verify it stuck, restore. The save is a server
  // action — poll with reloads rather than racing the commit.
  const original = ROLES.pending.fullName;
  const saveName = async (value: string) => {
    await p.goto("/account");
    await p.getByLabel("Display name").fill(value);
    await p.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(
        async () => {
          await p.reload();
          return p.getByLabel("Display name").inputValue();
        },
        { timeout: 30_000 },
      )
      .toBe(value);
  };
  await saveName(`${original} (renamed)`);
  await saveName(original);

  // Password: /account deliberately offers NO in-place change — the Password
  // card links to the reset flow (/forgot-password). The robot asserts the
  // path exists; the reset flow's safety is AC-013's, and the full email walk
  // is the owner's manual line (MN-003).
  await p.goto("/account");
  const changeLink = p.getByRole("link", { name: "Change password" });
  await expect(changeLink).toBeVisible();
  await expect(changeLink).toHaveAttribute("href", "/forgot-password");
  await pending.close();
});

test("CT-007/AD-003 (J5): Draft hides a focus area everywhere; Live restores it; reorder works", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(420_000);
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  // Every step is bounded, so a stuck one fails while the page is alive for the clean-up.
  m.setDefaultTimeout(60_000);
  m.on("dialog", (dialog) => void dialog.accept());
  await m.goto("/admin/content/focus-areas");

  // The screen is a table per section: Title · Live/Draft · files · ↑↓ · Edit.
  // Work on the FIRST topic of the first table — its title is read at runtime
  // and never committed anywhere (public repo).
  const firstTable = m.locator("table").first();
  await expect(firstTable.locator("tbody tr").first()).toBeVisible({
    timeout: 30_000,
  });
  const title = (
    await firstTable.locator("tbody tr").first().locator("td").first().textContent()
  )?.trim();
  expect(title, "could not read the first topic's title").toBeTruthy();

  // AD-003 reorder: move it down, then back up — the table order follows.
  await m.getByRole("button", { name: `Move ${title} down` }).click();
  await expect(
    firstTable.locator("tbody tr").nth(1).locator("td").first(),
  ).toHaveText(title!, { timeout: 30_000 });
  await m.getByRole("button", { name: `Move ${title} up` }).click();
  await expect(
    firstTable.locator("tbody tr").first().locator("td").first(),
  ).toHaveText(title!, { timeout: 30_000 });

  // CT-007: open the editor and move it back to Draft.
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  const guideLinks = async () => {
    const all = new Set<string>();
    for (const section of TOOLKIT_SECTIONS) {
      await p.goto(section);
      await p
        .waitForSelector('a[href$="/guide"]', { state: "attached", timeout: 30_000 })
        .catch(() => {});
      for (const href of await p.$$eval('a[href$="/guide"]', (as) =>
        as.map((el) => (el as HTMLAnchorElement).getAttribute("href") ?? ""),
      )) {
        all.add(href);
      }
    }
    return all;
  };
  const countAll = async () => (await guideLinks()).size;
  const before = await guideLinks();

  const row = () => m.locator("tbody tr").filter({ hasText: title! }).first();
  const makeItLive = async () => {
    await m.goto("/admin/content/focus-areas");
    await row().getByRole("button", { name: "Edit" }).click();
    await m.getByRole("button", { name: "Make it Live" }).click();
    await expect(row().getByText("Live")).toBeVisible({ timeout: 30_000 });
  };
  await row().getByRole("button", { name: "Edit" }).click();
  await m.getByRole("button", { name: "Move back to Draft" }).click();
  await expect(row().getByText("Draft")).toBeVisible({ timeout: 30_000 });

  let restored = false;
  try {
    // The approved partner no longer sees it: 21 focus areas, title nowhere.
    await expect.poll(countAll, { timeout: 120_000 }).toBe(21);
    for (const section of TOOLKIT_SECTIONS) {
      await p.goto(section);
      expect(
        (await p.content()).includes(title!),
        `"${title}" still on ${section}`,
      ).toBe(false);
    }

    // Its guide URL, known from before, is now the private not-found page.
    const after = await guideLinks();
    const gone = [...before].filter((href) => !after.has(href));
    expect(gone, "exactly one guide should have dropped out").toHaveLength(1);
    await p.goto(gone[0]);
    await expect(p.getByRole("heading", { name: "That page doesn’t exist." })).toBeVisible({
      timeout: 30_000,
    });

    // And search does not offer it. The shortcuts appear once the index has arrived.
    await p.goto("/dashboard");
    await p.getByRole("button", { name: "Search Resources" }).first().click();
    const dialog = p.locator("dialog.pw-overlay");
    await expect(dialog.locator(".pw-search-shortcut").first()).toBeVisible({
      timeout: 30_000,
    });
    await dialog.getByPlaceholder(/Search focus areas/).fill(title!);
    await expect(dialog.locator(".pw-result-title").filter({ hasText: title! })).toHaveCount(0);

    // Restore Live, and the world comes back.
    await makeItLive();
    restored = true;
    await expect.poll(countAll, { timeout: 120_000 }).toBe(22);

    // AD-003 create: a new focus area opens as its real row once saved. Left in the blank
    // form, which has no id, every further Save would create another one.
    const NEW_TITLE = "Robot Test Focus Area";
    const newRow = () => m.locator("tbody tr").filter({ hasText: NEW_TITLE });
    const deleteNew = async () => {
      await m.goto("/admin/content/focus-areas");
      await expect(m.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 });
      if ((await newRow().count()) === 0) return;
      await newRow().getByRole("button", { name: "Edit" }).click();
      await m.getByRole("button", { name: "Delete…" }).click();
      await m.locator('input[name="confirm"]').fill(NEW_TITLE);
      await m.getByRole("button", { name: "Delete for good" }).click();
      await expect(newRow()).toHaveCount(0, { timeout: 30_000 });
    };
    try {
      // A leftover from a crashed run would be refused as a duplicate, so sweep it first.
      await deleteNew();
      await m.getByRole("button", { name: "+ New focus area" }).click();
      await m.locator('input[name="title"]').fill(NEW_TITLE);
      await m.locator('input[name="code"]').fill("9.9");
      await m.getByRole("button", { name: /^Save/ }).first().click();
      await expect(m).toHaveURL(/[?&]id=/, { timeout: 30_000 });
      await expect(m.getByRole("heading", { name: NEW_TITLE })).toBeVisible({ timeout: 30_000 });
      await expect(m.getByRole("button", { name: "Saved" })).toBeDisabled();
      await expect(newRow()).toHaveCount(1);
    } finally {
      // NEVER leave a robot focus area behind, for the same reason.
      await deleteNew().catch(() => {});
    }
    await expect(newRow()).toHaveCount(0);
  } finally {
    // NEVER leave the store drafted — a mid-test crash once poisoned a later
    // run. Best-effort self-heal before handing the worker back.
    if (!restored) {
      await makeItLive().catch(() => {});
    }
    await approved.close();
    await admin.close();
  }
});

test("AD-002 (J6): the pages editor saves — and the platform shows it", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  const marker = " (ROBOT TEST)";

  // The screen lists the five fixed pages; Edit opens the one editor.
  const openSetupEditor = async () => {
    await m.goto("/admin/content/pages");
    await m
      .locator("tbody tr")
      .filter({ hasText: "Setup" })
      .getByRole("button", { name: "Edit" })
      .click();
    const field = m.locator("textarea").first();
    await expect(field).toBeVisible({ timeout: 30_000 });
    return field;
  };

  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  const setupShows = async (needle: string) => {
    await p.goto("/setup");
    /* .first(): during a client transition the old and new <main> can both
       be mounted for a moment, and a bare locator("main") then fails strict
       mode. Observed once on a slow Preview; not a site defect (the id is
       React's, and only one survives the transition). */
    return (await p.locator("main").first().innerText()).includes(needle);
  };

  const field = await openSetupEditor();
  const original = await field.inputValue();
  let reverted = false;
  const revert = async () => {
    const again = await openSetupEditor();
    await again.fill(original);
    await m.getByRole("button", { name: "Save" }).first().click();
    await expect
      .poll(async () => setupShows(marker), { timeout: 60_000 })
      .toBe(false);
    reverted = true;
  };

  try {
    // Edit: append the marker, save, and see it on the partner's /setup.
    await field.fill(`${original}${marker}`);
    await m.getByRole("button", { name: "Save" }).first().click();
    await expect
      .poll(async () => setupShows(marker), { timeout: 60_000 })
      .toBe(true);

    // Restore immediately — the platform's copy is locked content.
    await revert();
  } finally {
    // NEVER leave the marker in the store — a crash mid-test once left one.
    if (!reverted) {
      await revert().catch(() => {});
    }
    await approved.close();
    await admin.close();
  }
});

test("AD-004 (J7): the files manager uploads, serves, refuses and deletes", async ({
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(300_000);
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();

  const serverAnswered = () =>
    m.waitForResponse(
      (r) =>
        r.request().method() === "POST" && !!r.request().headers()["next-action"],
      { timeout: 45_000 },
    );

  const openFocusArea = async () => {
    await m.goto("/admin/content/files");
    /* The visible one: while the page streams in, a second copy of this select can
       be in the document for a moment. */
    await m
      .getByLabel("Focus area")
      .filter({ visible: true })
      .first()
      .selectOption({ label: "Find and Prepare the Space" });
    await expect(m.getByRole("button", { name: "+ Add template" })).toBeVisible({
      timeout: 30_000,
    });
  };

  /* Delete every ROBOT TEST template through the app's own flow (typed-name
     confirmation). Runs BEFORE the test (sweeping any leftover from a
     crashed earlier run) and again in finally. */
  const deleteRobotTemplates = async () => {
    for (let i = 0; i < 6; i += 1) {
      await openFocusArea();
      const editBtn = m
        .getByRole("button", { name: /Edit “ROBOT TEST template/ })
        .first();
      if (!(await editBtn.isVisible().catch(() => false))) break;
      const label = (await editBtn.textContent()) ?? "";
      const match = label.match(/“(.+)”/);
      if (!match) break;
      await editBtn.click();
      await m.getByRole("button", { name: "Delete file…" }).last().click();
      await m.locator('input[name="confirm"]').fill(match[1]);
      /* Wait for the server, then let the fresh load above answer. This screen can
         sit on "Deleting…" after the delete has finished (PROJECT-STATUS §7 #14), so
         its own list proves nothing, and the old check on the Edit button passed
         while the delete was still running, because an open row has none. The
         partner-side poll after this is what proves the store is back. */
      const done = serverAnswered();
      await m.getByRole("button", { name: "Delete for good" }).click();
      await done;
    }
  };

  await deleteRobotTemplates();
  const runId = Date.now().toString(36);
  const title = `ROBOT TEST template ${runId} (delete me)`;

  try {
    await openFocusArea();
    // Open the add-template form (Name · Short code · File · Add template).
    await m.getByRole("button", { name: "+ Add template" }).click();
    const addForm = m
      .locator("form")
      .filter({ has: m.getByRole("button", { name: "Add template" }) });
    /* React resets a form when its action finishes, refused or not, so a submit
       puts every field back first. */
    const submitAddForm = async (code: string, path: string, rowTitle = title) => {
      await addForm.locator('input[name="title"]').fill(rowTitle);
      await addForm.locator('input[name="code"]').fill(code);
      await addForm.locator('input[type="file"]').setInputFiles(path);
      const done = serverAnswered();
      await addForm.getByRole("button", { name: "Add template" }).click();
      await done;
    };
    // A fresh load, because this screen can go stale after a change that saved.
    const expectSaved = async (rowTitle: string) => {
      await openFocusArea();
      await expect(m.getByRole("button", { name: `Edit “${rowTitle}”` })).toBeVisible({
        timeout: 30_000,
      });
    };

    // The type check refuses what it should — and says what arrived.
    const txtPath = testInfo.outputPath("robot-test.txt");
    writeFileSync(txtPath, "not a document");
    await addForm.locator('input[type="file"]').setInputFiles(txtPath);
    await expect(
      addForm.getByText(
        "That’s a .txt file. Please save it as .docx, a PNG or an SVG and upload it again.",
      ),
    ).toBeVisible({ timeout: 10_000 });

    // A PDF too: the copy has no download label for one (D-CR1-5).
    const refusedPdfPath = testInfo.outputPath("robot-test-refused.pdf");
    writeFileSync(refusedPdfPath, "%PDF-1.4");
    await addForm.locator('input[type="file"]').setInputFiles(refusedPdfPath);
    await expect(
      addForm.getByText(
        "That’s a .pdf file. Please save it as .docx, a PNG or an SVG and upload it again.",
      ),
    ).toBeVisible({ timeout: 10_000 });

    // The size check refuses a file over 4 MB, client-side, before any upload.
    const bigPath = testInfo.outputPath("robot-test-too-big.docx");
    writeFileSync(bigPath, Buffer.alloc(4_200_000, 0x20));
    await addForm.locator('input[type="file"]').setInputFiles(bigPath);
    await expect(addForm.getByText(/over 4 MB/)).toBeVisible({ timeout: 10_000 });

    // The two formats CR1 added carry the server's own checks, both made before
    // anything is stored: a PNG needs the code LOGO, and an SVG may not script.
    const pngPath = testInfo.outputPath("robot-test-logo.png");
    writeFileSync(pngPath, "not really a logo");
    await submitAddForm("T99", pngPath);
    await expect(addForm.getByText(/doesn’t match its code/)).toBeVisible({
      timeout: 30_000,
    });
    const svgPath = testInfo.outputPath("robot-test-layout.svg");
    writeFileSync(
      svgPath,
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await submitAddForm("SVG-9", svgPath);
    await expect(addForm.getByText(/it has a script element/)).toBeVisible({
      timeout: 30_000,
    });

    // A tiny Word file goes through and lands in the list. This screen reads a
    // .docx by its name only, so a zip's first bytes are enough.
    const docxPath = testInfo.outputPath("robot-test-template.docx");
    writeFileSync(docxPath, Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]));
    await submitAddForm("T99", docxPath);
    await expectSaved(title);

    // A row's code says what it is, so it cannot be edited into something untrue.
    await m.getByRole("button", { name: `Edit “${title}”` }).click();
    const renameForm = m
      .locator("form")
      .filter({ has: m.getByRole("button", { name: "Save name" }) });
    for (const [code, refusal] of [
      ["LOGO", /doesn’t match its code/],
      ["OV", /already has its Overview/],
      ["T01", /already has a file with the code T01/],
    ] as const) {
      await renameForm.locator('input[name="code"]').fill(code);
      const answered = serverAnswered();
      await renameForm.getByRole("button", { name: "Save name" }).click();
      await answered;
      await expect(renameForm.getByText(refusal)).toBeVisible({ timeout: 30_000 });
    }
    await openFocusArea();

    // A real PNG and a clean SVG go through as well, each under its own code.
    const realPngPath = testInfo.outputPath("robot-test-real-logo.png");
    writeFileSync(
      realPngPath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const cleanSvgPath = testInfo.outputPath("robot-test-clean-layout.svg");
    writeFileSync(
      cleanSvgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    const logoTitle = `ROBOT TEST template ${runId} logo (delete me)`;
    const layoutTitle = `ROBOT TEST template ${runId} layout (delete me)`;
    for (const [code, path, rowTitle] of [
      ["LOGO", realPngPath, logoTitle],
      ["SVG-9", cleanSvgPath, layoutTitle],
    ]) {
      await m.getByRole("button", { name: "+ Add template" }).click();
      await submitAddForm(code, path, rowTitle);
      await expectSaved(rowTitle);
    }

    // The partner side serves them: the topic's grid now carries all three.
    const approved = await roleContext(browser, baseURL!, "approved");
    const p = await approved.newPage();
    const robotRowsOnSetup = async () => {
      await p.goto("/setup");
      const html = await p.content();
      return [title, logoTitle, layoutTitle].filter((t) => html.includes(t)).length;
    };
    await expect.poll(robotRowsOnSetup, { timeout: 60_000 }).toBe(3);

    // And each row hands its file over, under the name it was uploaded with: the stored
    // key ends in the file's own name since CR1.
    const panel = await openPanel(p, "/setup", "find-and-prepare-the-space");
    for (const [name, fileName] of [
      [`Download Word File: ${title}`, "robot-test-template.docx"],
      [`Download Logo: ${logoTitle}`, "robot-test-real-logo.png"],
      [`Download Editable Layout: ${layoutTitle}`, "robot-test-clean-layout.svg"],
    ]) {
      const row = panel.getByRole("button", { name, exact: true });
      await expect(row).toBeVisible({ timeout: 30_000 });
      const waiting = p.waitForEvent("download", { timeout: 45_000 });
      await row.click();
      expect((await waiting).suggestedFilename()).toBe(fileName);
    }

    // And all are deleted again — typed-name confirmation, store back as it was.
    await deleteRobotTemplates();
    await expect.poll(robotRowsOnSetup, { timeout: 60_000 }).toBe(0);
    await approved.close();
  } finally {
    // NEVER leave a robot template in the store.
    await deleteRobotTemplates().catch(() => {});
    await admin.close();
  }
});

test("AD-006 (J10): a video link pasted in the CMS goes live with no code change, plays on the page, and comes off again", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(360_000);
  /* The owner adds finished videos without a sprint, so this is the promise: paste a
     link, save, and the partner's button works; clear it, and the placeholder is back.
     Both kinds of placement: the four on /dashboard (Pages screen) and the 22 on the
     focus-area cards (Focus areas screen). The link is a well-formed id that is no video.
     Since L1 (2026-11-17) "works" means it plays on the page: a player that opens over
     the card and closes back to it, never a link out to YouTube. */
  const LINK = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
  // Rebuilt from the id on the privacy-enhanced host, never the pasted address.
  const EMBED = "https://www.youtube-nocookie.com/embed/aaaaaaaaaaa?autoplay=1&rel=0&playsinline=1";
  const GUIDE_LINE = "Robot test line, saved and then taken out again.";
  const LATE_LINE = "Robot test line typed while the Save was under way.";
  const GUIDE_PAGE = "/setup/get-ready-to-open/guide";
  const FORM_ROUTE = "**/admin/content/focus-areas**";
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  // Every step is bounded, so a stuck one fails here while the page is still alive for the
  // clean-up below. A test that times out closes the browser before its finally can work.
  m.setDefaultTimeout(60_000);
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();

  const savePage = async (value: string) => {
    await m.goto("/admin/content/pages?page=setup");
    const field = m.locator('input[name="youtubeUrl"]').filter({ visible: true }).first();
    await expect(field).toBeVisible({ timeout: 60_000 });
    await field.fill(value);
    await m.getByRole("button", { name: "Save", exact: true }).click();
  };
  const editFocusArea = async () => {
    await m.goto("/admin/content/focus-areas");
    await m
      .locator("tbody tr")
      .filter({ hasText: "Get Ready to Open" })
      .first()
      .getByRole("button", { name: "Edit" })
      .click();
    const field = m.locator('input[name="youtubeUrl"]').filter({ visible: true }).first();
    await expect(field).toBeVisible({ timeout: 60_000 });
    return field;
  };
  // Bounded: with nothing changed this button stays disabled, and a click would wait out
  // the whole test and report that instead of the real failure.
  const pressSave = () =>
    m.getByRole("button", { name: /^Save/ }).first().click({ timeout: 30_000 });
  const saveFocusArea = async (value: string) => {
    const field = await editFocusArea();
    await field.fill(value);
    await pressSave();
  };
  const guideText = m.locator('textarea[name="simpleGuideMd"]');
  const saved = () => expect(m.getByText("Saved.").first()).toBeVisible({ timeout: 30_000 });
  // Set just before the first Save on the card: that Save is meant to be refused, and if a
  // bug lets it through, the link and the edited guide are what the clean-up must put back.
  let guideBefore: string | null = null;
  // A live Watch Video is a button named exactly that; a placeholder is named with its
  // message ("Watch Video. Video coming soon."), so `exact` tells the two apart.
  const dashboardVideos = () => p.getByRole("button", { name: "Watch Video", exact: true });
  const cardVideos = () =>
    p
      .locator("#topic-get-ready-to-open")
      .getByRole("button", { name: "Watch Video", exact: true });
  const players = () => p.locator('iframe[src*="youtube-nocookie.com"]');
  /* Nothing is framed before the press; the press opens a player named for its card,
     framing exactly EMBED; closing it (Escape, or Close video) removes the frame, gives
     focus back to Watch Video, and the partner never left the page. */
  const playsOnThePage = async (
    trigger: Locator,
    title: string,
    closeWith: "Escape" | "Close video",
  ) => {
    const at = p.url();
    await expect(players()).toHaveCount(0);
    // A press before hydration does nothing, so press until the player answers. Only
    // while it is shut: once it is open the page behind is inert, and pressing again
    // would wait on a button the modal covers.
    const player = p.getByRole("dialog", { name: title, exact: true });
    await expect(async () => {
      if (!(await player.isVisible())) await trigger.click({ timeout: 2_000 });
      await expect(player).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(player.locator("iframe")).toHaveAttribute("src", EMBED);
    await expect(player.locator("iframe")).toHaveAttribute("title", title);
    if (closeWith === "Escape") await p.keyboard.press("Escape");
    else await player.getByRole("button", { name: "Close video" }).click();
    await expect(player).toHaveCount(0);
    await expect(players()).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(p.url(), "Watch Video navigated").toBe(at);
  };

  try {
    // The Overview: refused when it is not YouTube, live when it is, for that card only.
    await savePage("https://example.com/a-video");
    await expect(m.getByText(/doesn’t look like a YouTube link/)).toBeVisible({ timeout: 30_000 });
    await expect(
      m.locator('input[name="youtubeUrl"]').filter({ visible: true }).first(),
    ).toHaveValue("https://example.com/a-video");
    await savePage(LINK);
    await expect(m.getByText("Saved.")).toBeVisible({ timeout: 30_000 });
    await p.goto("/dashboard");
    await expect(dashboardVideos()).toHaveCount(1, { timeout: 60_000 });
    await expect(
      p.getByRole("button", { name: "Watch Video. Video coming soon." }),
    ).toHaveCount(3);
    await expect(p.getByRole("link", { name: "Watch Video" })).toHaveCount(0);
    await playsOnThePage(dashboardVideos(), "Setup", "Escape");

    // A refusal loses nothing, and writes nothing: what was typed stays for correcting, and
    // the photo does not drop to the select's first option, which a second Save would write.
    const field = await editFocusArea();
    const photo = m.locator('select[name="imagePath"]');
    const photoBefore = await photo.inputValue();
    expect(photoBefore, "this card needs a photo to lose").not.toBe("");
    const guideNow = await guideText.inputValue();
    const edited = `${guideNow}\nNever saved: this Save is refused.`;
    await guideText.fill(edited);
    await field.fill("https://example.com/a-video");
    guideBefore = guideNow;
    await pressSave();
    await expect(m.getByText(/doesn’t look like a YouTube link/)).toBeVisible({ timeout: 30_000 });
    await expect(field).toHaveValue("https://example.com/a-video");
    await expect(guideText).toHaveValue(edited);
    await expect(photo).toHaveValue(photoBefore);
    // And the store says so, read back from the server.
    await expect(await editFocusArea()).toHaveValue("");
    await expect(guideText).toHaveValue(guideNow);

    // A focus-area card, the same way.
    await saveFocusArea(LINK);
    await saved();
    await p.goto("/setup");
    await expect(cardVideos()).toHaveCount(1, { timeout: 60_000 });
    await expect(p.getByRole("button", { name: "Watch Video", exact: true })).toHaveCount(1);
    await expect(p.getByRole("link", { name: "Watch Video" })).toHaveCount(0);
    await playsOnThePage(cardVideos(), "Get Ready to Open", "Close video");

    /* The L1 review (Codex, round 1): the search opened over the player, then Back, left
       the page unscrollable once both had closed, because each layer restored the page's
       scroll from its own saved copy. Both now share one lock (pw-scroll-lock.ts): locked
       while either is open, released when the last one closes, in any order. */
    const pageOverflow = () => p.evaluate(() => document.documentElement.style.overflow);
    const search = p.getByRole("dialog", { name: "Search Resources" });
    const cardPlayer = p.getByRole("dialog", { name: "Get Ready to Open", exact: true });
    // The reviewer's exact path. /setup is reached by the header link, not a page load, so
    // Back stays inside the app and the shared layout (and its search) survives it; after a
    // page load, Back reloads the whole document and takes the search with it.
    await p.goto("/dashboard");
    const setupLink = p
      .locator("#pw-header")
      .getByRole("link", { name: "Setup", exact: true })
      .filter({ visible: true })
      .first();
    await expect(async () => {
      if (!/\/setup$/.test(p.url())) await setupLink.click({ timeout: 2_000 });
      await expect(p).toHaveURL(/\/setup$/, { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await expect(cardVideos()).toHaveCount(1, { timeout: 60_000 });
    await expect(async () => {
      if (!(await cardPlayer.isVisible())) await cardVideos().click({ timeout: 2_000 });
      await expect(cardPlayer).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await p.keyboard.press("Control+k");
    await expect(search).toBeVisible({ timeout: 30_000 });
    expect(await pageOverflow(), "locked with both layers open").toBe("hidden");
    await p.goBack();
    await expect(p).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
    await expect(cardPlayer).toHaveCount(0);
    await expect(search).toBeVisible();
    expect(await pageOverflow(), "still locked while the search is open").toBe("hidden");
    await p.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expect
      .poll(pageOverflow, { message: "the page scrolls again once both have closed" })
      .toBe("");

    // That Save did not send the guide, because nobody touched it. One that was edited is
    // sent, and the partner reads it. The clean-up below puts the text back.
    await editFocusArea();
    await guideText.fill(`${guideNow}\n${GUIDE_LINE}`);
    // The form stays editable during a Save, so hold its answer back and type meanwhile.
    // That later text is not stored yet: Save must stay on, and the next Save must send it.
    await m.route(FORM_ROUTE, async (route) => {
      if (route.request().method() === "POST") {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
      }
      await route.continue();
    });
    await pressSave();
    await expect(m.getByRole("button", { name: "Saving…" })).toBeVisible();
    await guideText.fill(`${guideNow}\n${GUIDE_LINE}\n${LATE_LINE}`);
    await saved();
    await m.unroute(FORM_ROUTE);
    await expect(m.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await pressSave();
    await expect(m.getByRole("button", { name: "Saved", exact: true })).toBeDisabled({
      timeout: 30_000,
    });
    await p.goto(GUIDE_PAGE);
    await expect(p.getByText(GUIDE_LINE)).toBeVisible({ timeout: 60_000 });
    await expect(p.getByText(LATE_LINE)).toBeVisible();
  } finally {
    // NEVER leave a link behind: CT-009 expects all 26 back on the placeholder. Each wait
    // for "Saved." follows a press that worked, so a Save with nothing to do costs no more.
    await savePage("").then(saved).catch(() => {});
    if (guideBefore !== null) {
      const original = guideBefore;
      await editFocusArea()
        .then(async (field) => {
          if ((await guideText.inputValue()) !== original) await guideText.fill(original);
          await field.fill("");
          await pressSave();
          await saved();
        })
        .catch(() => {});
    }
  }

  // Cleared, and every one of them says so again.
  await p.goto("/dashboard");
  await expect(
    p.getByRole("button", { name: "Watch Video. Video coming soon." }),
  ).toHaveCount(4, { timeout: 60_000 });
  await expect(dashboardVideos()).toHaveCount(0);
  await p.goto("/setup");
  await expect(p.locator("#topic-get-ready-to-open")).toBeVisible({ timeout: 60_000 });
  await expect(cardVideos()).toHaveCount(0);
  await p.goto(GUIDE_PAGE);
  await expect(p.locator("main").first()).toBeVisible({ timeout: 60_000 });
  await expect(p.getByText(GUIDE_LINE)).toHaveCount(0);

  await approved.close();
  await admin.close();
});

test("AD-005 (J8): admin management adds and removes — and refuses self-removal", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  await m.goto("/admin/content/admins");

  const pendingRow = () =>
    m.locator("li, tr, article").filter({ hasText: ROLES.pending.email }).first();

  let removed = false;
  try {
    // Add the pending robot (an existing, obviously-fake account) as an admin…
    const emailBox = m.locator("input[type='email'], input[name*='email']").first();
    await emailBox.fill(ROLES.pending.email);
    await m.getByRole("button", { name: /add/i }).first().click();
    await expect(m.getByText(ROLES.pending.email)).toBeVisible({ timeout: 30_000 });

    // …and remove them again. The store ends exactly as it started.
    await pendingRow().getByRole("button", { name: "Remove" }).click();
    await expect(m.getByText(ROLES.pending.email)).toHaveCount(0, { timeout: 30_000 });
    removed = true;

    // Removing yourself is refused — the refusal is the PASS.
    const selfRow = m
      .locator("li, tr, article")
      .filter({ hasText: ROLES.admin.email })
      .first();
    await selfRow.getByRole("button", { name: "Remove" }).click();
    /* The refusal itself: the row is already showing, so its being visible straight
       after the click would pass before the server had answered. */
    await expect(m.getByText("You can’t remove your own admin access.")).toBeVisible({
      timeout: 30_000,
    });
    await expect(m.getByText(ROLES.admin.email)).toBeVisible({ timeout: 30_000 });
  } finally {
    /* NEVER leave the pending robot in `admins`. If this test dies between
       the add and the remove, the pending robot becomes a real admin on the
       test project — and AC-003/AC-006 would then fail on the NEXT run
       looking exactly like a gate breach, which is the worst possible false
       alarm. (D-SYS-1 review finding F6; the same lesson J5/J6/J7 already
       carry.) Best-effort, and it must not mask the original failure. */
    if (!removed) {
      try {
        await m.goto("/admin/content/admins");
        if (await pendingRow().count()) {
          await pendingRow().getByRole("button", { name: "Remove" }).click();
          await expect(m.getByText(ROLES.pending.email)).toHaveCount(0, {
            timeout: 30_000,
          });
        }
      } catch {
        /* swallowed: the assertion that brought us here is the real report */
      }
    }
    await admin.close();
  }
});

test("PL-013/PL-014/PL-015 (J11): the Program Library publishes to members and comes off again — with a real resumable cover upload; a lost save and a refused upload change nothing members see; a member's session can never read a file's path or list the bucket", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(720_000);
  /* One robot entry, reused across runs: there is no delete in the manager (by
     design), so the journey finds its own entry by name, or adds it once, and
     always leaves it as a DRAFT with no file. Non-production data only; the
     address is in the reserved .invalid domain, so it can never reach anyone. */
  const TITLE = "E2E Robot Contact";
  const BASE = "/admin/content/program-library";
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  /* Leaving an editor with unsaved changes asks first; the journey always
     means to leave. */
  m.on("dialog", (dialog) => void dialog.accept());
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  /* Cold Preview functions can take several seconds to render a page. */
  const SLOW = { timeout: 30_000 };

  const openList = async () => {
    await m.goto(`${BASE}?collection=artists`);
    await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  };
  const robotRow = () => m.getByRole("row").filter({ hasText: TITLE });
  const openEditor = async () => {
    await openList();
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit artist" })).toBeVisible(SLOW);
  };
  const coverInput = () => m.getByLabel("Cover photo (optional)", { exact: true });
  const submit = () => m.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();

  // Arrive the way an admin does: from the content hub, by clicking its
  // card. The upload CSP is sent per document, so this proves the card loads
  // a new document; a client-side navigation would keep the hub's
  // connect-src 'self' and the upload below would be blocked (PL1 review
  // round 1, finding 1).
  await m.goto("/admin/content");
  await m.getByRole("link", { name: /Program Library/ }).click();
  await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  await m.getByRole("button", { name: "Artists", exact: true }).filter({ visible: true }).click();
  await expect(m.getByRole("link", { name: "Add artist" }).filter({ visible: true })).toBeVisible(
    SLOW,
  );

  // A crashed earlier run may have left it published: unpublish first.
  if (await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).count()) {
    await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
    await expect(robotRow().getByText("Draft")).toBeVisible({ timeout: 30_000 });
  }
  if (await robotRow().count()) {
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit artist" })).toBeVisible(SLOW);
  } else {
    await m.getByRole("link", { name: "Add artist" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Add artist" })).toBeVisible(SLOW);
    await m.locator("#pl-f-title").filter({ visible: true }).fill(TITLE);
  }

  // Category (the first one offered), a way to reach them, and a cover photo:
  // a 1×1 PNG, small, but it travels the same TUS path as a 50 GB film.
  await m.locator("#pl-f-category").filter({ visible: true }).selectOption({ index: 1 });
  await m.locator("#pl-f-email").filter({ visible: true }).fill("e2e@robot-test.invalid");
  await coverInput().setInputFiles(pngFile("robot-cover.png", PNG_A));
  const storageCalls: string[] = [];
  /* The upload token's lifetime and Storage's Upload-Expires, recorded as
     annotations for the record: hosted settings the code does not assume. */
  const tokenLifetimes: number[] = [];
  let uploadExpires: string | null = null;
  /* The entry save is the only server action that carries the contact email. */
  let saveRequests = 0;
  m.on("request", (r) => {
    if (r.url().includes("/storage/v1/upload/resumable")) {
      storageCalls.push(r.method());
      const signature = r.headers()["x-signature"];
      const life = r.method() === "POST" && signature ? jwtLifetime(signature) : null;
      if (life !== null) tokenLifetimes.push(life);
    }
    if (
      r.method() === "POST" &&
      r.url().includes(BASE) &&
      (r.postData() ?? "").includes("e2e@robot-test.invalid")
    ) {
      saveRequests += 1;
    }
  });
  m.on("response", (r) => {
    if (r.url().includes("/storage/v1/upload/resumable") && r.request().method() === "POST") {
      uploadExpires = r.headers()["upload-expires"] ?? uploadExpires;
    }
  });
  m.on("console", (msg) => {
    if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) {
      storageCalls.push(`CSP: ${msg.text()}`);
    }
  });
  await submit();
  await m.waitForURL(`**${BASE}?collection=artists&saved=published`, { timeout: 120_000 });
  expect(
    storageCalls.filter((c) => c.startsWith("CSP")),
    "the CSP blocked the upload",
  ).toHaveLength(0);
  expect(storageCalls, "the cover did not go straight to Storage over TUS").toEqual(
    expect.arrayContaining(["POST", "PATCH"]),
  );
  test.info().annotations.push(
    {
      type: "upload token lifetime (s)",
      description: tokenLifetimes.length ? tokenLifetimes.join(", ") : "not seen",
    },
    { type: "Upload-Expires", description: uploadExpires ?? "not sent" },
  );
  await expect(robotRow().getByText("Published")).toBeVisible({ timeout: 30_000 });

  let cleaned = false;
  let coverPath: string | null = null;
  try {
    // The approved member sees it, its cover arrives through the gated route,
    // and the details sheet offers the email.
    await expect
      .poll(
        async () => {
          await p.goto("/program/library/artists");
          return p.getByRole("button", { name: `View details for ${TITLE}` }).count();
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);
    const cover = p.locator('img[src*="/api/program-library/media/"]').first();
    await expect(cover).toBeVisible();
    await expect
      .poll(() => cover.evaluate((img) => (img as HTMLImageElement).naturalWidth), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    coverPath = await cover.getAttribute("src");
    await p.getByRole("button", { name: `View details for ${TITLE}` }).first().click();
    const sheet = p.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: TITLE })).toBeVisible();
    await expect(sheet.getByRole("link", { name: `Email ${TITLE}` }).first()).toHaveAttribute(
      "href",
      "mailto:e2e@robot-test.invalid",
    );
    await p.keyboard.press("Escape");
    // And the home search finds it, grouped under Artists.
    await p.goto("/program/library");
    await p.getByRole("searchbox", { name: "Search the library" }).fill("robot contact");
    await expect(p.locator(".pl-result-set h2")).toContainText(["Artists"]);

    /* What a member's cover route serves, by its bytes. The cover route reads
       Storage through a signed URL pinned to the object version (0039), so
       its working at all proves the pin on hosted Storage. */
    const entryId = /\/api\/program-library\/media\/([0-9a-f-]{36})\/cover/.exec(coverPath ?? "")?.[1];
    expect(entryId, "the cover URL does not name the entry").toBeTruthy();
    const coverState = async () => {
      const r = await p.request.get(coverPath!, { maxRedirects: 0 });
      return r.status() === 200 ? sha256(await r.body()) : `status ${r.status()}`;
    };
    const HASH_A = sha256(Buffer.from(PNG_A, "base64"));
    const HASH_B = sha256(Buffer.from(PNG_B, "base64"));
    expect(await coverState(), "the member's cover is not the uploaded file").toBe(HASH_A);

    // PL-015 · a cover is never handed out as a link: only the same-origin
    // media route streams it (the 303 file route is J13's, with a real file).
    const viaRoute = await p.request.get(`/api/program-library/file/${entryId}/cover`, {
      maxRedirects: 0,
    });
    expect(viaRoute.status(), "🔴 the file route handed out a cover link").toBe(404);

    // …and the member's own session can ask only yes/no: it cannot read the
    // path or list the bucket.
    const member = await robotClient("approved");
    const allowed = await member.client.rpc("program_library_file_allowed", {
      p_entry_id: entryId,
      p_role: "cover",
    });
    expect(allowed.error, "program_library_file_allowed() failed for a member").toBeNull();
    expect(allowed.data, "a member was not allowed a published cover").toBe(true);
    const listed = await member.client.storage
      .from("program-library")
      .list(`entries/${entryId}/cover`);
    expect((listed.data ?? []).length, "🔴 a member listed library objects").toBe(0);
    const pathRead = await member.client.rpc("program_library_file_for_user", {
      p_user: member.userId,
      p_entry_id: entryId,
      p_role: "cover",
    });
    expect(pathRead.error !== null && pathRead.data === null, "🔴 a member read a raw path").toBe(
      true,
    );

    // PL-014 (a) · the save is lost on the way, after cover B uploaded: the
    // entry is untouched and members still get cover A.
    await openEditor();
    await coverInput().setInputFiles(pngFile("robot-cover-b.png", PNG_B));
    let stopped = 0;
    const stopSave = async (route: Route) => {
      const req = route.request();
      if (req.method() === "POST" && (req.postData() ?? "").includes("e2e@robot-test.invalid")) {
        stopped += 1;
        await route.abort();
        return;
      }
      await route.continue();
    };
    await m.route(`**${BASE}/**`, stopSave);
    const uploadsBefore = storageCalls.length;
    await submit();
    await expect(m.getByText("Something went wrong. Please try again.").first()).toBeVisible({
      timeout: 120_000,
    });
    await m.unroute(`**${BASE}/**`, stopSave);
    expect(stopped, "the save was not the request stopped").toBeGreaterThan(0);
    expect(storageCalls.length, "cover B never uploaded").toBeGreaterThan(uploadsBefore);
    expect(await coverState(), "🔴 a save that never arrived changed the member's cover").toBe(
      HASH_A,
    );

    // (b) the same click again: cover B is still staged, so it does not
    // upload twice, and the one save that lands swaps it in.
    const uploadsBeforeRetry = storageCalls.length;
    await submit();
    await m.waitForURL(`**${BASE}?collection=artists&saved=changes`, { timeout: 120_000 });
    expect(storageCalls.length, "the retry uploaded the staged cover again").toBe(
      uploadsBeforeRetry,
    );
    await expect.poll(coverState, { timeout: 60_000 }).toBe(HASH_B);

    // (c) Storage refuses cover C's upload: nothing is saved, and members
    // still get cover B.
    await openEditor();
    await coverInput().setInputFiles(pngFile("robot-cover-c.png", PNG_C));
    const origin = new URL(baseURL!).origin;
    const refuseUpload = async (route: Route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 400,
        contentType: "text/plain",
        body: "refused by the test",
        headers: {
          "access-control-allow-origin": origin,
          "access-control-expose-headers": "Location, Upload-Offset",
        },
      });
    };
    await m.route("**/storage/v1/upload/resumable**", refuseUpload);
    const savesBefore = saveRequests;
    await submit();
    await expect(
      m.getByText("The upload did not finish. Please choose the file again.").first(),
    ).toBeVisible({ timeout: 180_000 });
    await m.unroute("**/storage/v1/upload/resumable**", refuseUpload);
    expect(saveRequests, "🔴 a save went ahead after its upload failed").toBe(savesBefore);
    expect(await coverState(), "🔴 a refused upload changed the member's cover").toBe(HASH_B);

    // Clean up: remove the cover and move it back to draft, in one save.
    await openEditor();
    await m.getByRole("button", { name: "Remove Cover photo (optional)" }).click();
    await m.getByRole("button", { name: "Move to draft" }).first().click();
    await m.getByRole("dialog").getByRole("button", { name: "Move to draft" }).click();
    await m.waitForURL(`**${BASE}?collection=artists&saved=draft`, { timeout: 60_000 });
    await expect(robotRow().getByText("Draft")).toBeVisible({ timeout: 30_000 });
    cleaned = true;

    // Gone for members: not in the table, and its cover route answers 404.
    await expect
      .poll(
        async () => {
          await p.goto("/program/library/artists");
          return p.getByRole("button", { name: `View details for ${TITLE}` }).count();
        },
        { timeout: 60_000 },
      )
      .toBe(0);
    if (coverPath) {
      const response = await p.request.get(coverPath, { maxRedirects: 0 });
      expect(response.status(), "an unpublished entry's cover still served").toBe(404);
    }
    const afterDraft = await member.client.rpc("program_library_file_allowed", {
      p_entry_id: entryId,
      p_role: "cover",
    });
    expect(afterDraft.data, "🔴 a draft entry's file is still allowed to a member").toBe(false);
  } finally {
    if (!cleaned) {
      // Best effort: never leave the robot published.
      await openList().catch(() => {});
      const off = m.getByRole("button", { name: `Unpublish · ${TITLE}` });
      if (await off.count().catch(() => 0)) {
        await off.click().catch(() => {});
        await m
          .getByRole("dialog")
          .getByRole("button", { name: "Unpublish" })
          .click()
          .catch(() => {});
      }
    }
    await admin.close();
    await approved.close();
  }
});

test("PL-016 (J12): an account on the admin roster that is NOT approved gets no admin access — no page, no library RPC, no Storage — and comes off the roster again", async ({
  browser,
  baseURL,
}) => {
  /* PL1 review round 2, finding 1 (owner decision D-PL1-d): is_admin() means
     on the roster AND approved. The pending robot is put on the roster, as J8
     does, and must still get nothing. It ALWAYS comes off again: left there,
     it would be one approval away from being a real admin on the test
     project, and AC-003/AC-006 would fail on the next run looking like a
     breach. */
  test.setTimeout(240_000);
  const NO_ENTRY = "00000000-0000-4000-8000-000000000000";
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  const pendingContext = await roleContext(browser, baseURL!, "pending");
  const pp = await pendingContext.newPage();
  const pendingRow = () =>
    m.locator("li, tr, article").filter({ hasText: ROLES.pending.email }).first();

  let added = false;
  let removed = false;
  try {
    await m.goto("/admin/content/admins");
    await m.locator("input[type='email'], input[name*='email']").first().fill(ROLES.pending.email);
    await m.getByRole("button", { name: /add/i }).first().click();
    await expect(m.getByText(ROLES.pending.email)).toBeVisible({ timeout: 30_000 });
    added = true;

    // No admin page answers: the whole admin area asks is_admin(). As AC-006
    // records, the 404 page can arrive under a 200 (a Next.js soft 404), so
    // the substance is the page and what was sent, never the status code.
    const rendersMarker = (body: string, marker: string) =>
      body.includes(`>${marker}<`) ||
      body.includes(`\\"children\\":\\"${marker}\\"`) ||
      body.includes(`"children":"${marker}"`);
    const ADMIN_PAGE_MARKERS = [...ADMIN_MARKERS, "Program Library"];
    for (const path of [
      "/admin/content/program-library",
      "/admin/content/program-library/new",
      "/admin/content",
      "/admin/approvals",
    ]) {
      const response = await pp.goto(path);
      test.info().annotations.push({
        type: "observed-status (unapproved admin)",
        description: `${path} -> ${response?.status()}`,
      });
      await expect(
        pp.getByRole("heading", { name: "This page isn’t here." }),
        `🔴 an unapproved admin reached ${path}`,
      ).toBeVisible({ timeout: 30_000 });
      for (const headers of [undefined, { RSC: "1" }] as const) {
        const { body: raw } = await probe(pendingContext.request, path, headers);
        for (const marker of ADMIN_PAGE_MARKERS) {
          expect(
            rendersMarker(raw, marker),
            `🔴 admin string "${marker}" sent to an unapproved admin on ${path}${headers ? " (RSC)" : ""}`,
          ).toBe(false);
        }
      }
    }

    // Nor does the upload endpoint.
    await expectUploadRouteShut(
      pendingContext.request,
      baseURL!,
      "an unapproved admin",
      "Something went wrong. Please try again.",
    );

    // The database says no too, under the account's own session.
    const { client: ua } = await robotClient("pending");
    expect((await ua.rpc("is_admin")).data, "🔴 is_admin() said yes").toBe(false);
    expect((await ua.rpc("program_library_is_admin")).data, "🔴 the library gate said yes").toBe(
      false,
    );
    expect(
      ((await ua.rpc("admin_list_program_library")).data ?? []).length,
      "🔴 the admin list answered an unapproved admin",
    ).toBe(0);
    const refusals: [string, Record<string, unknown>][] = [
      [
        "admin_begin_program_library_upload",
        { p_entry_id: NO_ENTRY, p_role: "cover", p_file_name: "x.png", p_file_ext: "png", p_byte_size: 10 },
      ],
      ["admin_set_program_library_published", { p_id: NO_ENTRY, p_published: false }],
      [
        "admin_save_program_library_entry",
        {
          p_id: null,
          p_collection: "artists",
          p_fields: { title: "ROBOT TEST should never exist" },
          p_status: "draft",
          p_remove: null,
          p_uploads: null,
        },
      ],
      ["admin_claim_stale_program_library_uploads", {}],
    ];
    for (const [fn, args] of refusals) {
      const result = await ua.rpc(fn, args);
      expect(result.error?.code, `🔴 ${fn} did not refuse an unapproved admin`).toBe("42501");
    }
    const objects = await ua.storage.from("program-library").list("entries");
    expect((objects.data ?? []).length, "🔴 an unapproved admin listed library objects").toBe(0);

    // Off the roster again; the store ends exactly as it started.
    await m.goto("/admin/content/admins");
    await pendingRow().getByRole("button", { name: "Remove" }).click();
    await expect(m.getByText(ROLES.pending.email)).toHaveCount(0, { timeout: 30_000 });
    removed = true;
  } finally {
    if (added && !removed) {
      try {
        await m.goto("/admin/content/admins");
        if (await pendingRow().count()) {
          await pendingRow().getByRole("button", { name: "Remove" }).click();
          await expect(m.getByText(ROLES.pending.email)).toHaveCount(0, { timeout: 30_000 });
        }
      } catch {
        /* swallowed: the assertion that brought us here is the real report */
      }
    }
    await admin.close();
    await pendingContext.close();
  }
});

test("PL-015 (J13): a published exhibition file reaches a member only as a 303 to one 60-second link for the exact checked object, which the member cannot sign again", async ({
  browser,
  baseURL,
}) => {
  /* PL1 review round 2, finding 3 (D-PL1-c). One robot exhibition, reused
     across runs like J11's contact, always left as a DRAFT with no file. The
     PDF is a few bytes; it travels the same path as a 2 GB package. */
  test.setTimeout(480_000);
  const TITLE = "E2E Robot Exhibition";
  const BASE = "/admin/content/program-library";
  const PDF = Buffer.from("%PDF-1.4\n% ROBOT TEST exhibition file (please ignore)\n%%EOF\n");
  const PDF_HASH = sha256(PDF);
  const SLOW = { timeout: 30_000 };
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  const robotRow = () => m.getByRole("row").filter({ hasText: TITLE });
  const openList = async () => {
    await m.goto(`${BASE}?collection=exhibitions`);
    await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  };

  await openList();
  if (await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).count()) {
    await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
    await expect(robotRow().getByText("Draft")).toBeVisible(SLOW);
  }
  if (await robotRow().count()) {
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit exhibition" })).toBeVisible(SLOW);
  } else {
    await m.getByRole("link", { name: "Add exhibition" }).filter({ visible: true }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Add exhibition" })).toBeVisible(SLOW);
    await m.locator("#pl-f-title").filter({ visible: true }).fill(TITLE);
  }
  await m.locator("#pl-f-category").filter({ visible: true }).selectOption({ index: 1 });
  await m.locator("#pl-f-creator").filter({ visible: true }).fill("ROBOT TEST curator");
  await m.getByLabel("Upload file", { exact: true }).check();
  await m
    .getByLabel("Exhibition file", { exact: true })
    .setInputFiles({ name: "robot-exhibition.pdf", mimeType: "application/pdf", buffer: PDF });
  await m.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();
  await m.waitForURL(`**${BASE}?collection=exhibitions&saved=published`, { timeout: 120_000 });

  let cleaned = false;
  try {
    // The member finds it and its download link names the gated route only.
    let fileHref: string | null = null;
    await expect
      .poll(
        async () => {
          await p.goto("/program/library/exhibitions");
          return p.getByRole("button", { name: `View details for ${TITLE}` }).count();
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);
    await p.getByRole("button", { name: `View details for ${TITLE}` }).first().click();
    const link = p
      .getByRole("dialog")
      .locator('a[href*="/api/program-library/file/"][href$="/exhibition"]')
      .first();
    await expect(link).toBeAttached(SLOW);
    fileHref = await link.getAttribute("href");
    const entryId = /\/file\/([0-9a-f-]{36})\/exhibition$/.exec(fileHref ?? "")?.[1];
    expect(entryId, "the download link does not name the entry").toBeTruthy();

    // The route: a 303, never cached, never referred, to a 60-second link.
    const viaRoute = await p.request.get(fileHref!, { maxRedirects: 0 });
    expect(viaRoute.status(), "the member's file route").toBe(303);
    expect(viaRoute.headers()["referrer-policy"]).toBe("no-referrer");
    expect(viaRoute.headers()["cache-control"] ?? "").toContain("no-store");
    const location = new URL(viaRoute.headers()["location"] ?? "about:blank");
    expect(
      jwtLifetime(location.searchParams.get("token") ?? ""),
      "the signed link does not live 60 seconds",
    ).toBe(60);
    const objectPath =
      decodeURIComponent(location.pathname).split("/object/sign/program-library/")[1] ?? "";
    expect(objectPath, "the link does not name this entry's exhibition object").toMatch(
      new RegExp(`^entries/${entryId}/exhibition/[0-9a-f-]{36}\\.pdf$`),
    );
    // Fetched with no cookie and no Preview header: the link alone is the key,
    // and it serves exactly the bytes the server checked.
    const plain = await playwrightRequest.newContext();
    try {
      const fetched = await plain.get(location.toString());
      expect(fetched.status(), "the version-pinned link did not serve").toBe(200);
      expect(sha256(await fetched.body()), "the link served other bytes").toBe(PDF_HASH);
    } finally {
      await plain.dispose();
    }

    // The member's own session, knowing the exact path, still cannot sign it.
    const member = await robotClient("approved");
    const allowed = await member.client.rpc("program_library_file_allowed", {
      p_entry_id: entryId,
      p_role: "exhibition",
    });
    expect(allowed.data, "a member was not allowed a published exhibition file").toBe(true);
    const selfSigned = await member.client.storage
      .from("program-library")
      .createSignedUrl(objectPath, 3600);
    expect(selfSigned.data, "🔴 a member signed a library object directly").toBeNull();
    const downloaded = await member.client.storage.from("program-library").download(objectPath);
    expect(downloaded.data, "🔴 a member downloaded a library object directly").toBeNull();

    // Unpublished WITH its file still attached (review round 2, finding 3's
    // scenario): the draft alone shuts the route and the member's yes/no.
    await openList();
    await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
    await expect(robotRow().getByText("Draft")).toBeVisible(SLOW);
    const after = await p.request.get(fileHref!, { maxRedirects: 0 });
    expect(after.status(), "🔴 a draft exhibition's retained file still links").toBe(404);
    const afterDraft = await member.client.rpc("program_library_file_allowed", {
      p_entry_id: entryId,
      p_role: "exhibition",
    });
    expect(afterDraft.data, "🔴 a draft's retained file is still allowed to a member").toBe(false);

    // Clean up: remove the file from the draft.
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit exhibition" })).toBeVisible(SLOW);
    await m.getByRole("button", { name: "Remove Exhibition file" }).click();
    await m.locator(".pl-editor-actions").getByRole("button", { name: "Save draft" }).click();
    await m.waitForURL(`**${BASE}?collection=exhibitions&saved=draft`, { timeout: 60_000 });
    await expect(robotRow().getByText("Draft")).toBeVisible(SLOW);
    cleaned = true;
  } finally {
    if (!cleaned) {
      await openList().catch(() => {});
      const off = m.getByRole("button", { name: `Unpublish · ${TITLE}` });
      if (await off.count().catch(() => 0)) {
        await off.click().catch(() => {});
        await m
          .getByRole("dialog")
          .getByRole("button", { name: "Unpublish" })
          .click()
          .catch(() => {});
      }
    }
    await admin.close();
    await approved.close();
  }
});

test("PL-017/PL-018 (J14): an overwrite-capable upload token minted while a reservation was open cannot change or remove the file once it is registered — over PUT or TUS — and members keep its bytes; once the file is removed, bytes that survive can be deleted but not read or signed", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(480_000);
  /* PL1 review round 4, finding 1, on hosted Storage. While the editor's
     cover upload is in flight, the admin robot's own session mints a SECOND
     upload token for the same reserved path, this one overwrite-capable
     (createSignedUploadUrl with upsert). Storage honours such a token as its
     own privileged role, past every policy, so only 0041's guard on
     storage.objects can refuse it once the file is registered. J11's robot
     entry is reused and left a draft with no file.
     Round 5 (PL-018): after the cover is removed, bytes put back at its
     released path (standing in for a delete that failed) cannot be read,
     downloaded, listed or signed by the admin session, and remove() still
     deletes them (0043: released objects are visible only to a delete). */
  const TITLE = "E2E Robot Contact";
  const BASE = "/admin/content/program-library";
  const BUCKET = "program-library";
  const SLOW = { timeout: 30_000 };
  const COVER_RE = /^entries\/([0-9a-f-]{36})\/cover\/[0-9a-f-]{36}\.png$/;
  const HASH_A = sha256(Buffer.from(PNG_A, "base64"));
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  /* Signed in before the upload, so the held request waits only for the mint. */
  const robot = await robotClient("admin");
  const store = robot.client.storage.from(BUCKET);
  /* Filled inside a route callback; tokens are kept in memory only. */
  const seen: {
    objectName?: string;
    appToken?: string;
    upsertToken?: string;
    mintError?: string;
    host?: string;
  } = {};

  const openList = async () => {
    await m.goto(`${BASE}?collection=artists`);
    await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  };
  const robotRow = () => m.getByRole("row").filter({ hasText: TITLE });
  const openEditor = async () => {
    await openList();
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit artist" })).toBeVisible(SLOW);
  };
  const coverInput = () => m.getByLabel("Cover photo (optional)", { exact: true });
  const submit = () => m.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();

  // Into the editor from the content hub (a full document load, so the
  // upload CSP applies), recovering from a crashed earlier run as J11 does.
  await m.goto("/admin/content");
  await m.getByRole("link", { name: /Program Library/ }).click();
  await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  await m.getByRole("button", { name: "Artists", exact: true }).filter({ visible: true }).click();
  await expect(m.getByRole("link", { name: "Add artist" }).filter({ visible: true })).toBeVisible(
    SLOW,
  );
  if (await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).count()) {
    await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
    await expect(robotRow().getByText("Draft")).toBeVisible({ timeout: 30_000 });
  }
  if (await robotRow().count()) {
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit artist" })).toBeVisible(SLOW);
  } else {
    await m.getByRole("link", { name: "Add artist" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Add artist" })).toBeVisible(SLOW);
    await m.locator("#pl-f-title").filter({ visible: true }).fill(TITLE);
  }
  await m.locator("#pl-f-category").filter({ visible: true }).selectOption({ index: 1 });
  await m.locator("#pl-f-email").filter({ visible: true }).fill("e2e@robot-test.invalid");
  await coverInput().setInputFiles(pngFile("robot-cover.png", PNG_A));

  // Hold the editor's FIRST resumable create. The reservation is open and
  // unsealed until that upload finishes, which is the window of finding 1:
  // mint the overwrite-capable token in it, then let the upload go on.
  const hold = async (route: Route) => {
    const req = route.request();
    if (req.method() === "POST" && seen.objectName === undefined) {
      const meta = tusMeta(req.headers()["upload-metadata"]);
      seen.objectName = meta.objectName ?? "";
      seen.appToken = req.headers()["x-signature"];
      seen.host = new URL(req.url()).host;
      if (meta.bucketName === BUCKET && COVER_RE.test(seen.objectName)) {
        const minted = await store.createSignedUploadUrl(seen.objectName, { upsert: true });
        seen.upsertToken = minted.data?.token;
        seen.mintError = minted.error ? minted.error.name : undefined;
      }
    }
    await route.continue();
  };
  await m.route("**/storage/v1/upload/resumable**", hold);
  await submit();
  await m.waitForURL(`**${BASE}?collection=artists&saved=published`, { timeout: 120_000 });
  await m.unroute("**/storage/v1/upload/resumable**", hold);
  await expect(robotRow().getByText("Published")).toBeVisible(SLOW);

  let cleaned = false;
  const path = seen.objectName ?? "";
  const entryId = COVER_RE.exec(path)?.[1];
  const coverPath = `/api/program-library/media/${entryId}/cover`;
  const coverState = async () => {
    const r = await p.request.get(coverPath, { maxRedirects: 0 });
    return r.status() === 200 ? sha256(await r.body()) : `status ${r.status()}`;
  };
  try {
    // Preconditions: without them a refusal below would prove nothing.
    expect(entryId, "the editor's first resumable upload was not this cover").toBeTruthy();
    expect(seen.host, "the robot client and the Preview use different Supabase projects").toBe(
      new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host,
    );
    expect(
      seen.mintError,
      "precondition: the admin session could not mint an overwrite-capable token for an open reservation (finding 1 is not reproducible here: record it, do not call it fixed)",
    ).toBeUndefined();
    const claims = jwtClaims(seen.upsertToken ?? "");
    if (claims && "upsert" in claims) {
      expect(claims.upsert, "the minted token is not overwrite-capable").toBe(true);
    } else {
      test.info().annotations.push({ type: "upsert claim", description: "not in the token payload" });
    }
    expect(
      jwtClaims(seen.appToken ?? "")?.upsert ?? false,
      "🔴 the app minted an overwrite-capable upload token",
    ).toBe(false);
    for (const t of [seen.appToken, seen.upsertToken]) {
      expect(
        Number(jwtClaims(t ?? "")?.exp) * 1000,
        "a token expires before the attack: it would fail for the wrong reason",
      ).toBeGreaterThan(Date.now() + 120_000);
    }

    // Registered and published: members get A, and the admin session can
    // still read the stamped object it registered (finding 2's non-regression).
    await expect.poll(coverState, { timeout: 60_000 }).toBe(HASH_A);
    const before = await store.info(path);
    expect(before.error, "the admin session cannot read the registered, stamped cover").toBeNull();
    expect(before.data?.id, "Storage did not report the cover's id").toBeTruthy();

    const B = Buffer.from(PNG_B, "base64");
    const C = Buffer.from(PNG_C, "base64");
    const status = (e: unknown) => {
      const x = e as { status?: number; statusCode?: string } | null;
      return x?.statusCode ?? x?.status ?? "none";
    };

    // Canaries, with the app's own token (no overwrite) on both channels:
    // Storage must answer "already exists", not "bad token", which proves the
    // path, the token and the metadata are live for the attack below.
    const canaryPut = await store.uploadToSignedUrl(path, seen.appToken!, B, {
      contentType: "image/png",
    });
    expect(canaryPut.error, "🔴 the app's own token overwrote a registered cover").not.toBeNull();
    expect(
      TOKEN_REFUSAL.test(canaryPut.error?.message ?? ""),
      "the PUT canary died on its token: the attack would prove nothing",
    ).toBe(false);
    const canaryTus = await tusAttempt(path, seen.appToken!, C, false);
    expect(
      canaryTus.create === 201 && canaryTus.patch !== null && canaryTus.patch < 300,
      "🔴 the app's own token overwrote a registered cover over TUS",
    ).toBe(false);
    expect(
      TOKEN_REFUSAL.test(canaryTus.body),
      "the TUS canary died on its token or metadata: the attack would prove nothing",
    ).toBe(false);

    // The attack: the overwrite-capable token minted while the reservation
    // was open, over both channels.
    const put = await store.uploadToSignedUrl(path, seen.upsertToken!, B, {
      contentType: "image/png",
    });
    expect
      .soft(put.error, "🔴 finding 1: the token from the open reservation overwrote the registered cover (PUT)")
      .not.toBeNull();
    if (put.error) {
      expect
        .soft(TOKEN_REFUSAL.test(put.error.message), "the PUT refusal was the token, not the guard")
        .toBe(false);
    }
    const tus = await tusAttempt(path, seen.upsertToken!, C, true);
    expect
      .soft(
        tus.create === 201 && tus.patch !== null && tus.patch < 300,
        "🔴 finding 1: the token from the open reservation overwrote the registered cover (TUS)",
      )
      .toBe(false);
    expect
      .soft(TOKEN_REFUSAL.test(tus.body), "the TUS refusal was the token, not the guard")
      .toBe(false);
    test.info().annotations.push({
      type: "overwrite refusals (status only)",
      description: `canary put ${status(canaryPut.error)}, canary tus ${canaryTus.create}/${canaryTus.patch}, put ${status(put.error)}, tus ${tus.create}/${tus.patch}`,
    });

    // Nothing changed: the same object, and members still get A's bytes.
    const after = await store.info(path);
    expect(after.data?.id, "🔴 the registered object was replaced").toBe(before.data?.id);
    expect(after.data?.version, "🔴 the registered object's version changed").toBe(
      before.data?.version,
    );
    expect(await coverState(), "🔴 members lost the cover's bytes").toBe(HASH_A);

    // Clean up through the editor. The save removes the file row first and
    // the server then deletes the object: the guard must not block that.
    await openEditor();
    await m.getByRole("button", { name: "Remove Cover photo (optional)" }).click();
    await m.getByRole("button", { name: "Move to draft" }).first().click();
    await m.getByRole("dialog").getByRole("button", { name: "Move to draft" }).click();
    await m.waitForURL(`**${BASE}?collection=artists&saved=draft`, { timeout: 60_000 });
    await expect(robotRow().getByText("Draft")).toBeVisible(SLOW);
    cleaned = true;

    // The save released the file row and the server then deleted the
    // object. A released object is visible only to a delete (0043), so a
    // list cannot show it: remove() is the proof. The entry no longer names
    // a cover, and deleting the path finds nothing left (had the guard
    // blocked the app's delete, this would delete it now and fail).
    const entry = await robot.client.rpc("admin_get_program_library_entry", { p_id: entryId });
    expect(entry.error, "the admin robot could not read the entry").toBeNull();
    expect(entry.data ?? [], "the admin robot could not read the entry").toHaveLength(1);
    const roles = ((entry.data as { files?: { role?: string }[] }[] | null)?.[0]?.files ?? []).map(
      (f) => f.role,
    );
    expect(roles, "the save did not release the cover").not.toContain("cover");
    const leftover = await store.remove([path]);
    expect(leftover.error, "remove() of the released cover failed").toBeNull();
    expect(
      leftover.data ?? [],
      "🔴 the guard blocked the app's own delete of a released cover",
    ).toHaveLength(0);
    expect((await p.request.get(coverPath, { maxRedirects: 0 })).status()).toBe(404);

    // PL-018 (round 5): bytes that outlive their file row. Put bytes back
    // at the released path with the app's own token (Storage writes it as
    // its own role; no row names the path any more), as if the delete had
    // failed, then try every read the admin session has.
    expect(
      Number(jwtClaims(seen.appToken ?? "")?.exp) * 1000,
      "the app's upload token expired before the released-bytes check",
    ).toBeGreaterThan(Date.now() + 30_000);
    const back = await store.uploadToSignedUrl(path, seen.appToken!, B, { contentType: "image/png" });
    /* "Already exists" here means the app's delete left the cover's bytes
       and the admin's remove() above could not see them: cleanup is broken. */
    expect(
      back.error && /exist|duplicate/i.test(back.error.message) ? back.error.message : null,
      "🔴 the app's delete left the released cover's bytes, and remove() cannot see them",
    ).toBeNull();
    expect(back.error, "could not put bytes back at the released path: the check would prove nothing").toBeNull();
    /* Read everything first, then delete, then judge: a red read must not
       leave the bytes behind. */
    const signed = await store.createSignedUrl(path, 60);
    const fetched = await store.download(path);
    const described = await store.info(path);
    const listed = await store.list(`entries/${entryId}/cover`);
    const removed = await store.remove([path]);
    test.info().annotations.push({
      type: "released bytes (status only)",
      description: `sign ${status(signed.error)}, download ${status(fetched.error)}, info ${status(described.error)}, list ${listed.error ? "error" : (listed.data ?? []).length}, remove ${removed.error ? "error" : (removed.data ?? []).length}`,
    });
    expect(signed.data?.signedUrl ?? null, "🔴 PL-018: the admin session signed a removed file's surviving bytes").toBeNull();
    expect(fetched.data ?? null, "🔴 PL-018: the admin session downloaded a removed file's surviving bytes").toBeNull();
    expect(described.data ?? null, "🔴 PL-018: the admin session read a removed file's details").toBeNull();
    expect(listed.error, "listing the cover folder failed").toBeNull();
    expect(
      (listed.data ?? []).some((o) => path.endsWith(`/${o.name}`)),
      "🔴 PL-018: the admin session listed a removed file's surviving bytes",
    ).toBe(false);
    expect(removed.error, "remove() of the surviving bytes failed").toBeNull();
    expect(
      removed.data ?? [],
      "🔴 PL-018: remove() could not see the surviving bytes, so cleanup cannot delete them",
    ).toHaveLength(1);
    const gone = await store.remove([path]);
    expect(gone.data ?? [], "the surviving bytes were not deleted").toHaveLength(0);
  } finally {
    if (!cleaned) {
      // Best effort: never leave the robot published.
      await openList().catch(() => {});
      const off = m.getByRole("button", { name: `Unpublish · ${TITLE}` });
      if (await off.count().catch(() => 0)) {
        await off.click().catch(() => {});
        await m
          .getByRole("dialog")
          .getByRole("button", { name: "Unpublish" })
          .click()
          .catch(() => {});
      }
    }
    await admin.close();
    await approved.close();
  }
});

/* Every progress line the editor shows, in order, kept on the page. */
async function recordProgress(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const said: string[] = [];
    (window as unknown as { __plSaid: string[] }).__plSaid = said;
    const note = () => {
      const lines = document.querySelectorAll(".pl-editor-feedback [role='status'], .pl-file small");
      for (const el of lines) {
        const line = el.textContent?.trim() ?? "";
        if (/…|%/.test(line) && !said.includes(line)) said.push(line);
      }
    };
    new MutationObserver(note).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __plSaid: string[] }).__plSaid.splice(0));
}

test("PL-019/PL-020 (J15): real cover photos of every shape save and reach members whole; a lost answer, a failed check and a false image each say so, keep the form and the live entry, and the retry works", async ({
  browser,
  baseURL,
}) => {
  /* PL1-FIX-01. Its own robot exhibition, always left a DRAFT with no file. On
     the run that creates it, the first failed check falls between a brand-new
     entry's draft and its files, where a careless retry would add a second. One
     minute of this is a real stall being waited out, and the limits are
     wide because the big photo travels up once and down twice. */
  test.setTimeout(1_200_000);
  const TITLE = "E2E Robot Cover Photos";
  const BASE = "/admin/content/program-library";
  const SLOW = { timeout: 60_000 };
  const SAVED = { timeout: 300_000 };
  const COVER = "Cover photo (optional)";
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  const said = await recordProgress(m);
  /* Swallow the answer to the next upload's LAST chunk: Storage has the bytes
     and the browser never hears. Registered in open(), before the uploader's
     own handler, so it can keep the event from it. */
  await m.addInitScript(() => {
    const w = window as unknown as { __loseLastAnswer?: boolean };
    const { open, setRequestHeader } = XMLHttpRequest.prototype;
    const late = new WeakSet<XMLHttpRequest>();
    XMLHttpRequest.prototype.setRequestHeader = function (k: string, v: string) {
      if (k === "Upload-Offset" && Number(v) > 0) late.add(this);
      return setRequestHeader.call(this, k, v);
    };
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
      if (args[0] === "PATCH") {
        this.addEventListener("load", (e) => {
          if (!w.__loseLastAnswer || !late.has(this)) return;
          w.__loseLastAnswer = false;
          e.stopImmediatePropagation();
        });
      }
      return (open as (...a: unknown[]) => void).apply(this, args);
    } as typeof XMLHttpRequest.prototype.open;
  });
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();

  const robotRow = () => m.getByRole("row").filter({ hasText: TITLE });
  const openList = async () => {
    await m.goto(`${BASE}?collection=exhibitions`);
    await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
  };
  const openEditor = async () => {
    await openList();
    await m.getByRole("link", { name: `Edit ${TITLE}` }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Edit exhibition" })).toBeVisible(SLOW);
  };
  const choose = (label: string, file: Upload) =>
    m
      .getByLabel(label, { exact: true })
      .setInputFiles({ name: file.name, mimeType: file.mimeType, buffer: file.buffer });
  const submit = () => m.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();
  const curator = () => m.locator("#pl-f-creator");
  const savedAs = (kind: string) =>
    m.waitForURL(`**${BASE}?collection=exhibitions&saved=${kind}`, SAVED);
  /* One save whose first file check gets no answer: the connection drops, or
     (worse) stays open and silent for ever, which the editor must give up on
     without anything after it waiting behind it (PL1-FIX-01 review round 1,
     finding 2). Call what it returns once the retry has saved, and not before:
     taking the handler away lets a request it still holds go through, and the
     answer would free whatever was waiting. */
  const saveWithCheckLost = async (how: "dropped" | "silent", save: () => Promise<void>) => {
    let lost: Request | undefined;
    const loseCheck = async (route: Route) => {
      const req = route.request();
      if (!lost && req.method() === "POST" && (req.postData() ?? "").includes('"objectName"')) {
        lost = req;
        if (how === "dropped") await route.abort();
        return;
      }
      await route.continue();
    };
    const SITE = (url: URL) => url.origin === new URL(baseURL!).origin;
    await m.route(SITE, loseCheck);
    await save();
    await expect(
      m
        .getByText("We could not check that file. Your details are still here. Please try again.")
        .first(),
    ).toBeVisible(SAVED);
    expect(lost, "the check was not the request lost").toBeDefined();
    return async () => {
      expect(lost?.failure(), "the lost check was left open, or answered").not.toBeNull();
      await m.unroute(SITE, loseCheck);
    };
  };
  const unpublish = async () => {
    await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
    await expect(robotRow().getByText("Draft")).toBeVisible(SLOW);
  };

  await openList();
  if (await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).count()) await unpublish();
  const isNew = (await robotRow().count()) === 0;
  if (isNew) {
    await m.getByRole("link", { name: "Add exhibition" }).filter({ visible: true }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Add exhibition" })).toBeVisible(SLOW);
    await m.locator("#pl-f-title").filter({ visible: true }).fill(TITLE);
  } else {
    await openEditor();
  }
  const portrait = await browserImage(m, "portrait.jpeg", "image/jpeg", 1200, 1800);
  const landscape = await browserImage(m, "landscape.webp", "image/webp", 1800, 1200);
  const square = await browserImage(m, "square.jpg", "image/jpeg", 1000, 1000);
  const wide = noisePng("wide-near-the-limit.png", 3240, 810);
  for (const shot of [portrait, landscape, square, wide]) {
    expect(shot.buffer.length, `${shot.name} is too small to prove anything`).toBeGreaterThan(10_000);
  }
  expect(wide.buffer.length).toBeGreaterThan(7_800_000);
  expect(wide.buffer.length).toBeLessThanOrEqual(8_000_000);

  const pdf = padded("robot.pdf", "application/pdf", PDF_START, 400_000);
  const plain = await playwrightRequest.newContext();
  let cleaned = false;
  try {
    // A draft with a portrait photo and a real-sized PDF. On the first try the
    // check is never answered; the same button again saves both, into one
    // entry, with that first check still unanswered. Every step is named while
    // it runs, and nothing reads 100% before the server has said yes.
    await m.locator("#pl-f-category").filter({ visible: true }).selectOption({ index: 1 });
    await curator().fill("ROBOT TEST curator");
    await m.getByLabel("Upload file", { exact: true }).check();
    await choose(COVER, portrait);
    await choose("Exhibition file", pdf);
    const saveDraft = () =>
      m.locator(".pl-editor-actions").getByRole("button", { name: "Save draft" }).click();
    const neverAnswered = await saveWithCheckLost("silent", saveDraft);
    await expect(curator()).toHaveValue("ROBOT TEST curator");
    await said();
    await saveDraft();
    await savedAs("draft");
    await neverAnswered();
    const steps = await said();
    expect(steps).toEqual(
      expect.arrayContaining([
        "Preparing upload…",
        "Uploading…",
        "Verifying image…",
        "Verifying file…",
        "Saving…",
      ]),
    );
    expect(steps.some((s) => /^Uploading… \d+%$/.test(s)), "no percentage was shown").toBe(true);
    expect(steps.filter((s) => s.includes("100%")), "100% before the server said yes").toEqual([]);
    await expect(robotRow(), "the retry added a second entry").toHaveCount(1);

    const href = await m.getByRole("link", { name: `Edit ${TITLE}` }).getAttribute("href");
    const entryId = /([0-9a-f-]{36})/.exec(href ?? "")?.[1];
    expect(entryId, "the row does not name its entry").toBeTruthy();
    const coverPath = `/api/program-library/media/${entryId}/cover`;
    const coverHash = async () => {
      const r = await p.request.get(coverPath, { maxRedirects: 0, timeout: 180_000 });
      return r.status() === 200 ? sha256(await r.body()) : `status ${r.status()}`;
    };
    expect(await coverHash(), "🔴 a member got a draft's cover").toBe("status 404");

    /* What a member sees: the file byte for byte, at its own proportions, in
       a frame that crops the view and never stretches the picture. */
    const membersSee = async (shot: Shot) => {
      await expect.poll(coverHash, { timeout: 240_000 }).toBe(sha256(shot.buffer));
      await p.goto("/program/library/exhibitions");
      const img = p.locator(`img[src*="${coverPath}"]`).first();
      await img.scrollIntoViewIfNeeded(SLOW);
      await expect
        .poll(() => img.evaluate((el) => [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight]), {
          timeout: 180_000,
        })
        .toEqual([shot.width, shot.height]);
      expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe("cover");
    };

    // Published as it stands: a member gets the portrait and the PDF whole.
    await openEditor();
    await submit();
    await savedAs("published");
    await membersSee(portrait);
    const link = await p.request.get(`/api/program-library/file/${entryId}/exhibition`, {
      maxRedirects: 0,
      timeout: 60_000,
    });
    expect(link.status(), "the member's file route").toBe(303);
    const got = await plain.get(link.headers()["location"] ?? "about:blank", { timeout: 120_000 });
    expect(sha256(await got.body()), "other PDF bytes were served").toBe(sha256(pdf.buffer));

    // Replaced while live by a wide photo just under 8 MB, and the answer to
    // its last chunk lost: the wait is said, Storage is asked, and nothing is
    // re-sent.
    await openEditor();
    await choose(COVER, wide);
    await m.evaluate(() => {
      (window as unknown as { __loseLastAnswer?: boolean }).__loseLastAnswer = true;
    });
    const calls: string[] = [];
    m.on("request", (r) => {
      if (r.url().includes("/storage/v1/upload/resumable")) calls.push(r.method());
    });
    await submit();
    await savedAs("changes");
    expect(await said()).toContain("Connection interrupted. Trying again…");
    expect(calls.filter((c) => c === "PATCH"), "a chunk was sent twice").toHaveLength(2);
    expect(calls, "Storage was not asked for its offset").toContain("HEAD");
    await membersSee(wide);

    // A text file named .png: refused by its bytes. What was typed stays, the
    // buttons come back, and members keep the photo they had.
    await openEditor();
    await curator().fill("ROBOT TEST second curator");
    await choose(COVER, {
      name: "not-an-image.png",
      mimeType: "image/png",
      buffer: Buffer.from("ROBOT TEST: this is not an image.\n".repeat(200)),
    });
    await submit();
    await expect(m.getByText("Use a JPG, PNG or WebP under 8 MB.").first()).toBeVisible(SAVED);
    await expect(m.locator(".pl-editor-actions .pl-submit")).toBeEnabled();
    await expect(curator()).toHaveValue("ROBOT TEST second curator");
    expect(await coverHash(), "🔴 a refused image changed the live cover").toBe(sha256(wide.buffer));

    // The connection drops during the check: said plainly, and the same click
    // again finishes with the same file.
    await choose(COVER, landscape);
    const neverHeard = await saveWithCheckLost("dropped", submit);
    await expect(curator()).toHaveValue("ROBOT TEST second curator");
    expect(await coverHash(), "🔴 a failed check changed the live cover").toBe(sha256(wide.buffer));
    await submit();
    await savedAs("changes");
    await neverHeard();
    await membersSee(landscape);

    // Square, for the last shape, on a phone: the photo's own row is in the
    // panel left behind, so the line by the buttons has to say what is going on.
    await openEditor();
    await m.setViewportSize({ width: 320, height: 568 });
    await choose(COVER, square);
    await m.getByRole("button", { name: "Next", exact: true }).click();
    await submit();
    const line = m.locator(".pl-editor-feedback [role='status']");
    await expect(line).toHaveText(/^(Preparing upload|Uploading|Verifying image|Saving)…$/, SLOW);
    await expect(line).toBeInViewport();
    await savedAs("changes");
    await m.setViewportSize({ width: 1440, height: 900 });
    await membersSee(square);
    await openList();
    await expect(robotRow(), "a retry added a second entry").toHaveCount(1);

    // Clean up: both files off, back to a draft, in one save.
    await openEditor();
    await m.getByRole("button", { name: `Remove ${COVER}` }).click();
    await m.getByRole("button", { name: "Remove Exhibition file" }).click();
    await m.getByRole("button", { name: "Move to draft" }).first().click();
    await m.getByRole("dialog").getByRole("button", { name: "Move to draft" }).click();
    await savedAs("draft");
    cleaned = true;
  } finally {
    if (!cleaned) {
      // Best effort: never leave the robot published.
      await openList().catch(() => {});
      if (await m.getByRole("button", { name: `Unpublish · ${TITLE}` }).count().catch(() => 0)) {
        await unpublish().catch(() => {});
      }
    }
    await admin.close();
    await approved.close();
    await plain.dispose();
  }
});

test("PL-019 (J16): a film, its guide and an exhibition ZIP of real size upload, reach a member byte for byte, and come off again", async ({
  browser,
  baseURL,
}) => {
  /* PL1-FIX-01: the freeze was in the check every file goes through, so the
     other kinds are proved at real sizes too. Robot entries, left as drafts
     with no file. */
  test.setTimeout(900_000);
  const BASE = "/admin/content/program-library";
  const SLOW = { timeout: 60_000 };
  const admin = await roleContext(browser, baseURL!, "admin");
  const m = await admin.newPage();
  m.on("dialog", (dialog) => void dialog.accept());
  const approved = await roleContext(browser, baseURL!, "approved");
  const p = await approved.newPage();
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const cases = [
    {
      collection: "films",
      title: "E2E Robot Film",
      singular: "film",
      source: "Upload film",
      files: [
        {
          role: "film",
          label: "Film file",
          file: padded("robot-film.mp4", "video/mp4", MP4_START, 7_000_000),
        },
        {
          role: "promo",
          label: "Promo guide (optional)",
          file: padded("robot-guide.docx", DOCX, ZIP_START, 60_000),
        },
      ],
    },
    {
      collection: "exhibitions",
      title: "E2E Robot Exhibition",
      singular: "exhibition",
      source: "Upload file",
      files: [
        {
          role: "exhibition",
          label: "Exhibition file",
          file: padded("robot-panels.zip", "application/zip", ZIP_START, 1_500_000),
        },
      ],
    },
  ];
  const plain = await playwrightRequest.newContext();
  try {
    for (const c of cases) {
      const row = () => m.getByRole("row").filter({ hasText: c.title });
      const openList = async () => {
        await m.goto(`${BASE}?collection=${c.collection}`);
        await expect(m.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible(SLOW);
      };
      const unpublish = async () => {
        await openList();
        const off = m.getByRole("button", { name: `Unpublish · ${c.title}` });
        if ((await off.count()) === 0) return;
        await off.click();
        await m.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
        await expect(row().getByText("Draft")).toBeVisible(SLOW);
      };
      const openEditor = async () => {
        await m.getByRole("link", { name: `Edit ${c.title}` }).click();
        await expect(m.getByRole("heading", { level: 1, name: `Edit ${c.singular}` })).toBeVisible(
          SLOW,
        );
      };
      await unpublish();
      if (await row().count()) {
        await openEditor();
      } else {
        await m.getByRole("link", { name: `Add ${c.singular}` }).filter({ visible: true }).click();
        await expect(m.getByRole("heading", { level: 1, name: `Add ${c.singular}` })).toBeVisible(
          SLOW,
        );
        await m.locator("#pl-f-title").filter({ visible: true }).fill(c.title);
      }
      try {
        await m.locator("#pl-f-category").filter({ visible: true }).selectOption({ index: 1 });
        await m.locator("#pl-f-creator").fill("ROBOT TEST");
        await m.getByLabel(c.source, { exact: true }).check();
        for (const f of c.files) {
          await m.getByLabel(f.label, { exact: true }).setInputFiles({ ...f.file });
        }
        await m.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();
        await m.waitForURL(`**${BASE}?collection=${c.collection}&saved=published`, {
          timeout: 240_000,
        });
        const href = await m.getByRole("link", { name: `Edit ${c.title}` }).getAttribute("href");
        const entryId = /([0-9a-f-]{36})/.exec(href ?? "")?.[1];
        for (const f of c.files) {
          const link = await p.request.get(`/api/program-library/file/${entryId}/${f.role}`, {
            maxRedirects: 0,
          });
          expect(link.status(), `${f.file.name}: the member's file route`).toBe(303);
          const got = await plain.get(link.headers()["location"] ?? "about:blank", {
            timeout: 120_000,
          });
          expect(sha256(await got.body()), `${f.file.name}: other bytes were served`).toBe(
            sha256(f.file.buffer),
          );
        }
        await openEditor();
        for (const f of c.files) await m.getByRole("button", { name: `Remove ${f.label}` }).click();
        await m.getByRole("button", { name: "Move to draft" }).first().click();
        await m.getByRole("dialog").getByRole("button", { name: "Move to draft" }).click();
        await m.waitForURL(`**${BASE}?collection=${c.collection}&saved=draft`, { timeout: 60_000 });
      } catch (err) {
        await unpublish().catch(() => {});
        throw err;
      }
    }
  } finally {
    await plain.dispose();
    await admin.close();
    await approved.close();
  }
});

test("AC-010 (J9, runs LAST): login and logout work, and the door locks again", async ({
  browser,
  baseURL,
}) => {
  /* Deliberately the final test of the entire run: the site's sign-out
     revokes EVERY session the account holds (global scope), so it must
     execute only when nothing else still needs the approved robot's stored
     session. Ordering: this file is serial and this test sits last — do not
     move it. */
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(ROLES.approved.email);
  await page.getByLabel("Password").fill(rolePassword("approved"));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard", { timeout: 55_000 });

  // Sign out from the public chrome (desktop bar or the 320px sheet menu).
  await page.goto("/");
  await expect
    .poll(
      async () =>
        page.$$eval("header", (els) => els.map((el) => el.textContent ?? "").join(" ")),
      { timeout: 30_000 },
    )
    .toContain("Sign out");
  const menuButton = page.getByRole("button", { name: "Open menu" });
  if (await menuButton.isVisible().catch(() => false)) {
    await menuButton.click();
    await page.getByRole("button", { name: "Sign out" }).last().click();
  } else {
    await page.locator("header form button", { hasText: "Sign out" }).first().click();
  }
  // Sign-out is a server action — wait for the header to flip back to
  // "Sign in" (the observable completion) before probing the door.
  await expect
    .poll(
      async () =>
        page.$$eval("header", (els) => els.map((el) => el.textContent ?? "").join(" ")),
      { timeout: 30_000 },
    )
    .toContain("Sign in");
  // The same gated door is shut again.
  await expect
    .poll(
      async () => {
        await page.goto("/dashboard");
        await page.waitForLoadState();
        return page.url();
      },
      { timeout: 45_000 },
    )
    .toMatch(/\/login/);
  await context.close();
});
