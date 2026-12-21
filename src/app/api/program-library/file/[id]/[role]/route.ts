import {
  NO_STORE,
  notFoundResponse,
  resolveFile,
  signedUrlFor,
} from "@/lib/program-library/file-access";

/* GET /api/program-library/file/{entryId}/{role}[?view=1]

   The one way a member reaches a Program Library file: the film, the
   exhibition PDF or ZIP, or the promo guide. The page never carries a storage
   path or a signed URL; this handler checks the caller on every click
   (file-access.ts: the gated RPC, then the storage policy) and answers with a
   303 to a signed URL that lives 60 seconds. A film of many gigabytes goes
   straight from Storage to the browser, never through this function.

   ?view=1 is the exhibition PDF preview: the same checks, shown inline in a
   new tab instead of downloaded. It is honoured only for a PDF exhibition.

   Covers have their own route (media/…/cover), because an <img> must load
   same-origin under the site's CSP. */

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; role: string }> },
) {
  const { id, role } = await params;
  if (role === "cover") return notFoundResponse();

  const resolved = await resolveFile(id, role);
  if (!resolved) return notFoundResponse();

  const view = new URL(request.url).searchParams.get("view") === "1";
  const inline =
    view && role === "exhibition" && resolved.row.file_ext === "pdf";

  const url = await signedUrlFor(
    resolved.supabase,
    resolved.row,
    inline ? "inline" : "attachment",
  );
  if (!url) return notFoundResponse();

  return new Response(null, {
    status: 303,
    headers: { ...NO_STORE, Location: url, "Referrer-Policy": "no-referrer" },
  });
}
