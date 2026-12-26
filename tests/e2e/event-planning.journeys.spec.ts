import { expect, test } from "@playwright/test";
import { ROLES } from "./helpers/roles";

/* EP1 write journey — runs ONCE in the serial `journeys` project (its file
   name matches /journeys\.spec\.ts/), on the NON-PRODUCTION Preview database,
   as the approved robot. It creates one clearly-marked event, exercises the
   management actions, and deletes it before finishing — the finally block
   deletes it even when an assertion fails. No message is sent to any AI
   provider: Preview runs with PLANNING_AI_ENABLED unset, so the workspace
   uses guided planning. */

test.describe.configure({ mode: "serial" });
test.use({ storageState: ROLES.approved.storageState });

const MARK = `ROBOT TEST event ${Date.now()}`;

test("EP-J1: create → guided answer → rename → archive → restore → complete → delete", async ({ page }) => {
  test.setTimeout(240_000);
  let eventUrl: string | null = null;

  try {
    // Create from a short description.
    await page.goto("/my-events/new");
    await page.getByLabel("Describe your event").fill("ROBOT TEST — a cultural evening for families. Please ignore.");
    await page.getByRole("button", { name: "Start planning" }).click();
    await page.waitForURL(/\/my-events\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    eventUrl = new URL(page.url()).pathname;

    // Guided planning is labelled honestly and saves an answer.
    await expect(page.getByText("Guided planning uses set questions.")).toBeVisible();
    await expect(page.getByText("What kind of event is it?")).toBeVisible();
    await page.locator("#pe-guided-input").fill("Cultural evening");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible({ timeout: 20_000 });

    // The answer survives a reload (persistence, not client state).
    await page.reload();
    await page.goto(`${eventUrl}/plan?edit=1`);
    await expect(page.locator("#pe-f-category")).toHaveValue("Cultural evening");

    // Edit a detail in the plan; it persists.
    await page.locator("#pe-f-expected_attendance").fill("50");
    await page.locator("#pe-f-expected_attendance").blur();
    await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible({ timeout: 20_000 });

    // Rename from My Events.
    await page.goto("/my-events");
    const card = page.locator("article.pe-event-card").filter({ has: page.locator(`a[href="${eventUrl}"]`) });
    await card.getByRole("button", { name: /More actions for/ }).click();
    await page.getByRole("button", { name: "Rename" }).click();
    await page.getByLabel("Event title").fill(MARK);
    await page.getByRole("button", { name: "Save title" }).click();
    const named = page.locator("article.pe-event-card").filter({ hasText: MARK });
    await expect(named).toBeVisible();

    // Archive → appears under Archived; restore → back.
    await named.getByRole("button", { name: /More actions for/ }).click();
    await named.getByRole("button", { name: "Archive", exact: true }).click();
    await page.getByLabel("Filter events").selectOption("archived");
    await expect(page.locator("article.pe-event-card").filter({ hasText: MARK })).toBeVisible();
    await page.locator("article.pe-event-card").filter({ hasText: MARK }).getByRole("button", { name: "Restore" }).click();
    await page.getByLabel("Filter events").selectOption("active");
    await expect(page.locator("article.pe-event-card").filter({ hasText: MARK })).toBeVisible();

    // Complete.
    await page.locator("article.pe-event-card").filter({ hasText: MARK }).getByRole("button", { name: /More actions for/ }).click();
    await page.getByRole("button", { name: "Mark as completed" }).click();
    await page.getByLabel("Filter events").selectOption("completed");
    await expect(page.locator("article.pe-event-card").filter({ hasText: MARK })).toBeVisible();
  } finally {
    // Delete with explicit confirmation — always, so no robot data remains.
    if (eventUrl) {
      await page.goto(eventUrl);
      await page.getByRole("button", { name: "More options" }).click();
      await page.getByRole("button", { name: "Delete Event…" }).click();
      await page.getByLabel("I understand this permanently deletes the event and everything saved with it.").check();
      await page.getByRole("button", { name: "Delete permanently" }).click();
      await page.waitForURL(/\/my-events$/, { timeout: 30_000 });
      await expect(page.locator("article.pe-event-card").filter({ hasText: MARK })).toHaveCount(0);
      await page.goto(eventUrl);
      await expect(page.getByRole("heading", { name: "That page doesn’t exist." })).toBeVisible();
    }
  }
});
