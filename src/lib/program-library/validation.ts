import { kindOf, type PlCollection } from "./collections";
import type { PlFieldKey, PlFormValues } from "./types";

/* Program Library validation (PL1) — one set of rules for the editor and the
   server action, in the prototype's order and with its exact messages. The
   database CHECKs in 0037 are the backstop under both.

   Two levels:
     formatIssue  — what must hold even for a DRAFT: a title, and any value
                    that WAS typed is well-formed (the database refuses a
                    malformed email or link whatever the status).
     publishIssue — formatIssue plus everything a member needs: a category, a
                    way to reach a contact, a director or source, and a film or
                    exhibition the member can actually get. */

export type PlIssue = { field: PlFieldKey | "film" | "exhibition"; message: string };

export const LIMITS = {
  title: 110,
  text: 110,
  url: 500,
  textarea: 900,
  category: 60,
} as const;

const NETWORKS = [
  { key: "instagramUrl", name: "Instagram", hosts: ["instagram.com"] },
  { key: "facebookUrl", name: "Facebook", hosts: ["facebook.com"] },
  { key: "youtubeUrl", name: "YouTube", hosts: ["youtube.com", "youtu.be"] },
  { key: "websiteUrl", name: "Website", hosts: null },
] as const;

const EMAIL_RE = /^[^\s@<>?,;:#%&]+@[^\s@<>?,;:#%&]+\.[^\s@<>?,;:#%&]+$/;
const MOBILE_RE = /^\+?[\d ().-]+$/;

/* HTTPS only, no credentials, a real host — and the same shape the database
   CHECK accepts. */
export function validHttpsUrl(value: string): URL | null {
  const raw = value.trim();
  if (!raw || raw.length > LIMITS.url || /\s/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) {
    return null;
  }
  if (!/^https:\/\/[^\s/?#@]+([/?#]\S*)?$/.test(raw)) return null;
  return url;
}

function hostIs(url: URL, hosts: readonly string[]): boolean {
  const host = url.hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

export function networkLinkOk(key: (typeof NETWORKS)[number]["key"], value: string): boolean {
  const url = validHttpsUrl(value);
  if (!url) return false;
  const net = NETWORKS.find((n) => n.key === key);
  return !net?.hosts || hostIs(url, net.hosts);
}

export function mobileOk(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return MOBILE_RE.test(value.trim()) && digits.length >= 7 && digits.length <= 15;
}

export function emailOk(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

function wholeNumberOk(value: string): boolean {
  if (!/^\d+$/.test(value.trim())) return false;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 9999;
}

const has = (v: string) => v.trim().length > 0;

export function formatIssue(collection: PlCollection, v: PlFormValues): PlIssue | null {
  const kind = kindOf(collection);

  if (kind === "film" && has(v.durationMinutes) && !wholeNumberOk(v.durationMinutes)) {
    return { field: "durationMinutes", message: "Enter a whole number from 1 to 9999." };
  }
  if (kind === "exhibition" && v.source === "upload" && has(v.panels) && !wholeNumberOk(v.panels)) {
    return { field: "panels", message: "Enter a whole number from 1 to 9999." };
  }
  if (!has(v.title)) {
    return { field: "title", message: "Enter a name or title first." };
  }
  if (kind === "contact") {
    for (const net of NETWORKS) {
      const value = v[net.key];
      if (has(value) && !networkLinkOk(net.key, value)) {
        return { field: net.key, message: `Enter a valid HTTPS link for ${net.name}` };
      }
    }
    if (has(v.email) && !emailOk(v.email)) {
      return { field: "email", message: "Enter a valid contact email." };
    }
    if (has(v.mobile) && !mobileOk(v.mobile)) {
      return { field: "mobile", message: "Enter a mobile number with 7 to 15 digits." };
    }
  } else if (v.source === "link" && has(v.externalUrl) && !validHttpsUrl(v.externalUrl)) {
    return kind === "film"
      ? { field: "externalUrl", message: "Enter a full HTTPS film link." }
      : { field: "externalUrl", message: "Add the HTTPS link to the exhibition." };
  }
  return null;
}

/* hasFile: whether the film/exhibition file is attached (already registered,
   or chosen and about to upload). The server passes undefined and lets the
   database decide, because only it knows which files are registered. */
export function publishIssue(
  collection: PlCollection,
  v: PlFormValues,
  hasFile?: boolean,
): PlIssue | null {
  const format = formatIssue(collection, v);
  if (format) return format;
  const kind = kindOf(collection);

  if (!has(v.category)) {
    if (kind === "film") return { field: "category", message: "Add a film genre." };
    if (kind === "exhibition") return { field: "category", message: "Add an exhibition theme." };
    return { field: "category", message: "Choose a category or add a new one." };
  }

  if (kind === "contact") {
    const reachable =
      has(v.email) || has(v.mobile) || NETWORKS.some((n) => has(v[n.key]));
    if (!reachable) {
      return { field: "email", message: "Add an email, phone number or online link." };
    }
    return null;
  }

  if (!has(v.creator)) {
    return { field: "creator", message: "Enter the name of the creator or source." };
  }

  if (kind === "exhibition") {
    if (v.source === "link") {
      if (!validHttpsUrl(v.externalUrl)) {
        return { field: "externalUrl", message: "Add the HTTPS link to the exhibition." };
      }
    } else if (hasFile === false) {
      return {
        field: "exhibition",
        message: "Choose a print-ready PDF or a ZIP containing the exhibition files.",
      };
    }
    return null;
  }

  if (v.source === "link") {
    if (!validHttpsUrl(v.externalUrl)) {
      return { field: "externalUrl", message: "Enter a full HTTPS film link." };
    }
  } else if (hasFile === false) {
    return { field: "film", message: "Choose the full film file before publishing." };
  }
  return null;
}

/* The database's "not ready: <code>" refusals, in the same sentences. */
export function messageForPublishCode(collection: PlCollection, code: string): PlIssue {
  const kind = kindOf(collection);
  switch (code) {
    case "category":
      return kind === "film"
        ? { field: "category", message: "Add a film genre." }
        : kind === "exhibition"
          ? { field: "category", message: "Add an exhibition theme." }
          : { field: "category", message: "Choose a category or add a new one." };
    case "contact":
      return { field: "email", message: "Add an email, phone number or online link." };
    case "creator":
      return { field: "creator", message: "Enter the name of the creator or source." };
    case "link":
      return kind === "film"
        ? { field: "externalUrl", message: "Enter a full HTTPS film link." }
        : { field: "externalUrl", message: "Add the HTTPS link to the exhibition." };
    case "file":
      return kind === "film"
        ? { field: "film", message: "Choose the full film file before publishing." }
        : {
            field: "exhibition",
            message: "Choose a print-ready PDF or a ZIP containing the exhibition files.",
          };
    default:
      return { field: "title", message: "Something went wrong. Please try again." };
  }
}
