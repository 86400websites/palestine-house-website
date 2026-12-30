import { readFile } from "node:fs/promises";
import path from "node:path";
import { betaPolicy } from "@/lib/planning/beta";
import { buildPlanWord, PLAN_WORD_CONTENT_TYPE } from "@/lib/planning/plan-word";
import { planFileName } from "@/lib/planning/plan-text";
import { reviewItems } from "@/lib/planning/review";
import { getPlanningSession, isUuid, loadEventBundle } from "@/lib/planning/queries";

export const runtime = "nodejs";

const cacheHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  if (!betaPolicy().ready) return new Response("Darb Beta is unavailable.", { status: 503, headers: cacheHeaders });
  const session = await getPlanningSession();
  if (!session.ok) {
    return new Response("Event plan unavailable.", {
      status: session.reason === "auth" ? 401 : 403,
      headers: cacheHeaders,
    });
  }

  const { eventId } = await params;
  const bundle = isUuid(eventId) ? await loadEventBundle(session.supabase, session.userId, eventId, 0, true) : null;
  if (!bundle) return new Response("Event plan not found.", { status: 404, headers: cacheHeaders });

  // The same lockup as the website. The plan is complete without it.
  const logo = await readFile(path.join(process.cwd(), "public/assets/logo/ph-logo-lockup.png")).catch(() => null);
  const pending = reviewItems(bundle.event, bundle.pendingDrafts ?? [], bundle.tasks);
  const language = new URL(request.url).searchParams.get("language");
  const name = encodeURIComponent(planFileName(bundle.event.title, "docx"));
  return new Response(new Uint8Array(buildPlanWord(bundle.event, bundle.tasks, undefined, language === "ar" || language === "en" ? language : undefined, { pending, logo })), {
    headers: {
      ...cacheHeaders,
      "Content-Type": PLAN_WORD_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="event-plan.docx"; filename*=UTF-8''${name}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
