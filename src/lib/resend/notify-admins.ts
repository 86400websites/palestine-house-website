import "server-only";
import { after } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";

/* A copy of a website notification for every admin (PL1-FIX-01).

   The business inbox (RESEND_TO_EMAIL) is sent to first and exactly as before,
   by the caller. This adds one separate email per approved admin on the Admins
   page, so adding or removing an admin there changes who hears, with nothing to
   set in Vercel.

   THE SECOND PLACE THIS APP USES THE SUPABASE SECRET KEY (owner decision
   D-PL1F-a, 2026-12-24, beside D-PL1-c). The sender is an anonymous visitor or a
   new applicant, whose session rightly cannot read who the admins are, so no
   session here could. The key is used for one read-only question (the
   addresses of the approved admins). The addresses go to Resend only: this
   returns nothing, takes no recipient from its caller, and logs counts and
   failures, never an address.

   WHO IS AN ADMIN IS ASKED TWICE: to know whose address to read, and again as
   the last thing before sending, so someone taken off the Admins page (or
   whose approval is withdrawn) while the addresses are being read gets no copy
   (review round 1, finding 1). If the second answer cannot be had, no copy goes
   out. What remains is the moment between that answer and Resend's.

   BEST EFFORT. It runs after the response is sent (after()), so it can neither
   slow nor fail the form. No key, no admins or a refused send: logged, and the
   business inbox already has the message.

   PRODUCTION ONLY. A Preview's admins are the test project's, and the launch
   gate submits both forms on every run, so elsewhere the list is read and
   counted but nobody is emailed. VERCEL_ENV itself is asked, not
   isProductionRuntime(): that treats an unknown place as production, which is
   right for refusing and wrong for sending (a local production build). */

type Notification = { subject: string; text: string; replyTo: string };

/* Resend's limit for one batch call. */
const BATCH = 100;

/* Our own words, so safe to log. Any other error is logged by kind only: its
   message could quote an address. */
class NotifyError extends Error {}

async function onRoster(secret: SupabaseClient): Promise<string[]> {
  const { data, error } = await secret.from("admins").select("user_id");
  if (error) throw new NotifyError("the admin list could not be read");
  return (data as { user_id: string }[]).map((r) => r.user_id);
}

async function approvedOf(secret: SupabaseClient, ids: string[]): Promise<string[]> {
  const { data, error } = await secret
    .from("profiles")
    .select("id")
    .in("id", ids)
    .eq("is_approved", true);
  if (error) throw new NotifyError("the admin approvals could not be read");
  return (data as { id: string }[]).map((p) => p.id);
}

async function approvedAdminEmails(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new NotifyError("SUPABASE_SECRET_KEY is not set");
  const secret = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  /* An admin is on the roster AND approved (D-PL1-d). */
  const roster = await onRoster(secret);
  const ids = roster.length ? await approvedOf(secret, roster) : [];
  if (ids.length === 0) return [];
  const users = await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await secret.auth.admin.getUserById(id);
      return { id, email: error ? undefined : data.user?.email };
    }),
  );
  const missing = users.filter((u) => !u.email).length;
  if (missing) console.error(`[notify-admins] ${missing} admin address(es) could not be read`);

  /* Both again, together, as the last read before the send. */
  const [stillOn, stillApproved] = await Promise.all([onRoster(secret), approvedOf(secret, ids)]);
  /* The business inbox has its own copy already. */
  const inbox = (process.env.RESEND_TO_EMAIL ?? "").trim().toLowerCase();
  const emails = users
    .filter((u) => stillOn.includes(u.id) && stillApproved.includes(u.id))
    .flatMap((u) => u.email?.trim().toLowerCase() ?? []);
  return [...new Set(emails)].filter((e) => e !== inbox);
}

async function send({ subject, text, replyTo }: Notification): Promise<void> {
  const emails = await approvedAdminEmails();
  if (process.env.VERCEL_ENV !== "production") {
    console.info(`[notify-admins] not production: ${emails.length} admin copy(ies) not sent`);
    return;
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from || emails.length === 0) return;

  const resend = new Resend(apiKey);
  for (let i = 0; i < emails.length; i += BATCH) {
    /* One email each, so no admin sees another's address. Permissive: one bad
       address does not stop the others. */
    const { data, error } = await resend.batch.send(
      emails.slice(i, i + BATCH).map((to) => ({ from, to, replyTo, subject, text })),
      { batchValidation: "permissive" },
    );
    if (error) console.error(`[notify-admins] batch refused: ${error.name}`);
    else if (data?.errors?.length) {
      console.error(`[notify-admins] ${data.errors.length} admin copy(ies) refused`);
    }
  }
}

export function notifyAdmins(notification: Notification): void {
  try {
    after(async () => {
      try {
        await send(notification);
      } catch (err) {
        const reason =
          err instanceof NotifyError ? err.message : err instanceof Error ? err.name : "unknown";
        console.error("[notify-admins] failed:", reason);
      }
    });
  } catch (err) {
    console.error("[notify-admins] not scheduled:", err instanceof Error ? err.name : "unknown");
  }
}
