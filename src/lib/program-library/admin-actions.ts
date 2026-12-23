"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { COLLECTIONS, type PlCollection } from "./collections";
import { bytesMatchExtension, FILE_ROLES, ROLE_RULES, type PlFileRole } from "./files";
import { attestationAvailable, attestUploadForCaller, type PlSealedCheck } from "./privileged";
import type { PlActionResult, PlFormValues } from "./types";
import { formatIssue, LIMITS, messageForPublishCode, publishIssue } from "./validation";

/* Program Library admin writes (PL1-J/K).

   POSTURE — the same as every other admin write in this repo:
     - the USER'S OWN session client for every read and write. Every action
       re-checks the session and program_library_is_admin() here (an admin AND
       an approved account, 0039), and every RPC re-checks the same in the
       database, so anyone else fails closed twice.
     - ONE exception, owner-approved (D-PL1-c): the upload attestation
       (attestUploadForCaller in privileged.ts, which finds the caller through
       their own session and refuses anyone but an approved admin) runs with
       the secret key, so that only this server, never an admin session
       calling the database directly, can mark an upload as checked.
     - zod validates every input before anything is sent anywhere; the shared
       validation.ts rules run next (the editor ran them too), and 0037's
       CHECK constraints are the backstop under both.
     - storage paths are COMPUTED IN THE DATABASE (admin_begin_…_upload) from
       the entry id, the role and a fresh uuid. The browser never proposes one.

   LARGE FILES never pass through this function. A film can be many gigabytes
   and a Vercel function body tops out near 4.5 MB, so the browser uploads
   straight to private Storage with a resumable (TUS) upload, authorised by a
   signed upload token this action mints for ONE reserved path. Storage checks
   the insert policy (program_library_insert_admin: an approved admin, and a
   reserved path not yet sealed) when the token is MINTED; from then until it
   expires the token itself is the authority, and it is never minted with
   upsert, so it cannot overwrite an object that exists. The token is not
   what makes the bytes trustworthy: the object's IDENTITY is. The seal
   records the object's id and version, and the accept, the save and every
   download refuse any other object (0039). The admin's browser learns the
   bucket and that one opaque path, as a resumable upload requires; a
   member's never does.

   THE REPLACEMENT CONTRACT ("never destroy a working file first"; PL1 review
   round 2, findings 2 and 4):
     1. reserve a NEW path (begin) — the current file is untouched;
     2. upload the bytes to it;
     3. check them (finish): SEAL the upload (the object exists with the
        reserved size; its identity is recorded and the path closes to further
        writes), read its first bytes and match them to the format, then
        ACCEPT it. A bad file is removed and the current one stays. Nothing a
        member can see has changed yet: the upload is only STAGED;
     4. the entry's save registers every staged upload, the removals, the
        fields and draft/published in ONE database transaction, and refuses
        an upload that is not accepted or whose object changed since sealing;
     5. only THEN delete the old objects. If that delete fails, the residue is
        unreferenced bytes that nothing can reach, never a broken download,
        and the 24-hour orphan sweep removes it.
   If an upload or the save fails, the entry stays exactly as it was. The
   editor keeps what it staged so a retry does not send the bytes again, and
   cancels it when the admin changes that file or leaves without saving. */

const GENERIC = "Something went wrong. Please try again.";
const EXPIRED = "Your session expired — sign in again.";
const MISSING = "This entry no longer exists. Go back to the list and try again.";
const UPLOAD_FAILED = "The upload did not finish. Please choose the file again.";

const BUCKET = "program-library";
const LIBRARY_PATHS = ["/program/library", "/admin/content/program-library"];

const uuid = z.string().uuid();
const OBJECT_RE =
  /^entries\/[0-9a-f-]{36}\/(cover|promo|film|exhibition)\/[0-9a-f-]{36}\.(jpg|png|webp|pdf|zip|docx|mp4|webm|mov)$/;

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Guard =
  | { ok: true; supabase: Supabase; userId: string }
  | { ok: false; message: string };

