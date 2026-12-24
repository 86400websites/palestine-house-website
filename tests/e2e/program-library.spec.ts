import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import {
  PENDING_HEADING,
  attachConsoleCapture,
  expectClean,
  hasHorizontalScroll,
  probe,
} from "./helpers/app";
import { ROLES, rolePassword } from "./helpers/roles";
import { expectUploadRouteForAdmin, expectUploadRouteShut } from "./helpers/upload-route";

/* PL1 — the Program Library, read-only, both viewports. Section I of
   docs/FEATURE-LIST.md (PROPOSED lines PL-001…PL-013, awaiting the owner's
   approval). The write half (publish → a member sees it → unpublish, with a
   real resumable cover upload) is J11 in journeys.spec.ts, because it mutates
   the non-production database and must not race these.

   The library may be empty on the target, and these checks pass either way:
   they assert the structure, the gate and the states, never a hardcoded entry
   (this repo is public, and the suite seeds nothing). */

const COLLECTIONS = [
  ["films", "Films"],
  ["exhibitions", "Exhibitions"],
  ["artists", "Artists"],
  ["speakers", "Speakers"],
  ["others", "Others"],
] as const;

const LIBRARY_ROUTES = [
  "/program/library",
  ...COLLECTIONS.map(([slug]) => `/program/library/${slug}`),
];
const UNKNOWN_COLLECTION = "/program/library/not-a-collection";

/* Strings only a rendered library carries. The library's own lead line and each
   collection's empty state; a gated response must never send them. */
const LIBRARY_ONLY = [
  "Find a collaborator, a ready-to-print exhibition or a film for your programme.",
  "New resources will appear here when published.",
  "View details",
];

/* Review round 3, finding 4: before approval nothing may NAME the library
   either. Not the tab title ("Program Library · …", "Films · …"), which is
   sent before the page's own check, and not the loading fallback, which is
   sent before it too. */
const LIBRARY_TITLE = /(Program Library|Films|Exhibitions|Artists|Speakers|Others) · /;
const LIBRARY_LOADING = ["Loading the library", "pl-page"];

function expectNothingNamed(body: string, who: string) {
  for (const marker of LIBRARY_ONLY) {
    expect(body.includes(marker), `${who} carried "${marker}"`).toBe(false);
  }
  for (const marker of LIBRARY_LOADING) {
    expect(body.includes(marker), `${who} carried "${marker}"`).toBe(false);
  }
  expect(LIBRARY_TITLE.test(body), `${who} carried a library title`).toBe(false);
  expect(body.includes("/api/program-library/"), `${who} carried a file URL`).toBe(false);
}

function titleOf(html: string): string {
  return /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "(no title)";
}

const NO_SUCH_ENTRY = "00000000-0000-4000-8000-000000000000";
const FILE_ROUTES = [
  `/api/program-library/file/${NO_SUCH_ENTRY}/film`,
  `/api/program-library/file/${NO_SUCH_ENTRY}/exhibition`,
  `/api/program-library/file/${NO_SUCH_ENTRY}/promo`,
  `/api/program-library/file/not-a-uuid/film`,
  `/api/program-library/file/${NO_SUCH_ENTRY}/cover`,
  `/api/program-library/media/${NO_SUCH_ENTRY}/cover`,
  `/api/program-library/media/not-a-uuid/cover`,
];

/* Every file route answers a caller it does not serve with one plain 404 that
   says nothing, never with a signed URL, and never cached. */
async function expectFileRoutesShut(
  request: import("@playwright/test").APIRequestContext,
  who: string,
) {
  for (const path of FILE_ROUTES) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), `${who}: ${path}`).toBe(404);
    expect(response.headers()["location"], `${who}: ${path} redirected`).toBeUndefined();
    const body = await response.text();
    expect(body.includes("storage/v1"), `${who}: ${path} leaked a storage path`).toBe(false);
    expect(body.includes("token="), `${who}: ${path} leaked a signed URL`).toBe(false);
  }
}

