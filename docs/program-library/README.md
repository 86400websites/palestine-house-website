# Program Library (PL1)

The Program Library is a private collection of **films, exhibitions and contacts** that admins publish and approved members browse. It sits under Program, beside the existing toolkit, and is independent of it: it has its own tables, bucket, functions and pages, and does not touch the 22 focus areas, the templates or the proof numbers.

- Deploying it and rolling it back: [`DEPLOYMENT.md`](./DEPLOYMENT.md)
- Sprint record: [`../sprint-prompts/pl1-program-library.md`](../sprint-prompts/pl1-program-library.md)
- Independent review: [`../code-reviews/PL1-program-library-review.md`](../code-reviews/PL1-program-library-review.md)
- Design reference (owner's prototype, kept out of git): `output/Palestine-House-Program-Library-Final.html`

## Where things are

| Route | Who | What |
|---|---|---|
| `/program` | approved | Two cards: **Guides & Templates** → `/program/guides`, **Program Library** → `/program/library`. An old `/program#topic-…` link forwards to the same card on `/program/guides` |
| `/program/guides` | approved | The Program toolkit exactly as it was (six focus areas) |
| `/program/library` | approved | Hero with one search across everything, then five collection cards |
| `/program/library/{films,exhibitions,artists,speakers,others}` | approved | One collection: tabs, search, category filter, the table, View details |
| `/admin/content/program-library` | admin | The manager: five tabs, search, status filter, Add, Edit, Publish, Unpublish |
| `/admin/content/program-library/new?collection=…` · `/[id]` | admin | The full-page editor |

A pending or declined account gets its notice on every library page, as on the toolkit pages. Anyone signed out is sent to sign in. A non-admin gets the not-found page on the admin routes, and so does an account on the admin roster that is not approved (D-PL1-d).

## The collections

| Collection | Kind | Member's main action | Needed to publish |
|---|---|---|---|
| Films | film | **Download film** (uploaded) or **Open film** (link); optional **Promo guide** | Title, genre, director, and the film file or an HTTPS link |
| Exhibitions | exhibition | **Download PDF** + **Preview PDF**, **Download ZIP**, or **Open exhibition** (link) | Title, theme, curator or source, and the file or an HTTPS link |
| Artists · Speakers · Others | contact | Phone (tap to call) and email, Instagram, Facebook, YouTube and website icons, each only when supplied | Name, category, and at least one way to reach them |

Every entry may also carry a cover photo (contacts without one show a monogram), a short description and notes. Categories come from a preset list per collection, and an admin can add one from the editor (**+ Add a category**); a name that differs only in capitals reuses the existing one.

## How an admin uses it

1. Content admin → **Program Library**, pick the collection's tab, press **Add …**.
2. Fill the left panel (details; **More details** shows the optional fields) and the right panel (contact details or access & files). Only a name or title is needed to **Save draft**.
3. **Publish** checks the entry is complete and says what is missing, on the field itself. A published entry is visible to every approved member at once; **Unpublish** (or **Move to draft** in the editor) takes it away at once and stops new downloads. Nothing changes for members until **Save** commits: a new file uploads first and waits, staged, and goes live with the save (or not at all, if the save fails).
4. Large files upload straight from the browser with a progress bar, and resume if the connection drops or goes quiet. After the last byte the server checks the file ("Verifying…"), and only then is it saved; if anything fails, the form and the live entry stay as they were and the same button tries again. Leaving the editor with unsaved changes asks first.
5. **Keep your own copy of every file you upload.** Supabase's daily backups cover the database, not uploaded files, so a film, PDF or photo that is replaced, removed or lost can only come back from your copy.

Nothing a member does is saved: no favourites, ratings, bookings or submissions (out of scope by design).

## How it is built (for engineers)

- **Data:** `supabase/sql/migrations/0037_program_library.up.sql`, plus `0038_program_library_upload_path.up.sql` (the admin-only read of a pending upload's reserved path, so finishing an upload trusts the database and not the browser). Four default-deny tables (RLS on, no policies, no client grants), reached only through `SECURITY DEFINER` functions with a pinned `search_path`. `0039_program_library_review_r2.up.sql` (review round 2) makes an admin mean on the roster AND approved, keeps uploads staged until the save, and moves file signing and upload acceptance to the server. Members call `get_program_library_entries()` (approval-gated, published entries only) and `program_library_file_allowed()` (yes or no, never a path). The bucket has no member Storage policy. Admin functions are `admin_*`, each gated on `program_library_is_admin()`. Three functions are open to the server's key only: `program_library_file_for_user()`, `program_library_seal_upload()` and `program_library_accept_upload()`. `0040_program_library_review_r3.up.sql` (review round 3) limits an admin session to deleting objects nothing names and overwriting only an open reservation, stops the last approved admin being removed or declined, and serves a file only if its row carries the server's stamp (`attested_at`), which a trigger copies from the checked upload at the save. `0041_program_library_review_r4.up.sql` (review round 4) adds a guard trigger on `storage.objects` that refuses any delete, and any change to what identifies the object or its bytes (`0042_program_library_guard_scope.up.sql` narrowed it to that, so Storage upgrades are never blocked), of an object a file row names, from any app or Storage path (an upload token included), makes the save hold the object it registers until it commits, and lets an admin session read a registered object only when it is stamped and is the registered version. `0043_program_library_released_reads.up.sql` (review round 5) lets an admin session read a sealed upload only as the object the server sealed, and an object that nothing names any more (a removed or replaced file, a cancelled or stale upload, a stray object) only while Storage is deleting it (`storage.allow_any_operation`), so the bytes of a removed file that survive a failed delete can be deleted but not newly read, listed or signed by any session (a link signed while the object was readable keeps working until it expires; the server's key is not bound by these policies). Proven on TEST; production is checked after the deploy (`DEPLOYMENT.md` step 7).
- **Server reads:** `src/lib/program-library/data.ts` (server-only, fails closed to an error state, never to someone else's data). The client never receives a storage path, a bucket name or a draft.
- **Files:** `src/lib/program-library/file-access.ts` and the two routes under `src/app/api/program-library/`. The caller's session decides; then `privileged.ts`, the one library module allowed the server's secret key (D-PL1-c), names that one object and signs it. Downloads 303 to a 60-second URL pinned to the checked object version; covers stream same-origin.
- **Admin writes and uploads:** `src/lib/program-library/admin-actions.ts` holds the functions and their gate; `tus-upload.ts` is the browser's resumable client. **Saving is a server action; the calls around an upload are not** (begin, renew, finish, cancel, remaining): the editor makes them with `upload-api.ts` to `POST /api/program-library/upload`. Next.js runs a page's server actions one at a time and cannot cancel one, so a check that never answered would also hold the retry; a plain request can be cancelled. The route accepts this site's own pages only and adds no permission of its own. Every wait around an upload has a limit (PL1-FIX-01): `head-bytes.ts` bounds the server's check and explains why its fetch must carry an abort signal, the uploader gives up a request that goes quiet, each call around it is cancelled after 75 seconds, and `maxDuration` ends a hung one on the server after 60. Saving the entry itself has only the server's limit (`PROJECT-STATUS.md` §7 #34). After touching any of them run `pnpm exec tsx scripts/verify-program-library-upload.ts` (offline, seconds). The upload contract: begin (the server reserves the path) → upload → finish (the server seals the reservation at its size and object identity, checks the first bytes, and accepts it, staged) → **Save** registers the staged files with the fields and status in one transaction → only then are the old objects removed.
- **UI:** `src/components/program-library/**`, styles in `src/styles/program-library.css`, scoped under `.pl`.
- **Tests:** `tests/e2e/program-library.spec.ts` and journeys J11 to J16 in `tests/e2e/journeys.spec.ts`; lines PL-001 to PL-021 in [`../FEATURE-LIST.md`](../FEATURE-LIST.md) §I.
- **Not in the Ctrl/⌘+K search.** The global search indexes the toolkit only; the library has its own search. Adding the library to it is a possible follow-up, not part of PL1.
