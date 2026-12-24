import { unstable_rethrow } from "next/navigation";
import {
  beginUploadAction,
  cancelUploadAction,
  finishUploadAction,
  remainingUploadsAction,
  renewUploadTokenAction,
} from "@/lib/program-library/admin-actions";
import { NO_STORE, notFoundResponse } from "@/lib/program-library/file-access";

/* POST /api/program-library/upload  { op, input }

   The editor's calls around an upload (upload-api.ts): reserve a path, renew
   its token, check the finished file, cancel, and ask which are still staged.
   The bytes never pass through here; they go straight to Storage.

   WHY A ROUTE AND NOT SERVER ACTIONS (PL1-FIX-01 review round 1, finding 2).
   Next.js runs a page's server actions one at a time and gives the caller no
   way to cancel one. A check whose answer never arrived therefore held every
   later call, so the retry the editor offered could not reach the server. A
   plain request can be cancelled, and holds nothing else up.

   THE GATE IS UNCHANGED: each function validates its input with zod and then
   asks, under the caller's own session, for an approved admin (adminGuard),
   and every database function asks again. Anyone else is refused, and learns
   only that.

   SAME ORIGIN ONLY, as Next.js requires of a server action. Browsers put
   Origin on every POST, so one that is missing or names another site is not
   this editor. */

export const dynamic = "force-dynamic";
/* Each is a few short calls: one that takes a minute has hung. */
export const maxDuration = 60;

const OPS = {
  begin: beginUploadAction,
  renew: renewUploadTokenAction,
  finish: finishUploadAction,
  cancel: cancelUploadAction,
  remaining: remainingUploadsAction,
};

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin)) return false;
  return new URL(origin).host === host;
}

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return notFoundResponse();
    const body = (await request.json().catch(() => null)) as { op?: unknown; input?: unknown } | null;
    const op = body?.op;
    if (typeof op !== "string" || !Object.hasOwn(OPS, op)) return notFoundResponse();
    /* unknown on purpose: each function parses its own input with zod. */
    const run = OPS[op as keyof typeof OPS] as (input: unknown) => Promise<unknown>;
    return Response.json(await run(body?.input), { headers: NO_STORE });
  } catch (err) {
    unstable_rethrow(err);
    /* By kind only: a message could quote a path. */
    console.error("[program-library] an upload call failed:", err instanceof Error ? err.name : "unknown");
    return notFoundResponse();
  }
}
