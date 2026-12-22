import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getMyProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { getAiAvailability, getEventBundle, isUuid } from "@/lib/planning/queries";
import { PwPendingState } from "@/components/workspace-v2/pw-pending-state";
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
  const profile = await getMyProfile();
  if (!profile?.is_approved || !isUuid(eventId)) return { title: "My Events" };
  const bundle = await getEventBundle(eventId);
  return { title: bundle ? `${bundle.event.title} · My Events` : "My Events" };
}

export const dynamic = "force-dynamic";

export default async function EventWorkspacePage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/my-events`);

  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwPendingState contactFallback />;

  const bundle = await getEventBundle(eventId);
  if (!bundle) notFound();

  const [{ view }, ai] = await Promise.all([searchParams, getAiAvailability()]);
  const initialView = view === "plan" || view === "tasks" ? view : "chat";

  return <PeWorkspace initial={bundle} ai={ai} initialView={initialView} />;
}
