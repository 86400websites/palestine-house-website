import { unstable_rethrow } from "next/navigation";
import { NO_STORE, notFoundResponse, resolveFile } from "@/lib/program-library/file-access";

/* GET /api/program-library/file/{entryId}/{role}[?view=1]

   The one way a member reaches a Program Library file: the film, the
   exhibition PDF or ZIP, or the promo guide. The page never carries a storage
   path or a signed URL; this handler checks the caller on every click
   (file-access.ts: the caller's own approval-gated yes/no, then the
   service-only re-check that names the object) and answers with a 303 to a
   signed URL for that exact object version, which works for 60 seconds. A
   film of many gigabytes goes straight from Storage to the browser, never
   through this function.

   ?view=1 is the exhibition PDF preview: the same checks, shown inline in a
   new tab instead of downloaded. It is honoured only for a PDF exhibition.

   Covers have their own route (media/…/cover), because an <img> must load
   same-origin under the site's CSP.

   Any failure is the same 404 as "not allowed", so an error says nothing. */

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; role: string }> },
) {
  try {
    const { id, role } = await params;
    if (role === "cover") return notFoundResponse();

    const file = await resolveFile(id, role);
    if (!file) return notFoundResponse();

    const view = new URL(request.url).searchParams.get("view") === "1";
    const inline = view && role === "exhibition" && file.fileExt === "pdf";

    const url = await file.sign(inline ? "inline" : "attachment");
    if (!url) return notFoundResponse();

    return new Response(null, {
      status: 303,
      headers: { ...NO_STORE, Location: url, "Referrer-Policy": "no-referrer" },
    });
  } catch (err) {
    unstable_rethrow(err);
    return notFoundResponse();
  }
}