/* An admin AND an approved account (PL1 review round 2, finding 1). */
async function adminGuard(): Promise<Guard> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: EXPIRED };
  const { data: allowed } = await supabase.rpc("program_library_is_admin");
  if (allowed !== true) return { ok: false, message: GENERIC };
  return { ok: true, supabase, userId: user.id };
}

function revalidateLibrary() {
  for (const path of LIBRARY_PATHS) revalidatePath(path, "layout");
}

/* Best effort: a failed delete leaves unreferenced, unreachable bytes, which
   the 24-hour orphan sweep (admin_claim_stale_…) removes later. Storage
   skips, without an error, any object it will not delete, so the count is
   compared too. Counts only in the log: never a path. */
async function removeObjects(supabase: Supabase, paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => typeof p === "string" && OBJECT_RE.test(p));
  if (list.length === 0) return;
  try {
    const { data, error } = await supabase.storage.from(BUCKET).remove(list);
    const removed = Array.isArray(data) ? data.length : 0;
    if (error || removed < list.length) {
      console.warn(
        `[program-library] removed ${removed} of ${list.length} object(s); the rest wait for the orphan sweep`,
      );
    }
  } catch {
    console.warn(`[program-library] removing ${list.length} object(s) failed; they wait for the orphan sweep`);
  }
}

// ---------------------------------------------------------------------------
// Save (create or update) an entry, as a draft or published.
// ---------------------------------------------------------------------------

const text = (max: number) => z.string().max(max);

const valuesSchema = z.object({
  title: text(LIMITS.title),
  category: text(LIMITS.category),
  creator: text(LIMITS.text),
  description: text(LIMITS.textarea),
  notes: text(LIMITS.textarea),
  languages: text(LIMITS.text),
  city: text(LIMITS.text),
  durationMinutes: text(4),
  panels: text(4),
  spaceNeeded: text(LIMITS.text),
  email: text(LIMITS.text),
  mobile: text(LIMITS.text),
  instagramUrl: text(LIMITS.url),
  facebookUrl: text(LIMITS.url),
  youtubeUrl: text(LIMITS.url),
  websiteUrl: text(LIMITS.url),
  source: z.enum(["upload", "link"]),
  externalUrl: text(LIMITS.url),
});

const saveSchema = z.object({
  id: uuid.nullable(),
  collection: z.enum(COLLECTIONS),
  values: valuesSchema,
  status: z.enum(["draft", "published"]),
  remove: z.array(z.enum(FILE_ROLES as [PlFileRole, ...PlFileRole[]])).max(4),
  /* Uploads this editor checked and staged (finishUploadAction), registered
     by the same transaction as everything else. */
  uploads: z.array(uuid).max(4).default([]),
});

export type PlSaveInput = z.input<typeof saveSchema>;

function toFields(v: PlFormValues) {
  return {
    title: v.title,
    category: v.category,
    creator: v.creator,
    description: v.description,
    notes: v.notes,
    languages: v.languages,
    city: v.city,
    duration_minutes: v.durationMinutes,
    panels: v.panels,
    space_needed: v.spaceNeeded,
    email: v.email,
    mobile: v.mobile,
    instagram_url: v.instagramUrl,
    facebook_url: v.facebookUrl,
    youtube_url: v.youtubeUrl,
    website_url: v.websiteUrl,
    source: v.source,
    external_url: v.externalUrl,
  };
}

/* The database's refusals, in the editor's own sentences. Unknown errors are
   never passed through: no SQL text reaches the browser. */
function refusal(collection: PlCollection, error: { code?: string; message?: string }): PlActionResult {
  const msg = error.message ?? "";
  if (error.code === "22023" && msg.startsWith("upload not ready")) {
    return { ok: false, message: UPLOAD_FAILED, reason: "upload" };
  }
  if (error.code === "22023" && msg.startsWith("not ready: ")) {
    const issue = messageForPublishCode(collection, msg.slice("not ready: ".length).trim());
    return { ok: false, message: issue.message, field: issue.field };
  }
  if (error.code === "P0002") return { ok: false, message: MISSING };
  if (error.code === "42501") return { ok: false, message: GENERIC };
  if (error.code === "23514" || error.code === "22023" || error.code === "22P02") {
    /* A CHECK the client rules should already have caught. Say so plainly. */
    return { ok: false, message: "Please check the highlighted details and try again." };
  }
  return { ok: false, message: GENERIC };
}

