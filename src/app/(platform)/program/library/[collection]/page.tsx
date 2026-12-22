import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getMyProfile } from "@/lib/auth/profile";
import { PwSectionPending } from "@/components/workspace-v2/pw-section-page";
import { getLibraryEntries } from "@/lib/program-library/data";
import {
  COLLECTION_META,
  isCollection,
  LIBRARY_COPY,
} from "@/lib/program-library/collections";
import { PlBreadcrumb } from "@/components/program-library/pl-breadcrumb";
import { PlCollectionView } from "@/components/program-library/pl-collection-view";

/* /program/library/{films|exhibitions|artists|speakers|others} (PL1-E…I).

   Gate first, exactly as the library home: approval is checked before the
   collection is even looked at, so a pending account's response (HTML, RSC,
   title) renders nothing of the library and is the same for every slug.
   Then an unknown collection is a 404. The static UI labels compiled into
   the route's client JS under /_next/static are public assets, as in any
   Next.js app; no entry, category or file ever is (review round 3). */

type Params = { params: Promise<{ collection: string }> };

/* The tab title is gated too (review round 3, finding 4): before approval it
   is the site default for every slug, so the title cannot say whether the
   library or a collection exists. getMyProfile is cached per request. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return {};
  const { collection } = await params;
  return {
    title: isCollection(collection) ? COLLECTION_META[collection].name : LIBRARY_COPY.name,
  };
}

export default async function ProgramLibraryCollectionPage({ params }: Params) {
  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwSectionPending />;

  const { collection } = await params;
  if (!isCollection(collection)) notFound();

  const read = await getLibraryEntries();
  const meta = COLLECTION_META[collection];

  return (
    <div className="pl pl-page">
      <div className="pl-wrap">
        <PlBreadcrumb
          items={[
            { label: "Program", href: "/program" },
            { label: LIBRARY_COPY.name, href: "/program/library" },
            { label: meta.name },
          ]}
        />
        <PlCollectionView
          key={collection}
          collection={collection}
          entries={read.ok ? read.entries : null}
        />
      </div>
    </div>
  );
}
