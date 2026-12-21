"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { COLLECTIONS, type PlCollection } from "./collections";
import { bytesMatchExtension, FILE_ROLES, ROLE_RULES, type PlFileRole } from "./files";
import type { PlActionResult, PlFormValues } from "./types";
import { formatIssue, LIMITS, messageForPublishCode, publishIssue } from "./validation";

/* Program Library admin writes (PL1-J/K).

   POSTURE — the same as every other admin write in this repo:
     - the USER'S OWN session client, never a service key. Every action
       re-checks the session and is_admin() here, and every RPC re-checks
       is_admin() in the database (0037), so a non-admin fails closed twice.
     - zod validates every input before anything is sent anywhere; the shared
       validation.ts rules run next (the editor ran them too), and 0037's
       CHECK constraints are the backstop under both.
     - storage paths are COMPUTED IN THE DATABASE (admin_begin_…_upload) from
       the entry id, the role and a fresh uuid. The browser never proposes one.

   LARGE FILES never pass through this function. A film can be many gigabytes
   and a Vercel function body tops out near 4.5 MB, so the browser uploads
   straight to private Storage with a resumable (TUS) upload, authorised by a
   signed upload token this action mints for ONE reserved path. Storage's own
   insert policy (program_library_insert_admin) re-checks is_admin() and that
   the path was reserved. The admin's browser therefore learns the bucket and
   that one opaque path, as a resumable upload requires; a member's never does.

   THE REPLACEMENT CONTRACT ("never destroy a working file first"):
     1. reserve a NEW path (begin) — the current file is untouched;
     2. upload the bytes to it;
     3. check them (finish: the size the database reserved, and the first bytes
        match the format) — a bad file is removed and the current one stays;
     4. register it — ONE statement repoints the entry's file row;
     5. only THEN delete the old object. If that delete fails, the residue is
        unreferenced bytes that nothing can reach, never a broken download. */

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
type Guard = { ok: true; supabase: Supabase } | { ok: false; message: string };

async function adminGuard(): Promise<Guard> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: EXPIRED };
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (isAdmin !== true) return { ok: false, message: GENERIC };
  return { ok: true, supabase };
}

function revalidateLibrary() {
  for (const path of LIBRARY_PATHS) revalidatePath(path, "layout");
}

/* Best effort: a failed delete leaves unreferenced, unreachable bytes. */
async function removeObjects(supabase: Supabase, paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => typeof p === "string" && OBJECT_RE.test(p));
  if (list.length === 0) return;
  try {
    await supabase.storage.from(BUCKET).remove(list);
  } catch {
    /* inert residue; see the contract above */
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
  const { id, collection, values, status, remove } = parsed.data;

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

  /* Housekeeping first: reservations older than a day can no longer finish
     (the resumable upload URL expires), so release them and their bytes. */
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

/* A pending upload's reserved path, role and extension (0038), or null when
   it is unknown, already finished or cancelled. Server-only: the editor gets
   no more than beginUploadAction already gave it. */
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
   2-hour token ran out mid-way (finding 3). The resumable upload itself
   lasts 24 hours, so the bytes already sent are kept. Returns null when the
   reservation is gone; the editor then gives up as before. */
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

/* The first kilobyte of the uploaded object, read back as the admin. */
async function headBytes(supabase: Supabase, objectName: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(objectName, 60);
  if (error || !data?.signedUrl) return null;
  try {
    const res = await fetch(data.signedUrl, {
      headers: { Range: "bytes=0-1023" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.slice(0, 1024);
  } catch {
    return null;
  }
}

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

  const head = await headBytes(supabase, path);
  if (!head) return abandon(UPLOAD_FAILED);
  if (!bytesMatchExtension(ext, head)) {
    return abandon(
      role === "cover"
        ? "Use a JPG, PNG or WebP under 8 MB."
        : `That file is not a real ${ext.toUpperCase()} file. Please check it and choose it again.`,
    );
  }

  const { data, error } = await supabase.rpc("admin_finish_program_library_upload", {
    p_upload_id: uploadId,
  });
  const row = (Array.isArray(data) ? data[0] : null) as
    | { old_path: string | null; storage_path: string }
    | null;
  if (error || !row) {
    if (error?.code === "P0002") return { ok: false, message: UPLOAD_FAILED, field: role };
    return abandon(UPLOAD_FAILED);
  }

  /* Registered: the entry now points at the new file. Only now is the old
     object deleted. */
  if (row.old_path && row.old_path !== row.storage_path) {
    await removeObjects(supabase, [row.old_path]);
  }
  revalidateLibrary();
  return { ok: true, message: null };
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
