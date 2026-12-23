import type { Metadata } from "next";
import { getMyProfile } from "@/lib/auth/profile";
import {
  PwSectionShell,
  PwSectionPending,
} from "@/components/workspace-v2/pw-section-page";
import { PwSectionExplorer } from "@/components/workspace-v2/pw-section-explorer";
import { getSectionContent } from "@/lib/workspace-v2/content";
import { PROGRAM_LANDING } from "@/lib/program-library/collections";

/* /program/guides — Guides & Templates (PL1-B).

   This is the Program section exactly as /program rendered it before PL1: the
   CMS-managed hero, then the explorer with the six focus areas, their
   summaries, Watch Video, the Simple Guide card, templates and shared
   resources. Nothing was rewritten — the body below is the old /program page
   moved one segment down, because /program is now the two-card landing.

   Gating as before: the page's own is_approved check, before any data read or
   JSX, then the RPC's own gate. A pending or declined account gets the shared
   pending notice. Deep links: /program/guides#topic-<slug> is handled by the
   explorer itself, and the landing forwards the older /program#topic-<slug>
   links here. */

export const metadata: Metadata = { title: PROGRAM_LANDING.guides.title };

export default async function ProgramGuidesPage() {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwSectionPending />;

  const groups = await getSectionContent("program");

  return (
    <PwSectionShell page="program">
      {groups.length > 0 ? (
        <PwSectionExplorer section="program" groups={groups} />
      ) : null}
    </PwSectionShell>
  );
}