export async function saveEntryAction(input: PlSaveInput): Promise<PlActionResult> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: GENERIC };
  const { id, collection, values, status, remove, uploads } = parsed.data;

  const issue =
    status === "published"
      ? publishIssue(collection, values)
      : formatIssue(collection, values);
  if (issue) return { ok: false, message: issue.message, field: issue.field };

  const guard = await adminGuard();
  if (!guard.ok) return { ok: false, message: guard.message };

  const { data, error } = await guard.supabase.rpc("admin_save_program_library_entry", {
    p_id: id,
    p_collection: collection,
    p_fields: toFields(values),
    p_status: status,
    p_remove: remove,
    p_uploads: uploads,
  });
  if (error) return refusal(collection, error);

  const row = (Array.isArray(data) ? data[0] : null) as
    | { id: string; removed_paths: string[] | null }
    | null;
  if (!row?.id) return { ok: false, message: GENERIC };

  await removeObjects(guard.supabase, row.removed_paths ?? []);
  revalidateLibrary();
  return { ok: true, message: null, id: row.id };
}

// ---------------------------------------------------------------------------
// Quick Publish / Unpublish from the management table.
// ---------------------------------------------------------------------------

const publishSchema = z.object({
  id: uuid,
  collection: z.enum(COLLECTIONS),
  published: z.boolean(),
});

export async function setPublishedAction(
  input: z.input<typeof publishSchema>,
): Promise<PlActionResult> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: GENERIC };
  const guard = await adminGuard();
  if (!guard.ok) return { ok: false, message: guard.message };

  const { error } = await guard.supabase.rpc("admin_set_program_library_published", {
    p_id: parsed.data.id,
    p_published: parsed.data.published,
  });
  if (error) return refusal(parsed.data.collection, error);
  revalidateLibrary();
  return { ok: true, message: null, id: parsed.data.id };
}

// ---------------------------------------------------------------------------
// Direct-to-Storage uploads.
// ---------------------------------------------------------------------------

const beginSchema = z.object({
  entryId: uuid,
  role: z.enum(FILE_ROLES as [PlFileRole, ...PlFileRole[]]),
  fileName: z.string().trim().min(1).max(200),
  ext: z.string().regex(/^[a-z0-9]{2,5}$/),
  size: z.number().int().positive(),
});

export type PlUploadTicket =
  | {
      ok: true;
      uploadId: string;
      bucket: string;
      objectName: string;
      contentType: string;
      token: string;
    }
  | { ok: false; message: string };

export async function beginUploadAction(
  input: z.input<typeof beginSchema>,
): Promise<PlUploadTicket> {
  const parsed = beginSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: GENERIC };
  const { entryId, role, fileName, ext, size } = parsed.data;
  const rule = ROLE_RULES[role];
  if (!rule.exts.includes(ext) || size > rule.maxBytes) {
    return { ok: false, message: `Choose a file of type ${rule.accept}` };
  }

  const guard = await adminGuard();
  if (!guard.ok) return { ok: false, message: guard.message };
  const { supabase } = guard;

  /* Without the secret key no upload can be checked, so none could ever be
     saved: say so now, before the browser sends any bytes. */
  if (!attestationAvailable()) return { ok: false, message: GENERIC };

  /* Housekeeping first: open reservations older than a day can no longer
     finish (the resumable upload URL expires), staged uploads a day after
     they were checked, and orphaned objects a day old: release them and
     their bytes. */
  const { data: stale } = await supabase.rpc("admin_claim_stale_program_library_uploads");
  if (Array.isArray(stale)) await removeObjects(supabase, stale as string[]);

  const { data, error } = await supabase.rpc("admin_begin_program_library_upload", {
    p_entry_id: entryId,
    p_role: role,
    p_file_name: fileName,
    p_file_ext: ext,
    p_byte_size: size,
  });
  const row = (Array.isArray(data) ? data[0] : null) as
    | { upload_id: string; storage_path: string; content_type: string }
    | null;
  if (error || !row) {
    if (error?.code === "P0002") return { ok: false, message: MISSING };
    if (error?.code === "22023") return { ok: false, message: `Choose a file of type ${rule.accept}` };
    return { ok: false, message: GENERIC };
  }

  /* Never with upsert: the token may only create the object, not overwrite
     one. (Storage reads upsert from the token, not from the upload.) */
  const { data: signed, error: signErr } = await supabase.storage
    .from(BUCKET)
    .createSignedUploadUrl(row.storage_path);
  if (signErr || !signed?.token) {
    await supabase.rpc("admin_cancel_program_library_upload", { p_upload_id: row.upload_id });
    return { ok: false, message: GENERIC };
  }

  return {
    ok: true,
    uploadId: row.upload_id,
    bucket: BUCKET,
    objectName: row.storage_path,
    contentType: row.content_type,
    token: signed.token,
  };
}

