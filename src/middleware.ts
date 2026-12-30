import { type NextRequest, NextResponse } from "next/server";
import { betaRoute, OFFICIAL_SITE_ORIGIN } from "@/lib/planning/beta";
import { updateSession } from "@/lib/supabase/middleware";

/* Root middleware (under src/ to match this project's layout): refresh the
   Supabase session cookie on navigations. No route protection here — that's
   S4. The matcher skips static assets and files so the middleware only runs on
   real page/route requests. */
export async function middleware(request: NextRequest) {
  const route = betaRoute(request.nextUrl.pathname);
  const read = request.method === "GET" || request.method === "HEAD";
  if (route === "unavailable") return NextResponse.json({ error: "Darb Beta is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (route === "blocked" || (!read && route !== "normal")) return new NextResponse(null, { status: 404 });
  if (route === "official-resource") return NextResponse.redirect(new URL(request.nextUrl.pathname, OFFICIAL_SITE_ORIGIN));
  if (route === "entry") return NextResponse.redirect(new URL("/darb-beta", request.url));
  if (route === "entry-page" || route === "public-file") return NextResponse.next();
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on everything EXCEPT:
     * - _next/static, _next/image (build assets)
     * - favicon.ico, robots.txt, sitemap.xml (metadata files)
     * - any file with an asset extension (images, fonts)
     */
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2?)$).*)",
  ],
};
