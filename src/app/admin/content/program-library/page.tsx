import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isProgramLibraryAdmin } from "@/lib/program-library/admin-gate";
import { getAdminRows } from "@/lib/program-library/data";
import { isCollection } from "@/lib/program-library/collections";
import { PlAdminList } from "@/components/program-library/pl-admin-list";
import { isSavedKind } from "@/lib/program-library/saved";

/* /admin/content/program-library — manage the library (PL1-J).
   Gate first: notFound() throws before any data read or JSX. The rows come
   from admin_list_program_library(), which is gated again in the database
   (program_library_is_admin(): an admin AND approved, 0039) and is the only
   read that returns drafts. */

export const metadata: Metadata = { title: "Program Library" };

type Search = { searchParams: Promise<{ collection?: string; saved?: string }> };

export default async function ProgramLibraryAdminPage({ searchParams }: Search) {
  if (!(await isProgramLibraryAdmin())) notFound();

  const sp = await searchParams;
  const rows = await getAdminRows();

  return (
    <PlAdminList
      rows={rows}
      initialCollection={isCollection(sp.collection) ? sp.collection : "films"}
      saved={isSavedKind(sp.saved) ? sp.saved : null}
    />
  );
}