test.describe("anonymous", () => {
  test("PL-008: the library pages send a stranger to sign in, with no library content in the body", async ({
    request,
  }) => {
    test.setTimeout(120_000);
    for (const path of ["/program", "/program/guides", ...LIBRARY_ROUTES, UNKNOWN_COLLECTION]) {
      for (const headers of [undefined, { RSC: "1" }] as const) {
        const { status, location, body } = await probe(request, path, headers);
        if (status >= 300 && status < 400) {
          expect(location, `${path} redirect target`).toContain("/login");
        } else {
          expect(status, `${path} anonymous status`).toBe(200);
          expect(body, `${path} has no sign-in redirect`).toContain("/login?next=");
        }
        expectNothingNamed(body, `anonymous ${path}`);
      }
    }
  });

  test("PL-009: the file and cover routes answer a stranger with a plain 404", async ({
    request,
  }) => {
    await expectFileRoutesShut(request, "anonymous");
  });

  test("PL-021 (a stranger): the upload endpoint gives nothing", async ({ request, baseURL }) => {
    const says = "Your session expired — sign in again.";
    await expectUploadRouteShut(request, baseURL!, "anonymous", says);
  });
});

test.describe("as the pending partner", () => {
  test.use({ storageState: ROLES.pending.storageState });

  test("PL-010: every library page holds at the pending notice, and no file route serves", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const titles = new Map<string, string>();
    for (const path of ["/program", ...LIBRARY_ROUTES, UNKNOWN_COLLECTION]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: PENDING_HEADING }),
        `no pending notice on ${path}`,
      ).toBeVisible({ timeout: 30_000 });
      const inLibrary = path.startsWith("/program/library");
      if (inLibrary) titles.set(path, await page.title());
      for (const headers of [undefined, { RSC: "1" }] as const) {
        const { body } = await probe(request, path, headers);
        expectNothingNamed(body, `pending ${path}`);
        if (inLibrary && !headers) titles.set(`${path} (html)`, titleOf(body));
      }
    }
    // One title for every library address, known or not: the tab cannot tell
    // a collection that exists from one that does not. (/program keeps its
    // own long-standing "Program" title, which names nothing new.)
    expect(new Set(titles.values()).size, JSON.stringify(Object.fromEntries(titles))).toBe(1);
    await expectFileRoutesShut(request, "pending");
  });

  test("PL-021 (a pending partner): the upload endpoint gives nothing", async ({
    request,
    baseURL,
  }) => {
    const says = "Something went wrong. Please try again.";
    await expectUploadRouteShut(request, baseURL!, "pending", says);
  });
});

