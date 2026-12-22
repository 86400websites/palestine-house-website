import { expect, test } from "@playwright/test";
import { PENDING_HEADING, hasHorizontalScroll } from "./helpers/app";
import { ROLES } from "./helpers/roles";

/* EP1 — Event Planning Assistant + My Events: the access grid.

   Read-only: no event is created here (the write journey is
   event-planning.journeys.spec.ts, which runs once, serially). Runs in the
   desktop and mobile-320 projects against a deployed PREVIEW, never
   Production. Live AI is normally OFF on Preview (PLANNING_AI_ENABLED unset),
   so /api/agent must refuse before touching any data. */

const AGENT_BODY = {
  eventId: "00000000-0000-4000-8000-000000000000",
  clientMessageId: "00000000-0000-4000-8000-000000000001",
  assistantClientId: "00000000-0000-4000-8000-000000000002",
  message: "Hello",
};

test.describe("anonymous", () => {
  test("EP-A1: /my-events and its children redirect to sign-in", async ({ page }) => {
    for (const path of ["/my-events", "/my-events/new", `/my-events/${AGENT_BODY.eventId}`, `/my-events/${AGENT_BODY.eventId}/plan`]) {
      // Next can already have sent the loading UI when it streams the redirect.
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/login(?:\?|$)/);
      await expect(page.locator(".pe-event-card, .pe-conversation, .pe-doc")).toHaveCount(0);
    }
  });

  test("EP-A2: /api/agent refuses without leaking detail", async ({ request }) => {
    const res = await request.post("/api/agent", { data: AGENT_BODY, maxRedirects: 0 });
    expect([401, 403, 503]).toContain(res.status());
    const body = await res.text();
    expect(body).not.toMatch(/stack|at \w+ \(|GEMINI|api[_-]?key|supabase/i);
  });
});

test.describe("pending partner", () => {
  test.use({ storageState: ROLES.pending.storageState });

  test("EP-P1: My Events shows the pending notice, not a list", async ({ page }) => {
    await page.goto("/my-events");
    await expect(page.getByText(PENDING_HEADING)).toBeVisible();
    await expect(page.getByRole("heading", { name: "My Events" })).toHaveCount(0);
    await expect(page.getByText("Every meaningful event starts with an idea.")).toHaveCount(0);
  });

  test("EP-P2: a workspace URL shows the pending notice, never a 404 probe", async ({ page }) => {
    await page.goto(`/my-events/${AGENT_BODY.eventId}`);
    await expect(page.getByText(PENDING_HEADING)).toBeVisible();
  });

  test("EP-P3: the dashboard does not show the planning section", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByText("Bring your event to life.")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^(AI )?Event Planner$/ })).toHaveCount(0);
  });

  test("EP-P4: /api/agent refuses a pending session", async ({ page }) => {
    const res = await page.request.post("/api/agent", { data: AGENT_BODY });
    expect([403, 503]).toContain(res.status());
  });
});

test.describe("approved partner", () => {
  test.use({ storageState: ROLES.approved.storageState });

  test("EP-O1: the dashboard section sits between the hero and the journey cards", async ({ page }) => {
    await page.goto("/dashboard");
    const section = page.locator("section.pe-dash");
    await expect(section.getByRole("heading", { name: "Bring your event to life." })).toBeVisible();
    await expect(section.getByRole("link", { name: "Plan an Event" })).toHaveAttribute("href", "/my-events/new");
    await expect(section.getByRole("link", { name: "My Events" })).toHaveAttribute("href", "/my-events");
    // Order: hero → planning → journey cards.
    const order = await page.evaluate(() => {
      const main = document.querySelector("#pw-main");
      const kids = Array.from(main?.children ?? []);
      return kids.map((k) => k.className.split(" ")[0]);
    });
    expect(order.indexOf("pw-hero")).toBeLessThan(order.indexOf("pe-dash"));
    expect(order.indexOf("pe-dash")).toBeLessThan(order.indexOf("pw-about-section"));
  });

  test("EP-O2: My Events renders (list or empty state)", async ({ page }) => {
    await page.goto("/my-events");
    const list = page.getByRole("heading", { name: "My Events" });
    const empty = page.getByRole("heading", { name: "Every meaningful event starts with an idea." });
    await expect(list.or(empty)).toBeVisible();
  });

  test("EP-O3: an unknown event shows the not-found screen", async ({ page }) => {
    await page.goto(`/my-events/${AGENT_BODY.eventId}`);
    await expect(page.getByRole("heading", { name: "That page doesn’t exist." })).toBeVisible();
    await expect(page.locator(".pe-conversation")).toHaveCount(0);
  });

  test("EP-O4: the new-event screen offers three starting ideas and fits the viewport", async ({ page }) => {
    await page.goto("/my-events/new");
    await expect(page.getByRole("heading", { name: "What are you imagining?" })).toBeVisible();
    for (const label of [
      "Help me find an idea",
      "I’m organising my first event",
      "Plan a cultural evening",
    ]) {
      await expect(page.getByRole("button", { name: label })).toBeVisible();
    }
    expect(await hasHorizontalScroll(page)).toBe(false);
  });

  test("EP-O5: the public header never renders on the planning pages", async ({ page }) => {
    await page.goto("/my-events");
    await expect(page.locator(".pw-header")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Apply to Join" })).toHaveCount(0);
  });
});
