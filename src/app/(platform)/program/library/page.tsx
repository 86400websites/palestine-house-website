import type { Metadata } from "next";
import { getMyProfile } from "@/lib/auth/profile";
import { PwSectionPending } from "@/components/workspace-v2/pw-section-page";
import { getLibraryEntries } from "@/lib/program-library/data";
import { LIBRARY_COPY } from "@/lib/program-library/collections";
import { PlBreadcrumb } from "@/components/program-library/pl-breadcrumb";
import { PlLibraryHome } from "@/components/program-library/pl-library-home";

/* /program/library — the Program Library home (PL1-D).

   Gate first, before any data read or JSX (a gate is a throw/return, not an
   await): a pending or declined account gets the shared pending notice and
   the library is never read. The read itself is gated again in the database
   (get_program_library_entries returns rows only to an approved account, and
   only published, visible entries). */

/* The tab title is gated too (review round 3, finding 4): the site default
   until the account is approved. getMyProfile is cached per request. */
export async function generateMetadata(): Promise<Metadata> {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return {};
  return { title: LIBRARY_COPY.name };
}

export default async function ProgramLibraryPage() {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwSectionPending />;

  const read = await getLibraryEntries();

  return (
    <div className="pl pl-page">
      <div className="pl-wrap">
        <PlBreadcrumb items={[{ label: "Program", href: "/program" }, { label: LIBRARY_COPY.name }]} />
        <PlLibraryHome entries={read.ok ? read.entries : null} />
      </div>
    </div>
  );
}
