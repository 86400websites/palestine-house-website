import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { contactsForCaller } from "./privileged";
import { isCollection, type PlCollection } from "./collections";
import { isFileRole } from "./files";
import type {
  PlAdminEntry,
  PlAdminFile,
  PlAdminRow,
  PlCategory,
  PlEntry,
} from "./types";
import { validHttpsUrl } from "./validation";

/* Program Library reads (PL1). Same posture as lib/workspace-v2/content.ts:
   "server-only" so an accidental client import is a build error, React-cached
   per request (never across requests or users), and never throwing — every
   read fails closed to an empty result.

   Every read runs as the CALLER through their own session client. The RPCs
   are the gate (0037): get_program_library_entries() returns rows only to an
   approved account and only for visible entries; the admin_* reads return
   rows only to an admin. The pages check approval/admin themselves BEFORE
   calling these, so a gate is never only the database's. */

type EntryRow = {
  id: string;
  collection: string;
  title: string;
  category: string | null;
  creator: string | null;
  description: string | null;
  notes: string | null;
  languages: string | null;
  city: string | null;
  duration_minutes: number | null;
  panels: number | null;
  space_needed: string | null;
  email: string | null;
  mobile: string | null;
  instagram_url: string | null;
  facebook_url: string | null;
  youtube_url: string | null;
  website_url: string | null;
  source: string | null;
  external_url: string | null;
  file_ext: string | null;
  cover_file_id: string | null;
  promo_ext: string | null;
};

/* A link is offered only when it is still a well-formed HTTPS URL. The
   database already enforces the shape; this keeps a member from ever being
   handed anything else if a future change loosened it. */
function safeLink(value: string | null): string | null {
  return value && validHttpsUrl(value) ? value.trim() : null;
}

function source(value: string | null): "upload" | "link" | null {
  return value === "upload" || value === "link" ? value : null;
}

export function coverUrlFor(entryId: string, coverFileId: string | null): string | null {
  return coverFileId
    ? `/api/program-library/media/${entryId}/cover?v=${coverFileId.slice(0, 8)}`
    : null;
}

function fileUrl(entryId: string, role: string): string {
  return `/api/program-library/file/${entryId}/${role}`;
}

function toEntry(row: EntryRow): PlEntry | null {
  if (!isCollection(row.collection)) return null;
  const collection = row.collection;
  const src = source(row.source);
  const primaryRole =
    collection === "films" ? "film" : collection === "exhibitions" ? "exhibition" : null;
  const hasPrimary = Boolean(primaryRole && src === "upload" && row.file_ext);

  return {
    id: row.id,
    collection,
    title: row.title,
    category: row.category,
    creator: row.creator,
    description: row.description,
    notes: row.notes,
    languages: row.languages,
    city: row.city,
    durationMinutes: row.duration_minutes,
    panels: row.panels,
    spaceNeeded: row.space_needed,
    email: row.email,
    mobile: row.mobile,
    instagramUrl: safeLink(row.instagram_url),
    facebookUrl: safeLink(row.facebook_url),
    youtubeUrl: safeLink(row.youtube_url),
    websiteUrl: safeLink(row.website_url),
    source: src,
    externalUrl: src === "link" ? safeLink(row.external_url) : null,
    fileExt: hasPrimary ? row.file_ext : null,
    coverUrl: coverUrlFor(row.id, row.cover_file_id),
    fileUrl: hasPrimary && primaryRole ? fileUrl(row.id, primaryRole) : null,
    previewUrl:
      hasPrimary && collection === "exhibitions" && row.file_ext === "pdf"
        ? `${fileUrl(row.id, "exhibition")}?view=1`
        : null,
    promoUrl: row.promo_ext ? fileUrl(row.id, "promo") : null,
    promoExt: row.promo_ext,
  };
}

export type PlLibraryRead = { ok: true; entries: PlEntry[] } | { ok: false };

