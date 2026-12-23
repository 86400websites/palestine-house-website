import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/* The Program Library's admin gate (PL1 review round 2, finding 1): an admin
   AND an approved account. Since 0039 (D-PL1-d) is_admin() itself means the
   roster AND approval; program_library_is_admin() asks both explicitly, so
   the library stays approval-gated even if is_admin() were reverted (0039's
   down restores 0003's roster-only text). It asks under
   the caller's own session, and every Program Library admin RPC and Storage
   policy asks the same in the database. React-cached, so a layout and its
   page share one round-trip. */
export const isProgramLibraryAdmin = cache(async (): Promise<boolean> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("program_library_is_admin");
  return !error && data === true;
});
