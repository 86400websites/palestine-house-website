import "server-only";
import { createClient } from "@/lib/supabase/server";
import { isFileRole, safeDownloadName, type PlFileRole } from "./files";

/* Program Library file access (PL1), for the gated route handlers under
   /api/program-library. Nothing here is reachable from the client: the
   browser only ever holds /api/program-library/... URLs.

   Every request is decided TWICE, as the caller, never with a service key:
     1. get_program_library_file() returns a row only to an admin, or to an
        APPROVED member for the current file of a PUBLISHED, VISIBLE entry
        (0037). Pending, declined and anonymous callers get nothing.
     2. Storage then signs or serves the object only if its own policy agrees
        (program_library_select_approved / _select_admin) — the same rule,
        enforced again at the storage layer.
   Unpublishing an entry therefore cuts access on the very next request: there
   is no long-lived URL to outlive it. A signed URL lives 60 seconds, and only
   for the request that asked for it. */

export const BUCKET = "program-library";
export const SIGNED_URL_TTL_SECONDS = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export type PlFileRow = {
  storage_path: string;
  file_name: string;
  file_ext: string;
  content_type: string;
  byte_size: number;
};

/* Responses from these routes must never be stored by a shared cache, and a
   member's browser must not reuse one after their access changes. */
export const NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function notFoundResponse(): Response {
  /* One answer for "no such file", "not published", "not approved" and "not
     signed in", so a probe learns nothing about which it was. */
  return new Response("Not found", {
    status: 404,
    headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function resolveFile(
  entryId: string,
  role: string,
): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; row: PlFileRow } | null> {
  if (!isUuid(entryId) || !isFileRole(role)) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase.rpc("get_program_library_file", {
    p_entry_id: entryId,
    p_role: role satisfies PlFileRole,
  });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return { supabase, row: data[0] as PlFileRow };
}

/* A fresh 60-second signed URL for one request. `download` asks Storage to
   send Content-Disposition: attachment with a clean file name; without it the
   browser shows the file inline (the PDF preview). */
export async function signedUrlFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  row: PlFileRow,
  disposition: "attachment" | "inline",
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(
      row.storage_path,
      SIGNED_URL_TTL_SECONDS,
      disposition === "attachment"
        ? { download: safeDownloadName(row.file_name, row.file_ext) }
        : undefined,
    );
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
