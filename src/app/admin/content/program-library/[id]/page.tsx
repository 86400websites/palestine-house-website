import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isProgramLibraryAdmin } from "@/lib/program-library/admin-gate";
import { getAdminCategories, getAdminEntry } from "@/lib/program-library/data";
import { isUuid } from "@/lib/program-library/file-access";
import { PlEditor } from "@/components/program-library/pl-editor";

/* /admin/content/program-library/{id} — edit an entry (PL1-K).
   Gate first (an admin AND approved); then the entry is read through
   admin_get_program_library_entry(), gated the same way in the database. An unknown id is a 404. ?publish=1 comes
   from "Publish" on the list for an entry that is not ready: the editor opens
   on what is missing. */

export const metadata: Metadata = { title: "Program Library" };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ publish?: string }>;
};

export default async function ProgramLibraryEditPage({ params, searchParams }: Props) {
  if (!(await isProgramLibraryAdmin())) notFound();

  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [entry, categories, sp] = await Promise.all([
    getAdminEntry(id),
    getAdminCategories(),
    searchParams,
  ]);
  if (!entry) notFound();

  return (
    <PlEditor
      key={entry.id}
      collection={entry.collection}
      entry={entry}
      categories={categories}
      checkPublish={sp.publish === "1"}
    />
  );
}