const finishSchema = z.object({
  uploadId: uuid,
  objectName: z.string().regex(OBJECT_RE),
});

type Reserved = { path: string; role: PlFileRole; ext: string };

/* A pending upload's reserved path, role and extension (0038, restated in
   0039), or null when it is unknown, already sealed, saved or cancelled.
   Server-only: the editor gets no more than beginUploadAction already gave
   it. A sealed upload is not returned, so it can be neither renewed nor
   checked twice. */
async function reservedUpload(supabase: Supabase, uploadId: string): Promise<Reserved | null> {
  const { data, error } = await supabase.rpc("admin_get_program_library_upload", {
    p_upload_id: uploadId,
  });
  const row = (Array.isArray(data) ? data[0] : null) as
    | { storage_path: string; role: string; file_ext: string }
    | null;
  if (error || !row || !OBJECT_RE.test(row.storage_path)) return null;
  if (!(FILE_ROLES as readonly string[]).includes(row.role)) return null;
  return { path: row.storage_path, role: row.role as PlFileRole, ext: row.file_ext };
}

const renewSchema = z.object({ uploadId: uuid });

/* A fresh upload token for the SAME reserved path, for a long upload whose
   token ran out mid-way (round 1, finding 3). How long a token lives is a
   hosted Storage setting, so the editor asks whenever Storage refuses one;
   the bytes already sent stay for as long as the resumable upload URL lives.
   Returns null once the reservation is sealed, saved, cancelled or claimed;
   the editor then gives up. */
export async function renewUploadTokenAction(
  input: z.input<typeof renewSchema>,
): Promise<{ token: string } | null> {
  const parsed = renewSchema.safeParse(input);
  if (!parsed.success) return null;
  const guard = await adminGuard();
  if (!guard.ok) return null;
  const reserved = await reservedUpload(guard.supabase, parsed.data.uploadId);
  if (!reserved) return null;
  const { data, error } = await guard.supabase.storage
    .from(BUCKET)
    .createSignedUploadUrl(reserved.path);
  if (error || !data?.token) return null;
  return { token: data.token };
}

const HEAD_BYTES = 1024;
const HEAD_RETRY_MS = [0, 500, 1500];

/* Up to the first `limit` bytes of a response, then stop reading: even a
   server that ignored the Range header never sends a film through here. */
async function firstBytes(res: Response, limit: number): Promise<Uint8Array> {
  const out = new Uint8Array(limit);
  let have = 0;
  const reader = res.body?.getReader();
  if (!reader) return out.slice(0, 0);
  try {
    while (have < limit) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.length, limit - have);
      out.set(value.subarray(0, take), have);
      have += take;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out.slice(0, have);
}

/* The first kilobyte of the uploaded object, read back as the admin, with a
   short retry for a transient miss. Read between the seal and the accept,
   and the accept proves the object did not change in between (every write
   gives it a new version), so these are the sealed bytes. */
