import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMyProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { listMyEvents } from "@/lib/planning/queries";
import { PwPendingState } from "@/components/workspace-v2/pw-pending-state";
import { PeEventsList } from "@/components/planning/pe-events-list";

/* /my-events — the partner's private collection of events (EP1).

   Two gates, as everywhere on the platform: the (platform) layout requires a
   session, and this page checks it again and checks approval itself before
   reading anything (file location is never access control). A pending or
   declined account gets the standard notice; the planning tables are also
   owner + approval gated in the database (migration 0035), so the list a
   page could ever receive is the caller's own. */

export const metadata: Metadata = { title: "My Events" };
export const dynamic = "force-dynamic";

export default async function MyEventsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/my-events");

  const profile = await getMyProfile();
  if (!profile?.is_approved) return <PwPendingState contactFallback />;

  const events = await listMyEvents();
  return (
    <PeEventsList
      events={events.map((e) => ({
        event: e.event,
        percent: e.progress.percent,
        openTasks: e.openTasks,
      }))}
    />
  );
}
