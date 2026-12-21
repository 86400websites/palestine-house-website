import "@/styles/program-library.css";

/* /admin/content/program-library/** (PL1-J/K). Loads the Program Library
   stylesheet; renders nothing and gates nothing of its own. The admin layout
   is the session + is_admin() gate, and EVERY page under here repeats
   `if (!(await isProgramLibraryAdmin())) notFound()` as its first statement,
   because a parent layout's redirect does not stop a child segment streaming
   (see src/app/admin/content/page.tsx). That gate is stricter than the admin
   layout's: an admin AND an approved account (PL1 review round 2, finding 1),
   so an account on the admin roster that is pending or declined gets a 404
   here. */

export default function ProgramLibraryAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
