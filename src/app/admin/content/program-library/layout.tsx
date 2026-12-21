import "@/styles/program-library.css";

/* /admin/content/program-library/** (PL1-J/K). Loads the Program Library
   stylesheet; renders nothing and gates nothing of its own. The admin layout
   is the session + is_admin() gate, and EVERY page under here repeats
   `if (!(await isAdmin())) notFound()` as its first statement, because a
   parent layout's redirect does not stop a child segment streaming
   (see src/app/admin/content/page.tsx). */

export default function ProgramLibraryAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
