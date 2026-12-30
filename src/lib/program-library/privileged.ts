import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { isFileRole, safeDownloadName } from "./files";

/* THE ONE PLACE THE LIBRARY USES THE SUPABASE SECRET KEY (PL1, D-PL1-c). The
   app's only other reader is src/lib/resend/notify-admins.ts (D-PL1F-a).

   The owner approved this exception to SECURITY-CHECKLIST §4 on 2026-12-21,
   to close PL1 review round 2 findings 3 and 4. Everywhere else, every read
   and write runs under the user's own session, and so does every DECISION
   made here: each export first asks the caller's OWN session who they are
   and whether they may, and only then uses the key, for that caller and one
   object. No export takes a user id from its caller, so no other code can
   point the key at someone else's access.

     resolveCallerFile      one Program Library file for the signed-in
                            caller. program_library_file_allowed() must say
                            yes under the caller's session; then the
                            service-only program_library_file_for_user()
                            names the object for that same user, re-checking
                            approval and publication, and that the object is
                            the very one whose bytes were checked at upload.
                            Its sign() mints ONE 60-second URL for that exact
                            object version.
     contactsForCaller      the contact details of visible entries, for the
                            signed-in caller's own library page (0050, Darb
                            review 2026-12). The member listing RPC no longer
                            returns them, so a session calling the database
                            directly gets none; the service-only
                            program_library_contacts_for_user() re-checks
                            approval and visibility for that same user.
     attestUploadForCaller  an approved admin's upload: sealed, checked by
                            the caller's own code, then accepted. Only the
                            service role can seal or accept, so an admin
                            session calling the database directly cannot
                            register bytes this server never checked.

   A fresh client per call, so nothing is shared between requests or users;
   no session is held; "server-only" keeps it out of every client bundle; and
   only file-access.ts, admin-actions.ts and data.ts may import this module (ESLint
   no-restricted-imports, eslint.config.mjs). Every path fails closed. Nothing
   it returns reaches a browser except a signed URL, which the file route
   hands over as a 303 and the cover route uses server-side.

   Signed URLs: a new URL works for 60 seconds. One that was already fetched
   can be replayed from Storage's CDN after that, until the file is replaced
   or removed (owner decision D-PL1-e, an accepted risk); replacing or
   removing deletes the old object, which ends that within about a minute. */

