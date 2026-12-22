import "@/styles/program-library.css";

/* /admin/content/program-library/** (PL1-J/K). Loads the Program Library
   stylesheet; renders nothing and gates nothing of its own. The admin layout
   is the session + is_admin() gate, and EVERY page under here repeats
   `if (!(await isProgramLibraryAdmin())) notFound()` as its first statement,
   because a parent layout's redirect does not stop a child segment streaming
   (see src/app/admin/content/page.tsx). That gate asks what the admin
   layout's does since 0039 (is_admin() = roster AND approved, D-PL1-d), stated
   in full so the library stays approval-gated even if is_admin() were ever
   reverted: an account on the roster that is pending or declined gets a 404. */

export default function ProgramLibraryAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
