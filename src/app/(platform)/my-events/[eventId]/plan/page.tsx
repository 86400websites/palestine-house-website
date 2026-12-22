import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getMyProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { getEventBundle, isUuid } from "@/lib/planning/queries";
import { PwPendingState } from "@/components/workspace-v2/pw-pending-state";
import { PePlanDocument } from "@/components/planning/pe-plan-document";
import { PePlanEditor } from "@/components/planning/pe-plan-view";

/* /my-events/[eventId]/plan — the print-friendly event plan (EP1).
   Same gates as the workspace. Built from saved data only; "Save as PDF"
   is the browser's own print dialog, so no file is generated server-side. */

type Props = { params: Promise<{ eventId: string }>; searchParams: Promise<{ edit?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { eventId } = await params;
  const profile = await getMyProfile();
  if (!profile?.is_approved || !isUuid(eventId)) return { title: "Event plan" };
  const bundle = await getEventBundle(eventId);
  return { title: bundle ? `${bundle.event.title} · Event plan` : "Event plan" };
}

export const dynamic = "force-dynamic";

export default async function EventPlanPrintPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/my-events");

  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwPendingState contactFallback />;

  const bundle = await getEventBundle(eventId);
  if (!bundle) notFound();

  if ((await searchParams).edit === "1") return <PePlanEditor initial={bundle} />;
  return <PePlanDocument event={bundle.event} tasks={bundle.tasks} />;
}
