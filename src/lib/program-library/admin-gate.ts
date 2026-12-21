import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/* The Program Library's admin gate (PL1 review round 2, finding 1): an admin
   AND an approved account. is_admin() alone only asks whether the account is
   on the admin roster, and an account can be on it before approval, or stay
   on it after a decline. program_library_is_admin() (0039) asks both, under
   the caller's own session, and every Program Library admin RPC and Storage
   policy asks the same in the database. React-cached, so a layout and its
   page share one round-trip. */
export const isProgramLibraryAdmin = cache(async (): Promise<boolean> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("program_library_is_admin");
  return !error && data === true;
});
