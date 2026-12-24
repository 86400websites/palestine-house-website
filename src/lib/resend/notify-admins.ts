import "server-only";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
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
   error names, never an address.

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

async function approvedAdminEmails(): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_SECRET_KEY is not set");
  const secret = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const roster = await secret.from("admins").select("user_id");
  if (roster.error) throw new Error("the admin list could not be read");
  const ids = (roster.data as { user_id: string }[]).map((r) => r.user_id);
  if (ids.length === 0) return [];
  /* An admin is on the roster AND approved (D-PL1-d). */
  const approved = await secret.from("profiles").select("id").in("id", ids).eq("is_approved", true);
  if (approved.error) throw new Error("the admin approvals could not be read");

  const users = await Promise.all(
    (approved.data as { id: string }[]).map((p) => secret.auth.admin.getUserById(p.id)),
  );
  const missing = users.filter((u) => u.error || !u.data.user?.email).length;
  if (missing) console.error(`[notify-admins] ${missing} admin address(es) could not be read`);
  /* The business inbox has its own copy already. */
  const inbox = (process.env.RESEND_TO_EMAIL ?? "").trim().toLowerCase();
  const emails = users.flatMap((u) => u.data.user?.email?.trim().toLowerCase() ?? []);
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
        console.error("[notify-admins] failed:", err instanceof Error ? err.message : "unknown");
      }
    });
  } catch (err) {
    console.error("[notify-admins] not scheduled:", err instanceof Error ? err.name : "unknown");
  }
}
