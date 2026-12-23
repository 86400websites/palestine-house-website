import { headers } from "next/headers";
import { prefersArabic } from "@/lib/planning/beta";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAiAvailability } from "@/lib/planning/queries";
import { STARTING_PATHS } from "@/lib/planning/stages";
import { PeBetaLimited } from "@/components/planning/pe-beta";
import { getPlanningSession } from "@/lib/planning/queries";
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
  const session = await getPlanningSession();
  if (!session.ok && session.reason === "auth") redirect("/login?next=/my-events");
  if (!session.ok) return <PeBetaLimited />;
  const arabic = prefersArabic((await headers()).get("accept-language"));

  const { path } = await searchParams;
  const initialPath = STARTING_PATHS.some((p) => p.id === path) ? path! : null;
  const ai = await getAiAvailability();

  return <PeStartComposer arabic={arabic} aiAvailable={ai.available} initialPathId={initialPath} />;
}
