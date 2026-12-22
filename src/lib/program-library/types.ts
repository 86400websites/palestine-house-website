import type { PlCollection } from "./collections";
import type { PlFileRole } from "./files";

/* Program Library shapes that cross the server/client boundary (PL1).
   Client-safe on purpose: nothing here is a storage path, a bucket name or an
   uploader id. Files are reached only through the gated same-origin routes
   under /api/program-library, which re-check approval and publication on
   every request. */

/* One PUBLISHED entry as an approved member receives it. */
export type PlEntry = {
  id: string;
  collection: PlCollection;
  title: string;
  category: string | null;
  creator: string | null;
  description: string | null;
  notes: string | null;
  languages: string | null;
  city: string | null;
  durationMinutes: number | null;
  panels: number | null;
  spaceNeeded: string | null;
  email: string | null;
  mobile: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  youtubeUrl: string | null;
  websiteUrl: string | null;
  source: "upload" | "link" | null;
  /* Film link or exhibition website — only when source is "link". */
  externalUrl: string | null;
  /* The uploaded film/exhibition's format ("pdf", "zip", "mp4"…), when the
     source is "upload". */
  fileExt: string | null;
  /* Same-origin, gated URLs. NULL when there is nothing to offer. */
  coverUrl: string | null;
  fileUrl: string | null;
  previewUrl: string | null;
  promoUrl: string | null;
  promoExt: string | null;
};

/* One row of the admin management table (drafts included). */
export type PlAdminRow = {
  id: string;
  collection: PlCollection;
  title: string;
  category: string | null;
  creator: string | null;
  city: string | null;
  durationMinutes: number | null;
  panels: number | null;
  source: "upload" | "link" | null;
  isPublished: boolean;
  /* Why it cannot be published yet (a stable code), or null. */
  publishIssue: string | null;
  coverUrl: string | null;
  updatedAt: string;
};

export type PlAdminFile = {
  id: string;
  role: PlFileRole;
  name: string;
  ext: string;
  size: number;
};

/* One entry, complete, for the editor. */
export type PlAdminEntry = {
  id: string;
  collection: PlCollection;
  isPublished: boolean;
  updatedAt: string;
  values: PlFormValues;
  files: PlAdminFile[];
};

export type PlCategory = {
  id: string;
  collection: PlCollection;
  name: string;
};

/* The editor's values — strings throughout, exactly as typed. */
export type PlFormValues = {
  title: string;
  category: string;
  creator: string;
  description: string;
  notes: string;
  languages: string;
  city: string;
  durationMinutes: string;
  panels: string;
  spaceNeeded: string;
  email: string;
  mobile: string;
  instagramUrl: string;
  facebookUrl: string;
  youtubeUrl: string;
  websiteUrl: string;
  source: "upload" | "link";
  externalUrl: string;
};

export type PlFieldKey = keyof PlFormValues;

export const EMPTY_VALUES: PlFormValues = {
  title: "",
  category: "",
  creator: "",
  description: "",
  notes: "",
  languages: "",
  city: "",
  durationMinutes: "",
  panels: "",
  spaceNeeded: "",
  email: "",
  mobile: "",
  instagramUrl: "",
  facebookUrl: "",
  youtubeUrl: "",
  websiteUrl: "",
  /* The prototype's default for a new film or exhibition is the file/upload
     option. */
  source: "upload",
  externalUrl: "",
};

export type PlActionResult = {
  ok: boolean;
  message: string | null;
  /* The field the message is about, so the editor can focus it. */
  field?: PlFieldKey | PlFileRole | "category";
  id?: string;
  /* "upload": the save refused a staged upload (no longer staged, or its
     object changed), so the editor starts those files again. */
  reason?: "upload";
};
