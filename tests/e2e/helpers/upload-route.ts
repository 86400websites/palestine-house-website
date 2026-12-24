import { expect, type APIRequestContext } from "@playwright/test";

/* POST /api/program-library/upload, the editor's calls around an upload
   (PL-021). Only an approved admin gets anything from it, and only from this
   site's own pages. Nothing here can write: the entry and the uploads named do
   not exist, so even an admin is only told so. */

const ROUTE = "/api/program-library/upload";
const NO_SUCH = "00000000-0000-4000-8000-000000000000";
const PATH = `entries/${NO_SUCH}/cover/${NO_SUCH}.png`;

const CALLS: [string, unknown][] = [
  ["begin", { entryId: NO_SUCH, role: "cover", fileName: "x.png", ext: "png", size: 10 }],
  ["renew", { uploadId: NO_SUCH }],
  ["finish", { uploadId: NO_SUCH, objectName: PATH }],
  ["cancel", { uploadId: NO_SUCH }],
  ["remaining", { uploadIds: [NO_SUCH] }],
];

const send = (request: APIRequestContext, data: unknown, origin?: string) =>
  request.post(ROUTE, { data, maxRedirects: 0, headers: origin ? { Origin: origin } : {} });

/* A caller who is not an approved admin: refused every time, told only that. */
export async function expectUploadRouteShut(
  request: APIRequestContext,
  baseURL: string,
  who: string,
  says: string,
) {
  for (const [op, input] of CALLS) {
    const response = await send(request, { op, input }, new URL(baseURL).origin);
    expect(response.status(), `${who}: ${op}`).toBe(200);
    expect(response.headers()["cache-control"], `${who}: ${op} may be stored`).toContain("no-store");
    const answer = (await response.json()) as { ok?: boolean; message?: string } | null;
    /* "renew" answers with a token or nothing; "remaining" gives no reason. */
    if (op === "renew") expect(answer, `🔴 ${who} was given an upload token`).toBeNull();
    else if (op === "remaining") expect(answer, `🔴 ${who}: ${op}`).toEqual({ ok: false });
    else expect(answer, `🔴 ${who}: ${op}`).toEqual({ ok: false, message: says });
  }
}

/* The admin: let through to the database (which knows of no such entry), but
   never when the request comes from another site or does not say from where. */
export async function expectUploadRouteForAdmin(request: APIRequestContext, baseURL: string) {
  const own = new URL(baseURL).origin;
  const [op, input] = CALLS[0];
  const answer = await send(request, { op, input }, own);
  expect(await answer.json(), "the admin was not let through").toEqual({
    ok: false,
    message: "This entry no longer exists. Go back to the list and try again.",
  });
  for (const origin of ["https://example.com", "null", `${own}.example.com`, undefined]) {
    const response = await send(request, { op, input }, origin);
    expect(response.status(), `🔴 answered a request from ${origin ?? "nowhere"}`).toBe(404);
    expect(await response.text()).toBe("Not found");
  }
  for (const data of [{}, { op: "save", input }, { op: "constructor", input }, { op: 1 }]) {
    expect((await send(request, data, own)).status(), JSON.stringify(data)).toBe(404);
  }
  expect((await request.get(ROUTE, { maxRedirects: 0 })).status(), "GET").toBe(405);
}
