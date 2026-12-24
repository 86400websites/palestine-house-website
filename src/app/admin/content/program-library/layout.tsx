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

/* The library's saves are server actions and run under this segment. Each is a
   few short calls (files never pass through one), so one that takes a minute
   has hung: end it, and the editor hears an error instead of waiting for
   minutes (PL1-FIX-01). The calls around an upload have their own route. */
export const maxDuration = 60;

export default function ProgramLibraryAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
