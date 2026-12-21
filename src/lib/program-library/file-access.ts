import "server-only";
import { resolveCallerFile, type PlCallerFile } from "./privileged";

/* Program Library file access (PL1), for the gated route handlers under
   /api/program-library. Nothing here is reachable from the client: the
   browser only ever holds /api/program-library/... URLs.

   Every request is decided under the CALLER'S OWN SESSION first (PL1 review
   round 2, finding 3; D-PL1-c; privileged.ts):
     1. program_library_file_allowed() answers yes only for an approved admin,
        or an APPROVED member asking for the current file of a PUBLISHED,
        VISIBLE entry (0039). It returns a bare yes or no: no path, no file
        metadata. Pending, declined and anonymous callers get no.
     2. Only then is the object named, by a service-only function that
        re-checks the same rule for the same user id (so an unpublish between
        the two calls still wins) and that the object is the very one whose
        bytes were checked at upload.
   The signed URL is minted for this one request, for that exact object
   version, and works for 60 seconds. Members hold no Storage permission on
   the bucket, so they cannot read a path, list the bucket or sign a longer
   link themselves, and unpublishing stops new links on the very next
   request. (A link already opened may replay from Storage's CDN until the
   file is replaced or removed: D-PL1-e, an accepted risk.) */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export type PlFileRow = PlCallerFile;

/* Responses from these routes must never be stored by a shared cache, and a
   member's browser must not reuse one after their access changes. */
export const NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function notFoundResponse(): Response {
  /* One answer for "no such file", "not published", "not approved", "not
     signed in" and "something failed", so a probe learns nothing about
     which it was. */
  return new Response("Not found", {
    status: 404,
    headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/* The file, if the signed-in caller may have it; null otherwise. */
export function resolveFile(entryId: string, role: string): Promise<PlFileRow | null> {
  return resolveCallerFile(entryId, role);
}
