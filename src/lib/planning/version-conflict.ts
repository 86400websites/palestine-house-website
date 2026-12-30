/* "Someone saved first" from the database.

   Migrations 0035 to 0048 report it as 40001. That code has a second meaning
   to the REST layer in front of the database: a transaction it should run
   again. It does so without end, so the request never answers and the page
   stays on "Saving…" (F2). Migration 0051 changes the code to PT409, a plain
   HTTP 409. Until it is applied, savers compare versions before they write,
   which leaves only two saves in the same instant, and SAVE_TIMEOUT_MS ends
   the wait for those. */
export const isVersionConflict = (error: { code?: string } | null | undefined) => error?.code === "PT409" || error?.code === "40001";

export const SAVE_TIMEOUT_MS = 12_000;
