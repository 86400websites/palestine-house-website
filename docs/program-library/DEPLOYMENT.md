# Program Library — deployment and rollback (PL1)

> Who this is for: the owner, at the merge of PR #118 and afterwards. Every production step here is the owner's. The engine never writes to production (CLAUDE.md, [`SUPABASE-MCP-SAFETY.md`](../SUPABASE-MCP-SAFETY.md)), so nothing below has been run on production.

## What ships

| Part | Where | Changes production by itself? |
|---|---|---|
| Database: four tables, sixteen functions, one private bucket, five Storage policies, 40 preset categories | `supabase/sql/migrations/0037_program_library.up.sql` | **Yes, once you run it.** Additive only: nothing existing is altered or dropped |
| Database: one more admin-only function, the reserved-path read that finishing an upload relies on (review round 1) | `supabase/sql/migrations/0038_program_library_upload_path.up.sql` | **Yes, once you run it.** Additive only. Needs `0037` first |
| Pages: `/program` landing, `/program/guides`, `/program/library` (+5 collections), `/admin/content/program-library` (+ `/new`, `/[id]`) | `src/app/**` | On merge (Vercel deploys `main`) |
| File routes: `/api/program-library/file/{id}/{role}` and `/api/program-library/media/{id}/cover` | `src/app/api/program-library/**` | On merge |
| CSP: the editor's pages, and only those, may reach the project's own Supabase origin | `next.config.ts` (scope-change note in `PROJECT-STATUS.md`) | On merge |

No new environment variable. No new dependency. The proof numbers (4 · 22 · 83) do not move: the library is not part of the toolkit and is not counted.

## Order (do not reverse it)

The new pages call the new functions. If the code reaches production before the database has them, an approved member opening the library sees "The library could not load" (the page fails closed; nothing leaks), and the manager shows the same. So:

1. **TEST first.** Already done on the non-production project during the sprint: `0037` applied, its down rehearsed and the up re-applied; then `0038` applied, its role probe run, and its down run inside a rolled-back transaction (record in `PROJECT-STATUS.md` §8). Nothing more to do there.
2. **Check the Storage upload limit on production.** Supabase Dashboard → the production project → Storage → Settings → *Upload file size limit*. The Free plan caps a single file at **50 MB**. Pro and above let you raise it (up to 500 GB). The library's own ceilings are: cover 8 MB, promo guide 50 MB, exhibition file 2 GB, film 50 GB, and the lower of the two always wins. A file above the project limit is refused by Storage, and the editor says so in plain words ("This file is larger than the storage limit allows…"). Films larger than the plan allows can always be added as a **link** instead of an upload. *Nobody can promise an unlimited upload, and the editor does not.*
3. **Apply `0037_program_library.up.sql` to production**, by hand, in the SQL Editor, as one paste. It is wrapped in `begin; … commit;`, so it lands whole or not at all.
4. **Then apply `0038_program_library_upload_path.up.sql`** the same way. It reads a table `0037` creates, so it fails if run first. Without it, no upload can finish (it fails closed: the file is refused and nothing is registered).
5. **Verify** with `supabase/sql/verification/0037_verify_PROD_safe_readonly.sql` and `0038_verify_PROD_safe_readonly.sql` (both read-only; safe to run any time). Every `ok` must read `true`. Before the migrations, they read `false`: that is the "not yet applied" signal.
6. **Merge PR #118.** Vercel deploys `main`.
7. **Smoke on the live site**, signed in as yourself (an admin): open `/program` (two cards), `/program/guides` (the six Program focus areas, as before), `/program/library` (five cards), then Content admin → Program Library. Add one real entry as a draft and preview it with Publish → Unpublish if you like; nothing is visible to members until you publish.

`0037_verify_TEST_db_only.sql` and `0038_verify_TEST_db_only.sql` are for the **non-production** project only: they simulate the roles and roll themselves back, but they write inside their transaction and must never be pointed at production.

## Why the migration is numbered 0037 (D-PL1-a)

