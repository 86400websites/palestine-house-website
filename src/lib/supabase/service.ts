import "server-only";
import { betaPolicy } from "@/lib/planning/beta";
import { createClient } from "@supabase/supabase-js";

/* Server-role Supabase client — Darb AI phase (migration 0036).

   USED IN EXACTLY ONE PLACE: src/app/api/agent/route.ts, for the three
   server-only AI-turn RPCs (planning_server_claim_ai_turn / _finish_ /
   _apply_). The route first verifies the partner's session with
   auth.getUser() and passes that user id; the database re-checks ownership,
   approval, consent and quota against it.

   Never use this client for reads or for any other write: everything else
   runs on the partner's own session under RLS. DARB_TEST_SUPABASE_SECRET_KEY is
   server-only (no NEXT_PUBLIC_ variant, never logged, never returned).
   Returns null when the key is absent, which keeps AI off. */
export function createServiceClient() {
  if (!betaPolicy().ready) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.DARB_TEST_SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
