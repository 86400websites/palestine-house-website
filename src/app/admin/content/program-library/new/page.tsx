import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isProgramLibraryAdmin } from "@/lib/program-library/admin-gate";
import { getAdminCategories } from "@/lib/program-library/data";
import { isCollection } from "@/lib/program-library/collections";
import { PlEditor } from "@/components/program-library/pl-editor";

/* /admin/content/program-library/new?collection=… — add an entry (PL1-K).
   Gate first (an admin AND approved: isProgramLibraryAdmin), then an unknown
   collection is a 404. */

export const metadata: Metadata = { title: "Program Library" };

type Search = { searchParams: Promise<{ collection?: string }> };

export default async function ProgramLibraryNewPage({ searchParams }: Search) {
  if (!(await isProgramLibraryAdmin())) notFound();

  const { collection } = await searchParams;
  if (!isCollection(collection)) notFound();

  const categories = await getAdminCategories();
  return <PlEditor collection={collection} entry={null} categories={categories} />;
}
