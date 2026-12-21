import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/auth/profile";
import { getAdminRows } from "@/lib/program-library/data";
import { isCollection } from "@/lib/program-library/collections";
import { PlAdminList } from "@/components/program-library/pl-admin-list";
import { isSavedKind } from "@/components/program-library/pl-flash";

/* /admin/content/program-library — manage the library (PL1-J).
   Gate first: notFound() throws before any data read or JSX. The rows come
   from admin_list_program_library(), which is is_admin()-gated again in the
   database and is the only read that returns drafts. */

export const metadata: Metadata = { title: "Program Library" };

type Search = { searchParams: Promise<{ collection?: string; saved?: string }> };

export default async function ProgramLibraryAdminPage({ searchParams }: Search) {
  if (!(await isAdmin())) notFound();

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
