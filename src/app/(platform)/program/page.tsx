import type { Metadata } from "next";
import { getMyProfile } from "@/lib/auth/profile";
import {
  PwSectionPending,
  sectionMetadata,
} from "@/components/workspace-v2/pw-section-page";
import { PwHero } from "@/components/workspace-v2/pw-hero";
import { PlLanding } from "@/components/program-library/pl-landing";

/* /program — the Program landing (PL1-B).

   Until PL1 this route was the Program toolkit itself. It is now the section's
   front door with two ways in: Guides & Templates (the toolkit, moved
   unchanged to /program/guides) and the Program Library. The hero is the same
   CMS-managed Program hero as before, so the owner's heading, intro and photo
   at /admin/content/pages still apply here.

   Gate: the page's own is_approved check, before any JSX. A pending or
   declined account sees the shared pending notice and nothing else. Old
   /program#topic-… links are forwarded by PlHashForward inside the landing. */

export async function generateMetadata(): Promise<Metadata> {
  return sectionMetadata("program");
}

export default async function ProgramPage() {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwSectionPending />;

  return (
    <>
      <PwHero page="program" />
      <PlLanding />
    </>
  );
}