const BUCKET = "program-library";
const SIGNED_URL_TTL_SECONDS = 60;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`, "i");
/* The only object name 0037's admin_begin_program_library_upload() makes. */
const OBJECT_RE = new RegExp(
  `^entries/(${UUID})/(cover|promo|film|exhibition)/${UUID}\\.(jpg|png|webp|pdf|zip|docx|mp4|webm|mov)$`,
);

function keyConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

function secretClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    /* Name only, never a value: the operator needs to know what to set. */
    console.error(
      "[program-library] SUPABASE_SECRET_KEY is not set: library files cannot be served and uploads cannot be checked",
    );
    return null;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/* Whether uploads can be checked at all. The upload action asks first, so an
   admin is told before sending gigabytes that could never be accepted. */
export function attestationAvailable(): boolean {
  if (keyConfigured()) return true;
  console.error("[program-library] SUPABASE_SECRET_KEY is not set: uploads are refused");
  return false;
}

// ---------------------------------------------------------------------------
// Contact details, for the caller's own library page.
// ---------------------------------------------------------------------------

export type PlContact = { email: string | null; mobile: string | null };

/* Null when they cannot be read: the library still works without them. */
export async function contactsForCaller(): Promise<Map<string, PlContact> | null> {
  const session = await createSessionClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user || !keyConfigured()) return null;
  const { data, error } = await secretClient()!.rpc("program_library_contacts_for_user", { p_user: user.id });
  if (error || !Array.isArray(data)) return null;
  return new Map(
    (data as ({ id: string } & PlContact)[]).map((r) => [r.id, { email: r.email, mobile: r.mobile }]),
  );
}

// ---------------------------------------------------------------------------
// Files, for members and admins.
// ---------------------------------------------------------------------------

export type PlCallerFile = {
  fileName: string;
  fileExt: string;
  contentType: string;
  byteSize: number;
  /* A fresh 60-second URL for exactly the object that was checked.
     `attachment` asks Storage for Content-Disposition: attachment with a
     clean file name; `inline` lets the browser show it (the PDF preview,
     the cover stream). Null when Storage refuses. */
  sign: (disposition: "attachment" | "inline") => Promise<string | null>;
};

type FileForUserRow = {
  storage_path: string;
  object_version: string;
  file_name: string;
  file_ext: string;
  content_type: string;
  byte_size: number | string;
};

export async function resolveCallerFile(
  entryId: string,
  role: string,
): Promise<PlCallerFile | null> {
  if (!UUID_RE.test(entryId) || !isFileRole(role)) return null;

  /* 1. The caller's own session decides: an approved admin, or an approved
        member asking for the current file of a published, visible entry.
        The answer is a bare yes or no. */
  const session = await createSessionClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return null;
  const { data: allowed, error: allowedError } = await session.rpc("program_library_file_allowed", {
    p_entry_id: entryId,
    p_role: role,
  });
  if (allowedError || allowed !== true) return null;

  /* 2. Only then does the key name the object, for that same user. The
        function re-checks the rule, so an unpublish or a decline between
        the two calls still wins. */
  const secret = secretClient();
  if (!secret) return null;
  const { data, error } = await secret.rpc("program_library_file_for_user", {
    p_user: user.id,
    p_entry_id: entryId,
    p_role: role,
  });
  if (error || !Array.isArray(data) || data.length !== 1) return null;
  const row = data[0] as FileForUserRow;

  /* The database computed this path, but nothing is signed on trust: it must
     be this entry's object for this role, in the one shape 0037 makes. */
  const shape = OBJECT_RE.exec(typeof row.storage_path === "string" ? row.storage_path : "");
  if (!shape || shape[1].toLowerCase() !== entryId.toLowerCase() || shape[2] !== role) return null;
  if (typeof row.object_version !== "string" || row.object_version === "") return null;

  const path = row.storage_path;
  const version = row.object_version;
  return {
    fileName: row.file_name,
    fileExt: row.file_ext,
    contentType: row.content_type,
    byteSize: Number(row.byte_size),
    sign: async (disposition) => {
      const { data: signed, error: signError } = await secret.storage
        .from(BUCKET)
        .createSignedUrl(path, SIGNED_URL_TTL_SECONDS, {
          ...(disposition === "attachment"
            ? { download: safeDownloadName(row.file_name, row.file_ext) }
            : {}),
          /* Pinned to the checked version: if the object changed after the
             lookup, Storage serves nothing rather than other bytes. */
          versionId: version,
        });
      if (signError || !signed?.signedUrl) return null;
      return signed.signedUrl;
    },
  };
}

// ---------------------------------------------------------------------------
// Upload attestation, for admins.
// ---------------------------------------------------------------------------

export type PlSealedCheck = "ok" | "mismatch" | "unreadable";

export type PlAttestation =
  | { ok: true }
  | { ok: false; reason: "refused" | "unavailable" | "mismatch" };

/* Seal the caller's upload (the object is at the reserved path with the
   reserved size; its id and version are recorded, and no admin session may
   write that path again), run the caller's check of the sealed bytes, then
   accept it (the object is still the one that was sealed). Only an accepted
   upload can be saved. The caller must be an approved admin under their own
   session; anything else is refused before the key is used. */
export async function attestUploadForCaller(
  uploadId: string,
  checkSealedBytes: () => Promise<PlSealedCheck>,
): Promise<PlAttestation> {
  if (!UUID_RE.test(uploadId)) return { ok: false, reason: "refused" };

  const session = await createSessionClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return { ok: false, reason: "refused" };
  const { data: isAdmin, error: adminError } = await session.rpc("program_library_is_admin");
  if (adminError || isAdmin !== true) return { ok: false, reason: "refused" };

  const secret = secretClient();
  if (!secret) return { ok: false, reason: "unavailable" };

  const sealed = await secret.rpc("program_library_seal_upload", {
    p_upload_id: uploadId,
    p_actor: user.id,
  });
  if (sealed.error) return { ok: false, reason: "refused" };

  const check = await checkSealedBytes();
  if (check === "mismatch") return { ok: false, reason: "mismatch" };
  if (check !== "ok") return { ok: false, reason: "refused" };

  const accepted = await secret.rpc("program_library_accept_upload", {
    p_upload_id: uploadId,
    p_actor: user.id,
  });
  if (accepted.error) return { ok: false, reason: "refused" };
  return { ok: true };
}
