import { COLLECTION_META } from "./collections";
import type { PlEntry } from "./types";

/* Member search (PL1), the prototype's rules: case-, accent- and Arabic-
   diacritic-insensitive; every word typed must appear somewhere in the entry
   (AND); links are not searched. It runs in the browser over the published
   entries the page already received, so it can never reach a draft. */

export function norm(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u064B-\u065F\u0300-\u036f]/g, "")
    .trim();
}

const TYPE_LABEL = { artists: "Artist", speakers: "Speaker", others: "Other contact" } as const;

export function contactTypeOf(entry: PlEntry): string | null {
  return entry.collection in TYPE_LABEL
    ? TYPE_LABEL[entry.collection as keyof typeof TYPE_LABEL]
    : null;
}

function haystack(entry: PlEntry): string {
  return norm(
    [
      entry.title,
      entry.description,
      entry.category,
      entry.languages,
      entry.creator,
      entry.mobile,
      entry.city,
      entry.notes,
      entry.spaceNeeded,
      COLLECTION_META[entry.collection].name,
      contactTypeOf(entry),
      entry.email,
    ]
      .filter(Boolean)
      .join(" "),
  );
}

export function matches(entry: PlEntry, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = haystack(entry);
  return words.every((w) => text.includes(w));
}

/* The categories a member can filter by: those of the entries they can see,
   de-duplicated case-insensitively and sorted. */
export function categoriesOf(entries: PlEntry[]): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) {
    if (e.category && !seen.has(norm(e.category))) seen.set(norm(e.category), e.category);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
