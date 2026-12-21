import {
  BUCKET,
  notFoundResponse,
  resolveFile,
} from "@/lib/program-library/file-access";

/* GET /api/program-library/media/{entryId}/cover?v=…

   An entry's cover photo, streamed SAME-ORIGIN so the page's <img> loads under
   the site's existing CSP (img-src 'self') with no new origin allowed. The
   same two checks as every other file (file-access.ts): an approved member
   gets the cover of a published, visible entry; an admin gets any cover (the
   management table shows drafts); everyone else gets the same 404.

   Caching: `private` only — never a shared or CDN cache, so one member's
   response can never be served to another person. ?v changes whenever the
   cover is replaced, so a short browser cache never shows a stale photo. The
   body is streamed from Storage rather than buffered, and only the three
   image types the bucket accepts for a cover are ever sent, with nosniff
   (global header) and a sandboxing CSP so the bytes can only be an image. */

export const dynamic = "force-dynamic";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const resolved = await resolveFile(id, "cover");
  if (!resolved || !IMAGE_TYPES.has(resolved.row.content_type)) {
    return notFoundResponse();
  }

  const { data, error } = await resolved.supabase.storage
    .from(BUCKET)
    .createSignedUrl(resolved.row.storage_path, 60);
  if (error || !data?.signedUrl) return notFoundResponse();

  let upstream: Response;
  try {
    upstream = await fetch(data.signedUrl, { cache: "no-store" });
  } catch {
    return notFoundResponse();
  }
  if (!upstream.ok || !upstream.body) return notFoundResponse();

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": resolved.row.content_type,
      "Cache-Control": "private, max-age=300",
      Vary: "Cookie",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