test.describe("as the approved partner", () => {
  test.use({ storageState: ROLES.approved.storageState });

  test("PL-001: /program is the two-card landing — Guides & Templates, then Program Library", async ({
    page,
  }) => {
    const errors = attachConsoleCapture(page);
    await page.goto("/program");
    await expect(page.locator("h1").first()).toBeVisible();
    const cards = page.locator(".pl-landing .pl-journey");
    await expect(cards).toHaveCount(2);
    await expect(cards.locator("h2")).toHaveText(["Guides & Templates", "Program Library"]);
    await expect(
      page.getByRole("link", { name: "Explore · Guides & Templates", exact: true }),
    ).toHaveAttribute("href", "/program/guides");
    await expect(
      page.getByRole("link", { name: "Explore · Program Library", exact: true }),
    ).toHaveAttribute("href", "/program/library");
    // The landing is not the toolkit: no focus-area card renders here.
    await expect(page.locator('a[href$="/guide"]')).toHaveCount(0);
    expect(await hasHorizontalScroll(page), "/program scrolls sideways").toBe(false);
    expectClean(errors, "/program");
  });

  test("PL-002: an old /program#topic- deep link forwards to the same card on /program/guides", async ({
    page,
  }) => {
    await page.goto("/program#topic-plan-the-calendar");
    await page.waitForURL("**/program/guides#topic-plan-the-calendar", { timeout: 30_000 });
    await expect(
      page.locator("#topic-plan-the-calendar-body").filter({ visible: true }),
    ).toBeVisible({ timeout: 60_000 });
    // replace(), not a push: Back does not return to the landing.
    expect(
      await page.evaluate(() => window.history.length),
      "the forward added a history entry",
    ).toBeLessThanOrEqual(2);
  });

  test("PL-003: the library home offers the five collections in order and one search across them", async ({
    page,
  }) => {
    const errors = attachConsoleCapture(page);
    await page.goto("/program/library");
    await expect(page.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible();
    const cards = page.locator(".pl-cards .pl-card");
    await expect(cards).toHaveCount(5);
    await expect(cards.locator("h2")).toHaveText(COLLECTIONS.map(([, name]) => name));
    for (const [slug, name] of COLLECTIONS) {
      await expect(
        page.getByRole("link", { name: `Explore ${name}`, exact: true }),
      ).toHaveAttribute("href", `/program/library/${slug}`);
    }
    // A search nothing can match swaps the cards for the no-matches state.
    const search = page.getByRole("searchbox", { name: "Search the library" });
    await expect(search).toBeEnabled();
    await search.fill("zzqx no such library entry");
    await expect(page.locator(".pl-summary")).toContainText("0 results");
    await expect(cards).toHaveCount(0);
    await page.getByRole("button", { name: "Clear search & filters" }).first().click();
    await expect(cards).toHaveCount(5);
    expect(await hasHorizontalScroll(page), "/program/library scrolls sideways").toBe(false);
    expectClean(errors, "/program/library");
  });

  test("PL-004: each collection page has its tabs, search and filter, and a table or the empty state", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    for (const [slug, name] of COLLECTIONS) {
      const errors = attachConsoleCapture(page);
      const path = `/program/library/${slug}`;
      const response = await page.goto(path);
      expect(response!.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      const tabs = page.getByRole("navigation", { name: "Program Library" }).getByRole("link");
      await expect(tabs).toHaveText(COLLECTIONS.map(([, n]) => n));
      await expect(tabs.filter({ hasText: name })).toHaveAttribute("aria-current", "page");
      await expect(page.locator('[aria-current="page"].pl-tab')).toHaveCount(1);
      await expect(
        page.getByRole("searchbox", { name: `Search ${name.toLowerCase()}` }),
      ).toBeEnabled();
      await expect(page.locator("select.pl-choice")).toBeEnabled();
      // One of the two finished states, never the read failure.
      await expect(page.locator(".pl-directory table, .pl-empty").first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText("The library could not load")).toHaveCount(0);
      const html = await page.content();
      expect(html.includes("storage/v1"), `${path} carried a storage path`).toBe(false);
      expect(html.includes("token="), `${path} carried a signed URL`).toBe(false);
      expect(await hasHorizontalScroll(page), `${path} scrolls sideways`).toBe(false);
      expectClean(errors, path);
    }
  });

  test("PL-005: an unknown collection is the private not-found page", async ({ page }) => {
    await page.goto("/program/library/podcasts");
    await expect(page.getByRole("heading", { name: "That page doesn’t exist." })).toBeVisible({
      timeout: 30_000,
    });
  });

  test("PL-006: a member's file routes still refuse an entry that is not published", async ({
    request,
  }) => {
    await expectFileRoutesShut(request, "approved");
  });

  test("PL-021 (a member): the upload endpoint gives nothing", async ({ request, baseURL }) => {
    const says = "Something went wrong. Please try again.";
    await expectUploadRouteShut(request, baseURL!, "approved partner", says);
  });

  test("PL-007: the library pages keep the site's CSP; only the editor may reach Storage", async ({
    request,
  }) => {
    const library = await request.get("/program/library");
    const csp = library.headers()["content-security-policy"] ?? "";
    expect(csp, "no CSP on /program/library").toContain("connect-src 'self'");
    expect(csp.includes("supabase.co"), "the member library may not reach Storage").toBe(false);
  });

  test("PL-015: a member's only file call answers yes or no; the path read, seal, accept and the retired read all refuse, and Storage gives a member nothing", async () => {
    /* PL1 review round 2, finding 3 (owner decision D-PL1-c): the file routes
       sign with the server's own key AFTER the caller's session says yes, so a
       member's session must not be able to name, list or sign an object
       itself. This attacks the database and Storage directly with the
       approved robot's own session. (The published-entry half, a real file
       the member may fetch but still cannot sign, is in J13.) */
    test.setTimeout(120_000);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    expect(Boolean(url && key), "Supabase env vars missing — cannot probe").toBe(true);
    const client = createClient(url!, key!, { auth: { persistSession: false } });
    const { data: signedIn, error: signInError } = await client.auth.signInWithPassword({
      email: ROLES.approved.email,
      password: rolePassword("approved"),
    });
    expect(signInError, "the approved robot could not sign in").toBeNull();
    const userId = signedIn.user!.id;
    /* No signOut(): its default scope is global and would end the stored
       sessions the other specs use (AC-010). persistSession:false keeps
       nothing locally. */

    const allowed = await client.rpc("program_library_file_allowed", {
      p_entry_id: NO_SUCH_ENTRY,
      p_role: "cover",
    });
    expect(allowed.error, "the yes/no file check errored for a member").toBeNull();
    expect(allowed.data, "🔴 a missing entry's file was allowed").toBe(false);

    const refused: [string, Record<string, unknown>][] = [
      [
        "program_library_file_for_user",
        { p_user: userId, p_entry_id: NO_SUCH_ENTRY, p_role: "cover" },
      ],
      ["program_library_seal_upload", { p_upload_id: NO_SUCH_ENTRY, p_actor: userId }],
      ["program_library_accept_upload", { p_upload_id: NO_SUCH_ENTRY, p_actor: userId }],
      ["get_program_library_file", { p_entry_id: NO_SUCH_ENTRY, p_role: "cover" }],
    ];
    for (const [fn, args] of refused) {
      const result = await client.rpc(fn, args);
      expect(result.error, `🔴 a member could call ${fn}`).not.toBeNull();
      expect(result.data, `🔴 ${fn} returned data to a member`).toBeNull();
    }

    const table = await client.from("program_library_files").select("storage_path").limit(1);
    expect(table.error, "🔴 a member could read the file table").not.toBeNull();

    const bucket = client.storage.from("program-library");
    const listed = await bucket.list("entries");
    expect((listed.data ?? []).length, "🔴 a member listed library objects").toBe(0);
    const signed = await bucket.createSignedUrl(`entries/${NO_SUCH_ENTRY}/cover/x.png`, 60);
    expect(signed.data, "🔴 a member signed a library path").toBeNull();
  });
});

test.describe("as the HQ admin", () => {
  test.use({ storageState: ROLES.admin.storageState });

  test("PL-011: the Program Library manager lists the five collections and adds to the chosen one", async ({
    page,
  }) => {
    const errors = attachConsoleCapture(page);
    await page.goto("/admin/content");
    await page.getByRole("link", { name: /Program Library/ }).first().click();
    await page.waitForURL("**/admin/content/program-library");
    await expect(page.getByRole("heading", { level: 1, name: "Program Library" })).toBeVisible();
    const tabs = page.getByRole("group", { name: "Program Library" }).getByRole("button");
    await expect(tabs).toHaveText(COLLECTIONS.map(([, n]) => n));
    await expect(tabs.first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("link", { name: "Add film" })).toHaveAttribute(
      "href",
      "/admin/content/program-library/new?collection=films",
    );
    await tabs.filter({ hasText: "Others" }).click();
    await expect(page).toHaveURL(/collection=others/);
    await expect(page.getByRole("link", { name: "Add contact" })).toHaveAttribute(
      "href",
      "/admin/content/program-library/new?collection=others",
    );
    await expect(page.getByRole("combobox", { name: "All statuses" })).toBeVisible();
    expect(await hasHorizontalScroll(page), "the manager scrolls sideways").toBe(false);
    expectClean(errors, "/admin/content/program-library");
  });

  test("PL-012: the editor refuses an empty Publish in place, focused on the field, and writes nothing", async ({
    page,
  }) => {
    await page.goto("/admin/content/program-library/new?collection=films");
    await expect(page.getByRole("heading", { level: 1, name: "Add film" })).toBeVisible();
    const before = page.url();
    // On a phone the details panel shows Next; Publish lives on the second panel.
    const next = page.locator(".pl-editor-actions .pl-next").filter({ visible: true });
    if (await next.isVisible()) await next.click();
    await page.locator(".pl-editor-actions .pl-submit").filter({ visible: true }).click();
    await expect(page.locator("#pl-editor-err").filter({ visible: true })).toHaveText("Enter a name or title first.");
    // The error's field is brought back into view and focused, even from the other panel.
    const title = page.locator("#pl-f-title").filter({ visible: true });
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute("aria-invalid", "true");
    // Nothing was created: the address never moved to an entry id.
    expect(page.url()).toBe(before);
    // Closing an untouched editor goes straight back to the list.
    await page.getByRole("button", { name: "Close" }).click();
    await page.waitForURL("**/admin/content/program-library?collection=films");
  });

  test("PL-021 (the admin): the upload endpoint answers this site's own pages, and no other site's", async ({
    request,
    baseURL,
  }) => {
    await expectUploadRouteForAdmin(request, baseURL!);
  });

  test("PL-007 (editor): only the editor's CSP allows the direct-to-Storage upload", async ({
    request,
  }) => {
    const editor = await request.get("/admin/content/program-library/new?collection=films");
    const csp = editor.headers()["content-security-policy"] ?? "";
    expect(csp).toMatch(/connect-src 'self' https:\/\/[a-z0-9]+\.supabase\.co/);
    const other = await request.get("/admin/content");
    const otherCsp = other.headers()["content-security-policy"] ?? "";
    expect(otherCsp.includes("supabase.co"), "the CSP widened beyond the editor").toBe(false);
  });
});
