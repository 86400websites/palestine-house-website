"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/* Chooses the chrome by route. Public marketing/auth routes keep the locked
   site header + footer; gated routes bring their OWN shell (the (platform)
   group's PwShell / the admin top bar), so here they render bare children.
   Without this, a gated page would render the public header+footer AND its own
   shell — double chrome, plus the public Apply CTA leaking into the
   authenticated area.
   Uses usePathname (client) the same way the header's session probe does — it
   does NOT opt routes out of static rendering, so public pages stay static and
   the CSP is untouched. The header/footer are passed in as elements (props) so
   this client component never has to import server components.

   GATED_PREFIXES must list every top-level segment of the gated surface: the
   whole src/app/(platform) route group (pathless, so each page resolves to a
   top-level path) plus /admin. Keep this in sync when a gated route is added.
   (Post-launch follow-up: move the public chrome into a (public) route-group
   layout so this decision becomes structural rather than a path list.) */

const GATED_PREFIXES = [
  /* src/app/(platform) — the workspace v2 shell. PP5 removed the nine legacy
     prefixes that used to sit below these: their routes are gone and
     next.config's redirects() sends each one to /dashboard at the routing
     layer, before any component renders, so they never reach this decision. */
  "/dashboard",
  "/setup",
  "/operate",
  "/program",
  "/support",
  "/account",
  /* EP1 — the private event-planning workspace (My Events). */
  "/my-events",
  // admin
  "/admin",
];

function isGated(pathname: string): boolean {
  return GATED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

export function SiteChrome({
  header,
  footer,
  children,
  beta,
}: {
  header: ReactNode;
  footer: ReactNode;
  children: ReactNode;
  beta?: boolean;
}) {
  const pathname = usePathname() ?? "";
  if (isGated(pathname)) return <>{children}</>;
  if (beta) return <main id="main-content">{children}</main>;

  return (
    <div className="ph-page">
      <a className="ph-skip-link" href="#main-content">
        Skip to content
      </a>
      {header}
      {/* tabIndex moves focus (not just scroll) when the skip link fires */}
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
      {footer}
    </div>
  );
}
