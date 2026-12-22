# Program Library — deployment and rollback (PL1)

> Who this is for: the owner, at the merge of PR #118 and afterwards. Every production step here is the owner's. The engine never writes to production (CLAUDE.md, [`SUPABASE-MCP-SAFETY.md`](../SUPABASE-MCP-SAFETY.md)), so nothing below has been run on production.

## What ships

| Part | Where | Changes production by itself? |
|---|---|---|
| Database: four tables, the library's functions, one private bucket, its Storage policies, 40 preset categories | `supabase/sql/migrations/0037_program_library.up.sql` | **Yes, once you run it.** Additive only: nothing existing is altered or dropped |
| Database: the reserved-path read that finishing an upload relies on (review round 1) | `supabase/sql/migrations/0038_program_library_upload_path.up.sql` | **Yes, once you run it.** Additive only. Needs `0037` first |
| Database: review round 2 — approved admins only, files staged until the save, the server signs member files, the server checks every upload | `supabase/sql/migrations/0039_program_library_review_r2.up.sql` | **Yes, once you run it, and NOT only the library:** it changes `is_admin()`, which every admin screen uses (below). Needs `0037` and `0038` first |
| Pages: `/program` landing, `/program/guides`, `/program/library` (+5 collections), `/admin/content/program-library` (+ `/new`, `/[id]`) | `src/app/**` | On merge (Vercel deploys `main`) |
| File routes: `/api/program-library/file/{id}/{role}` and `/api/program-library/media/{id}/cover` | `src/app/api/program-library/**` | On merge |
| CSP: the editor's pages, and only those, may reach the project's own Supabase origin | `next.config.ts` (scope-change note in `PROJECT-STATUS.md`) | On merge |

No new dependency. The proof numbers (4 · 22 · 83) do not move: the library is not part of the toolkit and is not counted.

