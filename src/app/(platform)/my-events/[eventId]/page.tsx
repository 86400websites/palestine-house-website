import { headers } from "next/headers";
import { prefersArabic } from "@/lib/planning/beta";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getAiAvailability, getEventBundle, isUuid } from "@/lib/planning/queries";
import { PeBetaLimited } from "@/components/planning/pe-beta";
import { getPlanningSession } from "@/lib/planning/queries";
import { PeWorkspace } from "@/components/planning/pe-workspace";

/* /my-events/[eventId] — one event's planning workspace (EP1).

   Gate order: session → approval (pending accounts see the notice and never a
   404, so they cannot probe ids) → the caller's own event. A missing, foreign
   or malformed id is a plain 404, identical in every case. The bundle is read
   on the caller's session under RLS; nothing is passed to the client that the
   partner could not already read about their own event. */

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ view?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { eventId } = await params;
  if (!isUuid(eventId)) return { title: "My Events" };
  const bundle = await getEventBundle(eventId);
  return { title: bundle ? `${bundle.event.title} · My Events` : "My Events" };
}

export const dynamic = "force-dynamic";

export default async function EventWorkspacePage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const session = await getPlanningSession();
  if (!session.ok && session.reason === "auth") redirect("/login?next=/my-events");
  if (!session.ok) return <PeBetaLimited />;
  const arabic = prefersArabic((await headers()).get("accept-language"));

  const bundle = await getEventBundle(eventId);
  if (!bundle) notFound();

  const [{ view }, ai] = await Promise.all([searchParams, getAiAvailability()]);
  const initialView = view === "plan" || view === "tasks" ? view : "chat";

  return <PeWorkspace arabic={arabic} initial={bundle} ai={ai} initialView={initialView} />;
}
