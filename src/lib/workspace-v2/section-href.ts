import type { PwSectionSlug } from "./types";

/* Where a toolkit section's focus areas live (PL1).

   Three sections render their explorer at /{section}. Program is the
   exception since PL1: /program is now a two-card landing (Guides & Templates ·
   Program Library), and its focus areas moved, unchanged, to /program/guides.

   Every in-app link that targets a focus area (the search index, the guide
   reader's back links) is built from here, so it lands on the explorer
   directly. Links that still say /program#topic-<slug> — the ones baked into
   guide and card text in the database — are forwarded by the landing page,
   because a fragment never reaches the server. */
export function sectionExplorerHref(section: PwSectionSlug): string {
  return section === "program" ? "/program/guides" : `/${section}`;
}