/* Every visible entry, all five collections. The library is a curated
   collection (tens to low hundreds of rows), so one read serves the home
   search and every collection page. ok:false is a FAILED read (shown as the
   retry state), distinct from an empty library. */
export const getLibraryEntries = cache(async (): Promise<PlLibraryRead> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_program_library_entries");
    if (error || !Array.isArray(data)) return { ok: false };
    const rows = data as EntryRow[];
    /* Since 0050 the listing carries no email or mobile: they are read by the
       server for this caller. Before 0050 the listing still has them and the
       other function does not exist, so either order of deploy works. */
    const contacts = rows.some((r) => r.email || r.mobile) ? null : await contactsForCaller();
    const entries = rows
      .map((r) => toEntry({ ...r, ...contacts?.get(r.id) }))
      .filter((e): e is PlEntry => e !== null);
    return { ok: true, entries };
  } catch {
    return { ok: false };
  }
});

/* ------------------------------------------------------------------ admin */

type AdminRow = {
  id: string;
  collection: string;
  title: string;
  category: string | null;
  creator: string | null;
  city: string | null;
  duration_minutes: number | null;
  panels: number | null;
  source: string | null;
  is_published: boolean;
  publish_issue: string | null;
  cover_file_id: string | null;
  updated_at: string;
};

export const getAdminRows = cache(async (): Promise<PlAdminRow[] | null> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_list_program_library");
    if (error || !Array.isArray(data)) return null;
    return (data as AdminRow[]).flatMap((r) =>
      isCollection(r.collection)
        ? [
            {
              id: r.id,
              collection: r.collection,
              title: r.title,
              category: r.category,
              creator: r.creator,
              city: r.city,
              durationMinutes: r.duration_minutes,
              panels: r.panels,
              source: source(r.source),
              isPublished: r.is_published,
              publishIssue: r.publish_issue,
              coverUrl: coverUrlFor(r.id, r.cover_file_id),
              updatedAt: r.updated_at,
            },
          ]
        : [],
    );
  } catch {
    return null;
  }
});

export const getAdminCategories = cache(async (): Promise<PlCategory[]> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_list_program_library_categories");
    if (error || !Array.isArray(data)) return [];
    return (data as { id: string; collection: string; name: string }[]).flatMap((c) =>
      isCollection(c.collection) ? [{ id: c.id, collection: c.collection, name: c.name }] : [],
    );
  } catch {
    return [];
  }
});

type AdminEntryRow = EntryRow & {
  is_published: boolean;
  updated_at: string;
  files: { id: string; role: string; name: string; ext: string; size: number }[];
};

const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));

export async function getAdminEntry(id: string): Promise<PlAdminEntry | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_get_program_library_entry", { p_id: id });
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const r = data[0] as AdminEntryRow;
    if (!isCollection(r.collection)) return null;
    const files: PlAdminFile[] = (Array.isArray(r.files) ? r.files : []).flatMap((f) =>
      isFileRole(f.role)
        ? [{ id: f.id, role: f.role, name: f.name, ext: f.ext, size: Number(f.size) }]
        : [],
    );
    return {
      id: r.id,
      collection: r.collection as PlCollection,
      isPublished: r.is_published,
      updatedAt: r.updated_at,
      files,
      values: {
        title: str(r.title),
        category: str(r.category),
        creator: str(r.creator),
        description: str(r.description),
        notes: str(r.notes),
        languages: str(r.languages),
        city: str(r.city),
        durationMinutes: str(r.duration_minutes),
        panels: str(r.panels),
        spaceNeeded: str(r.space_needed),
        email: str(r.email),
        mobile: str(r.mobile),
        instagramUrl: str(r.instagram_url),
        facebookUrl: str(r.facebook_url),
        youtubeUrl: str(r.youtube_url),
        websiteUrl: str(r.website_url),
        source: r.source === "link" ? "link" : "upload",
        externalUrl: str(r.external_url),
      },
    };
  } catch {
    return null;
  }
}