async function headBytes(supabase: Supabase, objectName: string): Promise<Uint8Array | null> {
  for (const delay of HEAD_RETRY_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(objectName, 60);
    if (error || !data?.signedUrl) continue;
    try {
      const res = await fetch(data.signedUrl, {
        headers: { Range: `bytes=0-${HEAD_BYTES - 1}` },
        cache: "no-store",
      });
      if (!res.ok) continue;
      const head = await firstBytes(res, HEAD_BYTES);
      if (head.length > 0) return head;
    } catch {
      /* try again */
    }
  }
  return null;
}

/* Check one finished upload and STAGE it. Nothing is registered here: the
   entry's save does that, in one transaction (see the contract above). */
export async function finishUploadAction(
  input: z.input<typeof finishSchema>,
): Promise<PlActionResult> {
  const parsed = finishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: GENERIC };
  const { uploadId, objectName } = parsed.data;

  const guard = await adminGuard();
  if (!guard.ok) return { ok: false, message: guard.message };
  const { supabase } = guard;

  /* The path, role and extension come from the reservation in the database,
     never from the browser: the bytes checked below are the bytes that get
     registered, and only paths the database returns are ever deleted (PL1
     review round 1, finding 2). */
  const reserved = await reservedUpload(supabase, uploadId);
  if (!reserved) return { ok: false, message: UPLOAD_FAILED };
  const { path, role, ext } = reserved;

  const abandon = async (message: string, field: PlFileRole = role): Promise<PlActionResult> => {
    const { data: cancelled } = await supabase.rpc("admin_cancel_program_library_upload", {
      p_upload_id: uploadId,
    });
    await removeObjects(supabase, [typeof cancelled === "string" ? cancelled : null]);
    return { ok: false, message, field };
  };

  /* A browser that names another object is out of step with its own upload:
     release the reservation, and touch nothing else. */
  if (objectName !== path) return abandon(UPLOAD_FAILED);

  /* 1. Seal (service-only): the object is at the reserved path with the
        reserved size; its id and version are recorded, and no admin session
        may write that path again.
     2. The sealed bytes really are the format their extension claims.
     3. Accept (service-only): the object is still the one that was sealed.
        Only an accepted upload can be saved, so a direct database call
        cannot register bytes this server never checked. */
  const attested = await attestUploadForCaller(uploadId, async (): Promise<PlSealedCheck> => {
    const head = await headBytes(supabase, path);
    if (!head) return "unreadable";
    return bytesMatchExtension(ext, head) ? "ok" : "mismatch";
  });
  if (!attested.ok) {
    return abandon(
      attested.reason !== "mismatch"
        ? UPLOAD_FAILED
        : role === "cover"
          ? "Use a JPG, PNG or WebP under 8 MB."
          : `That file is not a real ${ext.toUpperCase()} file. Please check it and choose it again.`,
    );
  }

  /* Staged, not registered: nothing a member can see has changed. */
  return { ok: true, message: null };
}

const remainingSchema = z.object({ uploadIds: z.array(uuid).max(4) });

/* After a save whose answer never arrived: which of the uploads it carried
   are still only staged? The save registers all of them or none, so "none"
   means it went through and "all" means it did not. */
export async function remainingUploadsAction(
  input: z.input<typeof remainingSchema>,
): Promise<{ ok: true; remaining: string[] } | { ok: false }> {
  const parsed = remainingSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  const guard = await adminGuard();
  if (!guard.ok) return { ok: false };
  const { data, error } = await guard.supabase.rpc("admin_remaining_program_library_uploads", {
    p_upload_ids: parsed.data.uploadIds,
  });
  if (error || !Array.isArray(data)) return { ok: false };
  return {
    ok: true,
    remaining: (data as unknown[]).filter((v): v is string => typeof v === "string"),
  };
}

const cancelSchema = z.object({ uploadId: uuid });

export async function cancelUploadAction(
  input: z.input<typeof cancelSchema>,
): Promise<PlActionResult> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: GENERIC };
  const guard = await adminGuard();
  if (!guard.ok) return { ok: false, message: guard.message };
  const { data: path } = await guard.supabase.rpc("admin_cancel_program_library_upload", {
    p_upload_id: parsed.data.uploadId,
  });
  await removeObjects(guard.supabase, [typeof path === "string" ? path : null]);
  return { ok: true, message: null };
}