`main` ends at `0034`. The unmerged Darb branch holds `0035`/`0036`, and both are applied on TEST, so a library `0035` would have put two different 0035s on the TEST database. The number means nothing else. If Darb never merges, the gap stays; nothing depends on it. The verification files are named `0037_verify_*` rather than the brief's `PL1*`, matching the migration they verify; that deviation is recorded in `PROJECT-STATUS.md`.

## Security notes worth knowing

- **Drafts never leave the database.** Members read through `get_program_library_entries()`, which returns only published, complete entries, and only to an approved account. Search runs over that same payload, so a draft cannot be found.
- **Files are private.** The bucket `program-library` is private, and its Storage policies let a member's session read an object only while its entry is published. Downloads go through `/api/program-library/file/…`, which re-checks approval and publication on every click and answers with a 303 to a **60-second** signed URL (`Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`). Covers are streamed through `/api/program-library/media/…` from the same origin (`private, max-age=300`, `Vary: Cookie`), so the page never carries a storage address.
- **The one accepted exposure.** A signed URL necessarily names the bucket and the object, and the browser sees it in the 303's `Location` header for the 60 seconds it lives. That is the same pattern the toolkit's downloads have used since PP3, and the object names are opaque (`entries/{entry id}/{role}/{random}.{ext}`), never the original file name.
- **Admin uploads go straight to Storage.** Large films never pass through a Vercel function: the server registers a pending upload and computes the object name, hands the admin's browser a one-use signed upload token, and the browser sends the file in 6 MB resumable (TUS) chunks. That is why the editor's pages, and only those, add the Supabase origin to the CSP's `connect-src`. The admin's browser therefore sees the bucket name and its own pending object name: a necessary, admin-only exception, recorded in the review brief.
- **The CSP belongs to the page load, not the address.** A browser keeps the policy of the document it loaded first, so a client-side link into the library manager would keep `connect-src 'self'` and block every upload. The Content admin card for the Program Library is therefore a plain link that loads a new page, and the J11 journey reaches the editor by clicking it. The reverse is harmless and accepted: after a soft navigation *out* of the manager, that tab keeps the wider `connect-src` (the project's own Supabase origin, admin-only) until the next full load.
- **The server trusts the database, not the browser, when an upload finishes.** The bytes it checks, the file it registers and any path it deletes all come from the reservation in the database (`0038`). A browser that names a different object has its reservation released and nothing else touched.
- **Long uploads renew their token.** A signed upload token lasts 2 hours. When Storage refuses one mid-upload, the editor asks the server for a fresh token for the same reserved path and carries on from where Storage says it stopped, for up to the resumable upload's own 24 hours. Without a stable connection that fast, upload very large films as a link. *Renewal is built and type-checked but could not be exercised end-to-end in the sprint (it needs an upload running past 2 hours).*
- **A working file is never destroyed early.** A replacement is uploaded, its first bytes checked against its type, and registered before the old object is removed. A failed upload leaves the published file exactly as it was. Pending uploads abandoned for 24 hours are cleaned up the next time an upload begins.

## Rollback

Pick the smallest step that fixes the problem.

**A. The pages misbehave, the data is fine:** revert the merge commit on `main` (a normal PR). The tables stay and keep their content; the old `/program` page returns. Re-merge a fix later.

**B. The migration itself must come out (only before real content exists):**

1. Revert the app first (step A): the pages call these functions.
2. Run `supabase/sql/migrations/0038_program_library_upload_path.down.sql`, then `supabase/sql/migrations/0037_program_library.down.sql`, in the SQL Editor, in that order.
   - It **refuses** while any entry exists, and while the bucket holds any object. Rows are curated content and Storage bytes cannot be restored by SQL, so it will not destroy either for you. If it refuses: export what you need, remove it deliberately, then run it again.
   - It removes the bucket itself through Supabase's guarded switch (`storage.allow_delete_query`), set for its own transaction only, after the guard has proved the bucket empty.
3. Run the read-only verifications again: the 0037 and 0038 checks now read `false`.

Rehearsed on TEST on 2026-12-21: the down left no table, function, policy or bucket behind, the guarded switch was off again after commit, the toolkit still counted 83 templates, and the up re-applied cleanly.

**Once members rely on the library, fix forward** instead of rolling back.
