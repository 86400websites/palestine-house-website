import type { PlCollection } from "./collections";

/* Program Library files (PL1) — the rules every layer shares.

   A file has a ROLE: the cover photo, the optional promo guide, the film
   itself, or the exhibition package. The editor checks these first so the
   admin hears about a wrong file immediately; the server action checks them
   again, and migration 0037 restates the formats and ceilings in
   admin_begin_program_library_upload(). Keep the three in step.

   Ceilings. These are what the APPLICATION allows, not a promise: the
   project's global Supabase Storage limit applies on top (Free plan 50 MB per
   file; Pro up to 500 GB, set in Dashboard → Storage → Settings), and the
   smaller of the two wins. The editor states the real limit in its error when
   Storage refuses a file, rather than promising an unlimited upload. */

export type PlFileRole = "cover" | "promo" | "film" | "exhibition";

export const FILE_ROLES: readonly PlFileRole[] = [
  "cover",
  "promo",
  "film",
  "exhibition",
];

export function isFileRole(value: unknown): value is PlFileRole {
  return (
    typeof value === "string" &&
    (FILE_ROLES as readonly string[]).includes(value)
  );
}

type RoleRule = {
  exts: readonly string[];
  accept: string;
  maxBytes: number;
  /* The approved label and format hint on the editor's file row. */
  label: string;
  hint: string;
};

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const ROLE_RULES: Record<PlFileRole, RoleRule> = {
  cover: {
    exts: ["jpg", "png", "webp"],
    accept: ".png,.jpg,.jpeg,.webp",
    /* The approved message says "under 8 MB"; 8,000,000 bytes, as the
       prototype measured it. */
    maxBytes: 8_000_000,
    label: "Cover photo (optional)",
    hint: "JPG, PNG or WebP",
  },
  promo: {
    exts: ["docx", "pdf"],
    accept: ".docx,.pdf",
    maxBytes: 50 * MB,
    label: "Promo guide (optional)",
    hint: "Word or PDF",
  },
  film: {
    exts: ["mp4", "webm", "mov"],
    accept: ".mp4,.webm,.mov",
    maxBytes: 50 * GB,
    label: "Film file",
    hint: "MP4, WebM or MOV",
  },
  exhibition: {
    exts: ["pdf", "zip"],
    accept: ".pdf,.zip",
    maxBytes: 2 * GB,
    label: "Exhibition file",
    hint: "PDF or ZIP",
  },
};

/* Which roles a collection may hold. */
export function rolesFor(collection: PlCollection): PlFileRole[] {
  if (collection === "films") return ["cover", "film", "promo"];
  if (collection === "exhibitions") return ["cover", "exhibition", "promo"];
  return ["cover"];
}

export const CONTENT_TYPE: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

/* The extension of a file name, normalised: lower case, trimmed (a trailing
   space in a Windows/OneDrive name would otherwise read "pdf "), and .jpeg
   folded into jpg. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase().trim();
  return ext === "jpeg" ? "jpg" : ext;
}

export function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.max(0.1, bytes / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/* The approved messages for a file that cannot be used (prototype wording). */
export function fileProblem(role: PlFileRole, file: File): string | null {
  const rule = ROLE_RULES[role];
  const ext = extensionOf(file.name);
  if (role === "cover") {
    if (!rule.exts.includes(ext) || file.size === 0 || file.size > rule.maxBytes) {
      return "Use a JPG, PNG or WebP under 8 MB.";
    }
    return null;
  }
  if (role === "film") {
    if (!rule.exts.includes(ext) || file.size === 0) {
      return "Select a non-empty MP4, WebM or MOV video.";
    }
  } else if (role === "exhibition") {
    if (!rule.exts.includes(ext) || file.size === 0) {
      return "Choose a non-empty PDF or ZIP file.";
    }
  } else if (!rule.exts.includes(ext) || file.size === 0) {
    return `Choose a file of type ${rule.accept}`;
  }
  if (file.size > rule.maxBytes) {
    return `That file is larger than ${formatBytes(rule.maxBytes)}. Please choose a smaller file.`;
  }
  return null;
}

/* Content check on the first bytes of an uploaded object, run by the server
   before a file is registered. A name can say anything; the bytes cannot. */
function startsWith(bytes: Uint8Array, sig: number[], at = 0): boolean {
  if (bytes.length < at + sig.length) return false;
  return sig.every((b, i) => bytes[at + i] === b);
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.slice(from, to));
}

export function bytesMatchExtension(ext: string, bytes: Uint8Array): boolean {
  switch (ext) {
    case "jpg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "webp":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
    case "pdf":
      /* The header may follow a few bytes of junk; readers accept it within
         the first kilobyte. */
      return ascii(bytes, 0, Math.min(bytes.length, 1024)).includes("%PDF-");
    case "zip":
    case "docx":
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
    case "webm":
      return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case "mp4":
    case "mov": {
      const box = ascii(bytes, 4, 8);
      return ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(box);
    }
    default:
      return false;
  }
}

/* A download name a browser will accept: the stored name's stem, reduced to
   safe characters, with the stored extension. */
export function safeDownloadName(name: string, ext: string): string {
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 _-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${stem || "download"}.${ext}`;
}
