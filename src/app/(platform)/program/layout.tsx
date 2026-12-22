import "@/styles/program-library.css";

/* /program/** (PL1). Loads the Program Library stylesheet for the Program
   section only. It renders NO wrapper on purpose: the platform header turns
   transparent only when the page's hero is the first child of <main>
   (workspace-v2.css), so a wrapping element here would change the header on
   /program and on Guides & Templates. Each library component carries the .pl
   scope class itself instead.

   It gates nothing: the (platform) layout is the session gate, and every page
   under here runs its own approval check before any data read or JSX. */

export default function ProgramLayout({ children }: { children: React.ReactNode }) {
  return children;
}
