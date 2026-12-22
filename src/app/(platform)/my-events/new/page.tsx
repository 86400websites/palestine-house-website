import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMyProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { getAiAvailability } from "@/lib/planning/queries";
import { STARTING_PATHS } from "@/lib/planning/stages";
import { PwPendingState } from "@/components/workspace-v2/pw-pending-state";
import { PeStartComposer } from "@/components/planning/pe-start-composer";

/* /my-events/new — begin a new event with a sentence (EP1).

   No registration form: one optional description and six optional starting
   paths. Submitting creates a private draft under the caller's account (the
   RPC takes the owner from auth.uid()) and opens its workspace. Session and
   approval are checked here before anything renders. */

export const metadata: Metadata = { title: "Plan a new event" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ path?: string }> };

export default async function NewEventPage({ searchParams }: Props) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/my-events/new");

  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwPendingState contactFallback />;

  const { path } = await searchParams;
  const initialPath = STARTING_PATHS.some((p) => p.id === path) ? path! : null;
  const ai = await getAiAvailability();

  return <PeStartComposer aiAvailable={ai.available} initialPathId={initialPath} />;
}