**One environment variable, already set.** `SUPABASE_SECRET_KEY` (server-only; Preview = the TEST project's key, Production = the production key) is used by `src/lib/program-library/privileged.ts` and nowhere else (owner decision **D-PL1-c**, an exception to SECURITY-CHECKLIST §4). The owner confirmed on 2026-12-21 that it is set in both Vercel environments. Without it the library fails closed: member files answer 404 and every upload is refused before it starts ("…not set…" in the function log, by name, never the value).

## Before you start: the admin roster (0039 changes `is_admin()`)

From `0039`, an account is an admin only if it is on the roster **and approved** (owner decision **D-PL1-d**). That covers every `/admin/*` screen, not only the library. An account on the roster that is not approved loses admin access the moment `0039` runs.

So, before step 4: run `supabase/sql/verification/0039_verify_PROD_safe_readonly.sql` and read **row 15** (accounts on the admin roster that are not approved). It must read **0**. It read 0 on production when this was written. If it does not, approve that account (or take it off the roster) first, **including your own**.

## Order (do not reverse it)

The new pages call the new functions. If the code reaches production before the database has them, an approved member opening the library sees "The library could not load" (the page fails closed; nothing leaks), and the manager shows the same. So:

1. **TEST first.** Already done on the non-production project during the sprint: `0037`, `0038` and `0039` applied, each verified with its probes, each down rehearsed (record in `PROJECT-STATUS.md` §8 and the review file). Nothing more to do there.
2. **Check the Storage upload limit on production.** Supabase Dashboard → the production project → Storage → Settings → *Upload file size limit*. The Free plan caps a single file at **50 MB**. Pro and above let you raise it (up to 500 GB). The library's own ceilings are: cover 8 MB, promo guide 50 MB, exhibition file 2 GB, film 50 GB, and the lower of the two always wins. A file above the project limit is refused by Storage, and the editor says so in plain words ("This file is larger than the storage limit allows…"). Films larger than the plan allows can always be added as a **link** instead of an upload. *Nobody can promise an unlimited upload, and the editor does not.*
3. **Read row 15** of the 0039 verification (above). It must be 0.
4. **Apply `0037`, `0038` and `0039`, in that order, in one sitting**, by hand, in the SQL Editor, each as one paste. Each is wrapped in `begin; … commit;`, so each lands whole or not at all. Do not stop after `0037` or `0038`: without `0039` an unapproved account on the roster could use the library, and the code on `main` will not work against them alone.
5. **Verify** with `supabase/sql/verification/0037_verify_PROD_safe_readonly.sql`, `0038_verify_PROD_safe_readonly.sql` and `0039_verify_PROD_safe_readonly.sql` (all read-only; safe any time, before or after). Every `ok` must read `true`, **except check 5 of `0037_verify_PROD_safe_readonly.sql`, which reads `false` after `0039` by design** (`0039` leaves four Storage policies, not five: the member read policy is gone; row 3 of the 0039 verification checks the final shape). Before the migrations, they read `false`: that is the "not yet applied" signal. In 0039's rows 13–16 (the integrity audit), 13 must be 0 mismatched; 14 and 16 are informational.
6. **Merge PR #118.** Vercel deploys `main`.
7. **Smoke on the live site**, signed in as yourself (an approved admin): open `/program` (two cards), `/program/guides` (the six Program focus areas, as before), `/program/library` (five cards), then Content admin → Program Library. Add one real entry as a draft, with a small cover photo; nothing is visible to members until you publish. If you publish it, open it as a member and check the cover appears, then move it back to draft if it was only a test.
8. **Static check** (anyone with the repo, any time): `git grep SUPABASE_SECRET_KEY -- src` lists only `src/lib/program-library/privileged.ts`, and a production build's `.next/static` contains no `sb_secret_`.

`0037_verify_TEST_db_only.sql` and `0038_verify_TEST_db_only.sql` are superseded by `0039_verify_TEST_db_only.sql`. All three are for the **non-production** project only: they simulate the roles and roll themselves back, but they write inside their transaction and must never be pointed at production.

## Why the migrations are numbered 0037–0039 (D-PL1-a)

`main` ends at `0034`. The unmerged Darb branch holds `0035`/`0036`, and both are applied on TEST, so a library `0035` would have put two different 0035s on the TEST database. The number means nothing else. If Darb never merges, the gap stays; nothing depends on it. The verification files are named after the migration they verify, not the brief's `PL1*`; that deviation is recorded in `PROJECT-STATUS.md`.

## Security notes worth knowing

- **Drafts never leave the database.** Members read through `get_program_library_entries()`, which returns only published, complete entries, and only to an approved account. Search runs over that same payload, so a draft cannot be found.
- **Only approved admins manage it.** Every admin page, server action, database function and Storage policy of the library asks `program_library_is_admin()`: on the roster and approved (D-PL1-d). An account that is declined after being made an admin loses it at once.
- **A member's session can only ask yes or no.** The bucket `program-library` is private and has **no** member Storage policy, so a member's session cannot list, read or sign any object. The file route asks `program_library_file_allowed()` under the member's own session (approved, entry published, file current). Only then does the server, with its key, look up that one object for that same user (re-checking all of it, and that the object is the very version checked at upload) and sign **one 60-second URL** pinned to that version. The route answers with a 303 to it (`Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`). Covers are streamed from the same origin (`private, max-age=300`, `Vary: Cookie`), so the page never carries a storage address.
- **The accepted exposures.** A signed URL necessarily names the bucket and the object, and the browser sees it in the 303's `Location` header. The object names are opaque (`entries/{entry id}/{role}/{random}.{ext}`), never the original file name. **Storage's CDN can replay a link that was already opened** after its 60 seconds, until the file is replaced or removed, which deletes the old object and ends that within about a minute (owner decision **D-PL1-e**). New links stop at once when an entry goes back to draft.
- **Admin uploads go straight to Storage.** Large films never pass through a Vercel function: the server reserves the upload and computes the object name, hands the admin's browser a signed upload token for that one name, and the browser sends the file in 6 MB resumable (TUS) chunks. That is why the editor's pages, and only those, add the Supabase origin to the CSP's `connect-src`. The admin's browser therefore sees the bucket name and its own pending object name: a necessary, admin-only exception, recorded in the review brief.
- **The CSP belongs to the page load, not the address.** A browser keeps the policy of the document it loaded first, so a client-side link into the library manager would keep `connect-src 'self'` and block every upload. The Content admin card for the Program Library is therefore a plain link that loads a new page, and the J11 journey reaches the editor by clicking it. The reverse is harmless and accepted: after a soft navigation *out* of the manager, that tab keeps the wider `connect-src` (the project's own Supabase origin, admin-only) until the next full load.
- **The server checks every upload, and only it can.** When an upload finishes, the server seals the reservation (the object exists, at the reserved name and size; its identity is recorded; from then on no new upload token can be issued for it), reads its first bytes and checks them against the file type, then marks it accepted once it has confirmed the object is still the one it sealed. Sealing and accepting are open to the server's key only, so an admin session calling the database directly cannot register bytes the server never checked.
- **Nothing changes for members until the save commits.** A checked upload stays staged. The entry's fields, its status, its new files and its removals are applied together in the one save. Superseded objects are deleted only after that commits. A lost save or a failed upload leaves the published entry exactly as it was, and saving again reuses the staged upload. Staged uploads not saved within 24 hours, and stray objects older than a day, are cleaned up the next time an upload begins.
- **Long uploads renew their token.** A signed upload token lasts 2 hours. When Storage refuses one mid-upload, the editor asks the server for a fresh token for the same reserved name (only while it is unsealed) and carries on from where Storage says it stopped, for up to the resumable upload's own 24 hours. Without a stable connection that fast, upload very large films as a link. *Renewal is built, and the round-2 review exercised it against simulated refusals, but it could not be exercised end-to-end in the sprint (it needs an upload running past 2 hours).*
- **A download link lives 60 seconds.** Very large files (multi-GB films) cannot be resumed with an expired link; the member clicks Download again for a fresh one.

## Rollback

Pick the smallest step that fixes the problem.

**A. The pages misbehave, the data is fine:** revert the merge commit on `main` (a normal PR). The tables stay and keep their content; the old `/program` page returns. Re-merge a fix later.

**B. The migrations must come out:**

1. Revert the app first (step A): the pages call these functions.
2. Run `supabase/sql/migrations/0039_program_library_review_r2.down.sql` in the SQL Editor. It puts back exactly what `0037` and `0038` defined, and `is_admin()` exactly as `0003` wrote it (roster only). ⚠️ That brings back the round-2 defects: an unapproved account on the roster is an admin again everywhere. Only roll back to unwind a bad deploy. File rows keep working; staged uploads become plain pending uploads that the 24-hour clean-up releases.
3. Only if the library itself must go too: run `0038_program_library_upload_path.down.sql`, then `0037_program_library.down.sql`, in that order.
   - `0037`'s down **refuses** while any entry exists, and while the bucket holds any object. Rows are curated content and Storage bytes cannot be restored by SQL, so it will not destroy either for you. If it refuses: export what you need, remove it deliberately, then run it again.
   - It removes the bucket itself through Supabase's guarded switch (`storage.allow_delete_query`), set for its own transaction only, after the guard has proved the bucket empty.
4. Run the read-only verifications again: the rows for what you removed now read `false`.

Rehearsed on TEST: `0037`'s down on 2026-12-21 (no table, function, policy or bucket left behind, the guarded switch off again after commit, the toolkit still counted 83 templates, the up re-applied cleanly); `0039`'s down during review round 2, inside a rolled-back transaction, compared object by object with a rebuild of what `0037` + `0038` produce: no differences, and `is_admin()` back to its recorded fingerprint.

**Once members rely on the library, fix forward** instead of rolling back.
