# Codex Review Brief — PL1 — program-library

> Filled from [`docs/templates/CODEX-REVIEW-PROMPT-TEMPLATE.md`](../templates/CODEX-REVIEW-PROMPT-TEMPLATE.md). Point the reviewer at this file ("read and execute `docs/code-reviews/PL1-program-library-review.md`"). The reviewer's returned record is appended below, round by round; the reviewer never writes into the repo.
>
> **Required (D-SYS-1):** this diff touches the approval gate, RLS and schema, private Storage, admin writes and the CSP. **No merge while a Blocking finding stands.**

---

# The brief

You are my independent code reviewer for the Palestine House website.

Read [`AGENTS.md`](../../AGENTS.md) in the repo root **first**. It governs you: review style (serious issues only), the review priorities, the Security / App Router / Supabase / Vercel checks, and the 🔴 **Palestine House gating checks**, any failure of which is blocking. Follow it exactly. This brief adds facts; it does not relax a single rule in that file.

**Scope:** review the branch **DIFF only**, inside the pinned SHA range below, not the whole repo. Only code that ships in a production build, plus the migration and its verification SQL, is in scope. Report **serious issues only**: correctness, security and data safety, secret leaks, broken approval gating, App Router boundary mistakes, Supabase/RLS risks, Vercel/env risks, build breakage. **No style nits. Do not critique the approved copy or the locked design.** Verify every claim against the diff.

**Do not make changes, stage, commit, push, merge, install dependencies, or run migrations.**

## Review target

- Repo: `palestine-house`. **This GitHub repository is PUBLIC.**
- PR: #118 — https://github.com/86400websites/palestine-house-website/pull/118
- Branch: `claude/pl1-program-library` (context only; it is not the review scope)
- Merge-base SHA: `220eacd54a0b3136b0b6c08cac92ec20b84964bb`
- Reviewed head SHA: `e10c2b4582632a60bf85386faf6a13395025ba13`
- **Immutable range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..e10c2b4582632a60bf85386faf6a13395025ba13`**
- Sprint record: [`docs/sprint-prompts/pl1-program-library.md`](../sprint-prompts/pl1-program-library.md)
- Expected changed paths:
  - `supabase/sql/migrations/0037_program_library.up.sql`, `.down.sql`; `supabase/sql/verification/0037_verify_PROD_safe_readonly.sql`, `0037_verify_TEST_db_only.sql`
  - `supabase/sql/migrations/0038_program_library_upload_path.up.sql`, `.down.sql`; `supabase/sql/verification/0038_verify_PROD_safe_readonly.sql`, `0038_verify_TEST_db_only.sql` (added after round 1)
  - `supabase/sql/migrations/0039_program_library_review_r2.up.sql`, `.down.sql`; `supabase/sql/verification/0039_verify_PROD_safe_readonly.sql`, `0039_verify_TEST_db_only.sql` (added after round 2); `0037_verify_PROD_safe_readonly.sql` rewritten to be absence-safe (round 2, finding 5), and the `0037`/`0038` TEST probes given a "superseded by 0039" header note
  - `supabase/sql/migrations/0040_program_library_review_r3.up.sql`, `.down.sql`; `supabase/sql/verification/0040_verify_PROD_safe_readonly.sql`, `0040_verify_TEST_db_only.sql` (added after round 3); `0039_program_library_review_r2.down.sql` given a precondition that refuses while `0040` is applied
  - `supabase/sql/migrations/0041_program_library_review_r4.up.sql`, `.down.sql`, `0042_program_library_guard_scope.up.sql`, `.down.sql`; `supabase/sql/verification/0041_verify_PROD_safe_readonly.sql`, `0041_verify_TEST_db_only.sql`, `0042_verify_PROD_safe_readonly.sql`, `0042_verify_TEST_db_only.sql` (added after round 4); `0040_program_library_review_r3.down.sql` given a precondition that refuses while `0041` is applied; `0039_verify_TEST_db_only.sql`'s four tamper checks made guard-aware
  - `supabase/sql/migrations/0043_program_library_released_reads.up.sql`, `.down.sql`; `supabase/sql/verification/0043_verify_PROD_safe_readonly.sql`, `0043_verify_TEST_db_only.sql` (added after round 5); `0040_verify_TEST_db_only.sql` and `0041_verify_TEST_db_only.sql` run their delete checks under Storage's delete operation
  - `eslint.config.mjs` (restricts who may import `privileged.ts` and read `SUPABASE_SECRET_KEY`, D-PL1-c), `AGENTS.md` and `README.md` (the D-PL1-c/D-PL1-d lines), `supabase/sql/README.md` (the D-PL1-c exception to rules 3 and 4)
  - `src/app/(platform)/program/**` (the landing, `guides/`, `library/`, `layout.tsx`)
  - `src/app/admin/content/page.tsx` (one hub card), `src/app/admin/content/program-library/**`
  - `src/app/api/program-library/**` (two Route Handlers)
  - `src/components/program-library/**`, `src/lib/program-library/**`, `src/styles/program-library.css`
  - `src/lib/workspace-v2/section-href.ts` (new), `src/lib/workspace-v2/content.ts`, `src/components/workspace-v2/pw-guide-reader.tsx` (the Program toolkit's links now point at `/program/guides`)
  - `src/lib/admin/content-actions.ts`, `src/lib/admin/file-actions.ts` (revalidate `/program/guides` too)
  - `next.config.ts` (CSP, scope-change note), `scripts/verify-public-copy.ts` (scan the library dirs, scope-change note)
  - `tests/e2e/**`, `docs/**` (this file, the sprint record, `docs/program-library/**`, FEATURE-LIST, PROJECT-STATUS, ROADMAP, TECH-ARCHITECTURE, SECURITY-CHECKLIST, ENV-VARS-SAFETY)
- Review round: **6**. Round 5 (Codex, `220eacd54a0b3136b0b6c08cac92ec20b84964bb..1ffc7224816a45aef188a91dfc902f1e2a2f8b8f`) asked for changes; its one finding is fixed in `7981b3a` (migration `0043`, the operation-aware delete checks in the `0040`/`0041` probes, PL-018 in journey J14) and `6f873a3` (from the build side's own adversarial check: narrowed claims, the `0043` probe widened to every Storage object operation, a production audit row, a precondition on `0043`'s down), with `e10c2b4` recording the results. Confirm the round 5 finding is closed: an approved admin session cannot download, sign, read the info of, list, copy or move an object that no file row and no upload row names, under any operation Storage defines, while `remove()` and the single delete still delete it; registered and reserved objects keep round 4's rules; members and pending accounts see such an object under no operation. Judge whether the named residuals are acceptable: a link signed before the release works until it expires; the server's key is not bound by RLS (D-PL1-c); leftovers wait for the app's `remove()` or the stale sweep (PROJECT-STATUS §7 #32). Round 4 (Codex, `220eacd54a0b3136b0b6c08cac92ec20b84964bb..b90c9c2bc9bb8e1a99af94d12f10700d95106262`) asked for changes; its three findings are fixed in `50cc8b0` (migration `0041`, the guard-aware `0039` probe, journey J14) and `c9319c8` (migration `0042` and corrected claims, from the build side's own adversarial check), with `1ffc722` recording the results. Confirm each round 4 finding is closed: ① no Storage path (an admin session, a signed upload or upsert token minted at any time, TUS or PUT, the server's key, Storage's own role) can change what identifies a registered object or its bytes, or delete it, and no cleanup path is broken; the save cannot register an object that changed after its check; ② an admin session cannot list, read, download or sign a registered object unless its row is stamped and names that exact id and version; ③ every PROD-safe verification `0037`–`0042` holds on the final schema (`0037` row 5 false by design). Earlier rounds below. Round 1 (an independent Claude agent, `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66`) and round 2 (Codex, `220eacd54a0b3136b0b6c08cac92ec20b84964bb..f7502a7a4445d9bee78dc8edae26c0a1ca0861f8`) both asked for changes; their records and the build side's responses are under *Review records* below. Round 3 (Codex, `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eefb6419a62082de1700626a85ef35ed884d9cdc`) also asked for changes; its four findings are fixed in `94052a6` (migration `0040` and the two library pages) and `21fb47d` (rollback order, verification detail, corrected claims, from the build side's own adversarial check), with `b90c9c2` recording the results. Confirm each round 3 finding is closed: ① an approved admin session can delete only a library object that no file row and no reservation names, and update only an open reservation, so a file in use changes only through the save, and no cleanup path is broken; ② no sequence of removals and declines, sequential or concurrent, leaves the roster without an approved account; ③ no file row is served (to anyone) unless its `attested_at` was set by the trigger from the sealed, accepted upload its save registered, and no session or table write can set it otherwise; ④ before approval, no library or collection title and no library loading text reaches the HTML or RSC of any `/program/library*` address, known or not. Round 2's fixes are commit `c584699` (code and migration `0039`, after three owner decisions: D-PL1-c, D-PL1-d, D-PL1-e), `358b8a8` (tests and docs) and `eefb641` (results and doc corrections; J13 strengthened). **Review the whole range again, not only the fixes**, and confirm each round 2 finding is actually closed: ① an account on the admin roster that is not approved can reach no admin page, action, function or Storage operation (`is_admin()` is roster AND approved); ② nothing a member sees changes until the entry's save commits, and a failed upload or save leaves the published entry as it was; ③ a member's session cannot read a raw path, list, read or sign any library object, and gets a file only as one 60-second link the server signs for the exact checked object version; ④ no session can register an upload the server did not seal, check and accept; ⑤ the production verifications run without error before `0037`, between, after `0039`, and after rollback. Also confirm round 1's three closures still hold.

**Confirm both SHAs resolve and the actual changed-file list matches the expected paths before you review anything.** A mismatch is reported and the review stops.

## Read for context

- [`AGENTS.md`](../../AGENTS.md), in full, first.
- The sprint record above, and [`docs/program-library/README.md`](../program-library/README.md) + [`DEPLOYMENT.md`](../program-library/DEPLOYMENT.md).
- [`docs/PROJECT-STATUS.md`](../PROJECT-STATUS.md) §1, §4, §5 (D-PL1-a, **D-PL1-c, D-PL1-d, D-PL1-e**), §7 (#24–#31), and the PL1 row in [`docs/ROADMAP.md`](../ROADMAP.md).
- [`docs/SECURITY-CHECKLIST.md`](../SECURITY-CHECKLIST.md) §5 RLS · §6 auth/session · §8 Route Handlers · §13 production deployment · **§15 blocking invariants**.
- [`docs/WORKFLOW.md`](../WORKFLOW.md) §14 · [`docs/SUPABASE-MCP-SAFETY.md`](../SUPABASE-MCP-SAFETY.md).
- Existing patterns the diff mirrors: `0029` (the toolkit's bucket, its Storage policies and the compensation contract). Library files deliberately do **not** follow the toolkit's member-signed download: since `0039` they are signed server-side in `src/lib/program-library/privileged.ts` (D-PL1-c, an owner-approved exception to SECURITY-CHECKLIST §4). Judge that module as a privilege boundary.

## Sprint intent

- **Goal and exit condition.** `/program` becomes a two-card landing; the Program toolkit moves unchanged to `/program/guides` (old `/program#topic-…` links forward in the browser); approved members get a Program Library of published films, exhibitions and contacts at `/program/library` and its five collections; admins curate it at `/admin/content/program-library` (drafts, publish, unpublish, custom categories, private files, resumable direct-to-Storage uploads). Done when `0037` to `0043` are applied and verified on TEST (the downs of `0037`, `0039`, `0042` and `0043` rehearsed, `0039`'s, `0042`'s and `0043`'s in rolled-back transactions; `0040`'s and `0041`'s prepared), the checks and the full e2e suite are green on the Preview, and this review approves.
- **Out of scope (by the owner's brief):** bookings, calendars, payments, screening permissions, member submissions, ratings, favourites, any per-user state, Arabic, an admin redesign, public-page changes, proof-number changes, and adding the library to the Ctrl/⌘+K search (it has its own search).
- **Deliberate deviations, already recorded in `PROJECT-STATUS.md`:** migration numbered `0037` (D-PL1-a); verification files named `0037_verify_*`, not `PL1*`; `next.config.ts` and `scripts/verify-public-copy.ts` touched under scope-change notes; FEATURE-LIST §I added as PROPOSED lines.
- **Preview state:** the Vercel Preview of PR #118 (each push deploys its own). The last commit that changes app behaviour is `94052a6`; rounds 4 and 5 change only SQL, tests and docs. Full run on the Preview of `7981b3a`, with two re-runs (see Checks and evidence); J14 on the Preview of `6f873a3`.
- **Database state:** ships `0037` (additive: 4 tables, 1 private bucket, Storage policies, 40 preset categories), `0038` (additive: one admin-only read of a pending upload's reserved path) and `0039` (**not additive**: `is_admin()` becomes roster AND approved for every admin screen, D-PL1-d; it drops the member Storage read policy, `program_library_object_visible()`, `get_program_library_file()`, `admin_finish_program_library_upload()` and the 5-argument save; adds `program_library_is_admin()`, `program_library_file_allowed()`, the service-only `program_library_file_for_user()`, `program_library_seal_upload()` and `program_library_accept_upload()`, the 6-argument save and object-identity columns; revokes `service_role` from the four tables). And `0040` (**not additive**: replaces the Storage update and delete admin policies, adds `program_library_object_releasable()`, restates `admin_remove_admin` (`0024`) and `admin_set_application_status` (`0010`) with one roster lock, a caller re-check and approved-admin guards, adds `program_library_files.attested_at` with a `BEFORE INSERT OR UPDATE` trigger, and restates both file reads to require it). And `0041` (a `BEFORE UPDATE OR DELETE` trigger on `storage.objects`, `program_library_objects_guard`, firing for this bucket only, with its definer function in `public`; the stamp restated to lock the accepted object `FOR SHARE`; `program_library_object_readable()` and a narrowed admin select policy; the delete policy restated to name the admin gate) and `0042` (the guard function narrowed to identity columns). And `0043` (`program_library_object_readable()` restated: an object no file row and no upload row names is visible to an admin session only while Storage runs a delete). All seven applied to TEST; the downs of `0037`, `0039`, `0042` and `0043` rehearsed; `0040`'s and `0041`'s prepared but not run (their DROP confirmations expired). **Deliberately NOT applied to production**: the owner reads row 15 of the 0039 verification (must be 0), then applies `0037` to `0043` in one sitting before merging, and reads row 4 of the `0043` verification after the live smoke (`DEPLOYMENT.md`). Production is on `0034`.

## Standing repo facts (already decided, not new findings)

- **The test suite is not a review command.** `pnpm run test:e2e` needs a deployed Preview and robot credentials. The build side ran it; verify the record, not the run.
- **Public writes are not yet rate-limited or CAPTCHA-verified** (SYS1.5, D-SYS-9, §7 #1). This diff adds no public write.
- **CSP shape before this diff:** `connect-src 'self'`; the YouTube embed origin is the only allow-list extension. **This diff widens `connect-src` by exactly one origin (the project's own `NEXT_PUBLIC_SUPABASE_URL` origin, https only), on `/admin/content/program-library/:path*` only**, as a second `headers()` entry that overrides the global one for those paths. The reason: admin film uploads go straight from the browser to Supabase Storage over TUS, so they never pass through a Vercel function body (4.5 MB cap). Judge whether that is scoped and safe; any wider effect is a finding. Because a CSP belongs to the loaded document, the one in-app entry (the Content admin card) is a plain `<a>` since round 1; the reverse (the wider `connect-src` lingering in the admin's tab after a soft navigation out) was accepted in round 1.
- **Migrations `0027`–`0034` are applied to production and immutable.** `0035`/`0036` belong to the unmerged Darb branch and are applied on TEST only (D-PL1-a).
- **`docs/page-copy/` and `docs/source-assets/` are gitignored.** The library's UI strings come from the owner's approved prototype, which stays off-repo under `output/` (never committed).
- **Accepted exposures, documented:** a member download is a 303 to a 60-second signed URL, whose `Location` necessarily names the bucket and an opaque object path (`entries/{entry id}/{role}/{uuid}.{ext}`); since `0039` the server signs it for the exact checked object version. Storage's CDN may replay a link already opened until the file is replaced or removed (D-PL1-e). The admin editor's browser additionally receives the bucket name and its own reserved object name, to upload into. None of this reaches a member's page or payload.
- **CI's only red step is `pnpm audit --audit-level critical`**: a new critical advisory in `cross-spawn` (via `eslint`, dev-only) that this branch did not introduce (no `package.json` or lockfile change; `main` has the same dependency tree). It is reported to the owner as a separate fix, outside PL1.

## Checks and evidence

- **Round 5:** typecheck and lint ✅ at `7981b3a` and `6f873a3` (no app code changed since round 3; the build was not re-run locally, and Vercel built each Preview).
- **Launch Gate, full `pnpm run test:e2e` on the Preview of `7981b3a`:** 174 passed at the first attempt, 2 on retry (PG-001 `/contact` and `/experience`, connection resets), 1 failed: CT-010 at 320 px (`toBeInViewport`), outside PL1, whose file then passed 17/17 on re-run. That failure stopped the `journeys` project (it depends on the browser projects), and re-run alone on the same Preview it passed **14/14**, J14 with PL-018 included. On the Preview of `6f873a3`: setup 3/3, J14 1/1.
- **Database, TEST only, round 5:** `0043` applied (live function hash equals the repo body); its probe **320/320 `bad=0`**; `0040` 45/45 and `0041` 38/38 re-run with it; `0043_verify_PROD_safe_readonly.sql` all `true` on TEST, and read-only on production (rows 2–3 `true`, row 1 `false` and row 4 `n/a`: not applied); `0043`'s down rehearsed in a self-discarding block; after the hosted journeys, TEST held 0 library objects that nothing names.
- Typecheck `pnpm run typecheck` ✅ · Lint `pnpm run lint` ✅ · Build `pnpm run build` ✅ at `50cc8b0` (typecheck and lint again at `c9319c8`) (local; a production build's `.next/static` holds no `sb_secret_`, and `git grep SUPABASE_SECRET_KEY -- src` lists only `privileged.ts`).
- Copy checker `pnpm exec tsx scripts/verify-public-copy.ts --without-delivery`: 45 checks, 0 failures (recorded at round 1; round 2 changes no copy).
- CI ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)): install, typecheck, lint, build green; **the blocking `pnpm audit --audit-level critical` step is red** on the `cross-spawn` advisory described above (not introduced here).
- **Launch Gate, full `pnpm run test:e2e` on the Preview of `50cc8b0`** (round 4; app code as at `94052a6`): **191 tests · 191 passed at the first attempt · 0 retries · 0 failed** (21.0 min), including J14 (PL-017): status codes only, the app's own upload token 409 on PUT and TUS; the overwrite-capable token PUT 403, TUS create 201 then 403; object id and version unchanged; members keep the original bytes; cleanup deletes the released object. After `0042`, on the Preview of `c9319c8`: J11–J14 4/4, `program-library.spec.ts` 28/28.
- Database, TEST only, round 4: `0041` then `0042` applied; probes `0039` (guard-aware), `0040`, `0041` (38 checks) and `0042` (17) all `bad=0`; every PROD-safe verification `0037`–`0042` on the final TEST schema, all `true` except `0037` row 5 (by design) and `0039` row 15 (TEST's unapproved roster account); `0041`/`0042` verifications read-only on production (absent state, no error). `0042`'s down rehearsed in a self-discarding transaction.
- **Earlier: Launch Gate on the Preview of `94052a6`** (the round-3 code head), specs of `21fb47d`: **190 tests · 190 passed at the first attempt · 0 retries · 0 failed** (20.5 min). PL-008 and PL-010 now also assert that no library or collection title and no library loading text reach an anonymous or pending caller, and that every library address (an unknown one included) gives the pending account one title; PL-010 was run against the round-3 head's Preview too and failed there, as it should.
- **Earlier: Launch Gate on the Preview of `c584699`** (the round-2 code head), non-production database: **190 tests · 190 passed at the first attempt · 0 retries · 0 failed** (19.3 min), covering PL-001…PL-016: `program-library.spec.ts` (PL-015 included, both viewports) and journeys J11 (PL-013/PL-014: real resumable uploads, a save aborted in the network, a retry that reuses the staged upload, an upload Storage refuses), J12 (PL-016: an unapproved account on the roster) and J13 (PL-015: a real 303 download). J13 was then strengthened (unpublish with the file still attached) and re-run alone: passed.
- Database, TEST only, round 3: `0040` applied; `0040_verify_TEST_db_only.sql` 45/45 `bad=0` (checks marked "(regression)" also pass under `0039`; the post-lock caller re-check in `admin_remove_admin` cannot be raced in one session and is covered by inspection); `0039_verify_TEST_db_only.sql` re-run with `0040` in place, 89/89 `bad=0`; `0040_verify_PROD_safe_readonly.sql` 9/9 on TEST and run read-only on production (absent state, no error). TEST left at its baseline.
- Database, TEST only, round 2: `0039` applied; `0039_verify_TEST_db_only.sql` `bad=0`; `0039_verify_PROD_safe_readonly.sql` all `true` except row 15 (one non-robot unapproved account on TEST's roster; production has 0), and run read-only on production (absent state, no error). `0039`'s down rehearsed in a rolled-back transaction: no differences from a rebuild of `0037` + `0038` (one confirmation-gated transitive fingerprint step expired unrun; see the round-2 response). **Production untouched** (on `0034`).
- Visual QA at nine widths, 320 → 1920, on the Preview at round 1; round 2 changes no layout. Screenshots kept outside the repo.

A green run from an **earlier** commit is not evidence for this head.

## Hunt list (PL1-specific, on top of the template's ten)

1. **Approval enforcement.** Every library page (`/program`, `/program/guides`, `/program/library`, `[collection]`) gates on session **and** `is_approved` before any JSX or data read; the pending/declined account gets `PwSectionPending`. `get_program_library_entries()` and `program_library_file_allowed()` re-check `is_approved()` under the caller's session, and the service-only `program_library_file_for_user()` re-checks approval and publication for that same user.
2. **Admin authorization.** Every library admin page calls `isProgramLibraryAdmin()` first and `notFound()`s (the admin layout and the other admin pages use `isAdmin()`); every server action in `admin-actions.ts` re-checks `program_library_is_admin()`; every `admin_*` library function raises 42501 without it. Since `0039`, `is_admin()` is roster AND approved (D-PL1-d): neither an approved non-admin nor an unapproved account on the roster can do anything.
3. **Route isolation and streamed leakage.** No draft, storage path, bucket name or uploader id in any member HTML or RSC payload; no library string in a denied response (anonymous gets only the `/login?next=` instruction). The two Route Handlers answer every refusal with the same 404, `private, no-store`.
4. **RLS and function hardening.** Four tables: RLS on, zero policies, privileges revoked from `anon`/`authenticated`. Every `SECURITY DEFINER` function: `set search_path = ''`, fully-qualified names, revoke from `public, anon` before the grant, narrow returns. Internal helpers granted to no client role.
5. **Draft vs published.** `_program_library_visible` and the published-shape CHECK; unpublishing stops new signed URLs immediately (`program_library_file_allowed()` and `program_library_file_for_user()` re-check visibility on every call). Members hold no Storage policy on the bucket (`0039`), so a member's only read path is the server-signed URL, pinned to the checked object version. Nothing a member sees changes until the save commits.
6. **Private Storage isolation.** The bucket is private; its policies cannot sign or read a toolkit object, and the toolkit's cannot read a library object.
7. **Upload authorization and file replacement.** The browser never chooses the object path, and the server never trusts the browser's copy of it (`0038`). The Storage INSERT policy admits only an approved admin's reserved, not-yet-sealed upload (a minted upload token is a bearer credential until it expires, so object identity is the control). Finish SEALS the upload (service-only: object id and version recorded), checks the magic bytes, then ACCEPTS it (service-only: same object); the upload is only staged. The 6-argument `admin_save_program_library_entry` registers accepted uploads whose object is unchanged, with the fields, status and removals, in one transaction; superseded objects are deleted only after it commits; stale reservations and day-old orphans are reclaimed. Is there any way to overwrite or replace another entry's file, register an upload twice or unchecked, or make a member see a half-saved entry?
8. **Secure download issuance.** 60-second TTL, attachment by default, inline only for a PDF exhibition preview, a sanitized download name, `Referrer-Policy: no-referrer`. The cover stream: image types only, `Vary: Cookie`, sandbox CSP, `private` cache.
9. **Input validation.** zod in the server actions, the database CHECKs as the backstop (HTTPS-only links, no credentials in the authority, email and phone shapes, lengths). `javascript:` and `data:` links impossible anywhere they render.
10. **Secrets.** Nothing beyond `NEXT_PUBLIC_*` in client code. `SUPABASE_SECRET_KEY` is read only in `src/lib/program-library/privileged.ts` (D-PL1-c; `server-only`; ESLint limits its importers to `file-access.ts` and `admin-actions.ts`), only after the caller's own session said yes, never with a caller-supplied user id, and only for `program_library_file_for_user()`, seal/accept and one version-pinned `createSignedUrl`. Any other reader, or any path that reaches the key before the session check, is blocking.
11. **Round 3 (`0040`).** Can an admin session still remove, move or overwrite an object that a file row or a reservation names, through any Storage API, policy or TUS path? Does any cleanup path (save, cancel, stale claim, failed check) delete an object before releasing its row? Can a concurrent decline and removal leave no approved admin? Can a file row get `attested_at` without a sealed, accepted upload of the same path, object id and version, including on the save's repoint (`id = gen_random_uuid()`)? Is `0040`'s down exact, and does `0039`'s down refuse while `0040` is applied? Known and accepted: an entry whose required file is unstamped stays listed while its download fails closed (only after a down and re-apply; `PROJECT-STATUS.md` §7 #31), and the library's static UI labels are in the route's public `/_next/static` bundles (no entry, category or file is).
12. **Regressions.** The Program toolkit at `/program/guides` (six focus areas, deep links, guide reader back links, admin revalidation), the CMS hub, the search index, and the 4 · 22 · 83 numbers.
12. **Round 4 (`0041`, `0042`).** Can any writer change what identifies a registered object (bucket, name, id, version, archive, delete marker, size) or delete it: an upsert token minted while the reservation was open, TUS finalisation, a move or copy, a versioned archive, the server's key, Storage's role? Is anything an app path needs now refused (upload, renewal, the upload check's read, cancel, stale claim, the save's post-commit delete)? Can the save register an object that changed after its check (the stamp's `FOR SHARE` lock; the race itself is covered by inspection only)? Can an admin session read a quarantined or superseded object through list, info, download or a signed URL? Are the downs exact and in order (`0040`'s refuses while `0041` is applied)? Known and accepted: the SQL Editor's own role may drop the guard (`supautils.drop_trigger_grants`), as `0041`'s down does; an upload token cannot be revoked, so one minted for a released path can still create an orphan, which the 24-hour clean-up removes.
13. **Round 5 (`0043`).** Can an admin session see an object nothing names under any Storage operation other than the two deletes (check `src/http/routes/operations.ts` at the Storage version both projects run)? Does any app path now fail: the upload check's sign of a sealed upload, cancel, the stale claim, the sweep, the save's cleanup? Can any client choose `storage.operation`? Are the residuals named honestly in `DEPLOYMENT.md`, the README and §7 #32?

## Safety lines (restated, never weakened)

- Never open, read, echo or copy `.env.local` or any live-value env file. Report a suspected secret by **file, line and type** only.
- Env vars and services by **name** only. Production Supabase is **read-only** from here.
- **This repository is public.** Nothing in your returned record may carry identities, account emails, gated content, Storage object paths, project refs or dashboard deep links.

## What to return

A paste-ready record: **Confirmed range** · **Scope match** · **Files and context inspected** · **Commands and evidence**, then one block per finding (Severity · Merge call · Location · Issue · Why it matters · Failure scenario · Suggested fix · Confidence), then exactly one verdict:

> **Verdict: [APPROVE / REQUEST CHANGES]** — [one-line reason].
> Reviewed range: `[the immutable range pinned under Review target above]` · Reviewed by [REVIEWER] on [DATE].

If there is nothing to report, say **No findings** and list the gating, secret, storage, build and Preview paths you actually verified. **A bare approval is not a review.**

---

## After the review

- [ ] Append the returned record below, each round with its own range.
- [ ] Blocking findings are fixed on this branch; Should-fix items fixed or explicitly deferred (owner, reason, residual risk) into `PROJECT-STATUS.md` §7 or `POST-LAUNCH-BACKLOG.md`.
- [ ] Any substantive change after the reviewed head invalidates the approval: re-review the new head. The one exemption is a commit that only appends a review record.
- [ ] Before merging: the reviewed head is still the PR head; row 15 of `0039_verify_PROD_safe_readonly.sql` reads 0; `0037`, `0038`, `0039` and `0040` are applied in one sitting and verified on production (`DEPLOYMENT.md`), with `0040`'s rows 8 (0) and 9 (1 or more) read.

---

# Review records

## Round 1 — independent Claude agent (fresh context) · 2026-12-21 · REQUEST CHANGES

**Confirmed range:** `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66`. Both SHAs resolve, and `220eacd` is an ancestor of `eeb97b6` (14 commits). `220eacd` is the tip of `origin/main`; the local `main` ref is stale. The working tree's HEAD `1dd99a7` differs from `eeb97b6` only by `docs/code-reviews/PL1-program-library-review.md`, which is outside the range.

**Scope match:** Yes. 62 files changed, all inside the expected paths: the 0037 up/down migration and its two verification files, `src/app/(platform)/program/**`, the admin hub card plus `admin/content/program-library/**`, the two route handlers under `api/program-library`, `components/program-library/**`, `lib/program-library/**`, `program-library.css`, `section-href.ts`, `content.ts`, `pw-guide-reader.tsx`, `content-actions.ts`, `file-actions.ts`, `next.config.ts`, `verify-public-copy.ts`, `tests/e2e/**` and `docs/**`. Nothing unexpected.

**Files and context inspected:**
- Context: `AGENTS.md` (review style, priorities, gating checks) and the brief.
- Database: `0037_program_library.up.sql` (all of it), `0037_program_library.down.sql`, `0037_verify_TEST_db_only.sql`, `0037_verify_PROD_safe_readonly.sql` (checked for any write statement; none), and the existing `resources` bucket policies in 0017 and 0029 (for bucket isolation).
- Admin writes and uploads: `lib/program-library/admin-actions.ts`, `tus-upload.ts`, `files.ts`.
- Member reads and file access: `file-access.ts`, `data.ts`, `validation.ts` (URL, email and phone rules), and the two route handlers.
- Pages: every page under `(platform)/program/**` (landing, guides, library, `[collection]`, `layout`, `loading`), `(platform)/layout.tsx`, `lib/auth/profile.ts`, and every admin page under `admin/content/program-library/**` plus the hub `admin/content/page.tsx`.
- Components: the upload and save flow in `pl-editor.tsx`, `pl-hash-forward.tsx`, link rendering in `pl-entry-parts.tsx`, and the `"use client"` / `server-only` markers across `components/program-library` and `lib/program-library`.
- Program toolkit regressions: `section-href.ts`, the search-index change in `content.ts`, the reader back link, and admin revalidation.
- Other: the `next.config.ts` CSP and headers diff, and J11 in `tests/e2e/journeys.spec.ts` plus `program-library.spec.ts` (to see which navigation paths are covered).

**Commands and evidence:**
- `git rev-parse`, `git merge-base --is-ancestor`, `git log`, `git diff --stat` and `git show` over the pinned range.
- `pnpm run typecheck` exited 0; `pnpm run lint` exited 0. Both ran at `1dd99a7`, whose code is identical to `eeb97b6`.
- Read-only SELECTs on the non-production project only; production was not touched:
  - All 16 `%program_library%` functions have `search_path=""`. Every one except `_program_library_text` is SECURITY DEFINER, and that one is not executable by any client role.
  - `anon` can execute none of the 16. `authenticated` can execute none of the three `_`-prefixed helpers.
  - All 4 tables have RLS on, 0 policies, and no SELECT privilege for `anon` or `authenticated`.
  - The bucket exists and is private.
- Verified clean, no finding:
  - Every library page runs its own `is_approved` check before any data read or JSX, falling back to `PwSectionPending`.
  - Every admin page calls `isAdmin()` and then `notFound()` as its first statement. Every server action re-checks `is_admin`, and every `admin_*` function raises 42501 first.
  - Member RPCs re-check `is_approved()` and visibility on every call.
  - Member payloads (`PlEntry`) carry no storage path, bucket, draft or uploader id.
  - Both route handlers answer every refusal with the same 404 and `private, no-store`.
  - The cover route sends only the three image types, with `Vary: Cookie`, a sandbox CSP and `private` caching.
  - The file route issues a 60-second signed URL as an attachment with a sanitized name, inline only for an exhibition PDF, and sends `Referrer-Policy: no-referrer`.
  - Links are rebuilt through `validHttpsUrl` and backed by a database CHECK, so `javascript:` and `data:` links are impossible.
  - The bucket policies are isolated from the `resources` bucket in both directions.
  - Begin/finish/cancel run under row locks, so a second finish returns P0002.
  - No service-role key and no non-`NEXT_PUBLIC_*` env var appears in client code.
  - The down migration refuses to run while entries or objects exist.
  - The toolkit's deep links, search index and revalidation all point at `/program/guides`.

---

### Finding 1: The upload CSP only applies when the editor is loaded with a full page load; reaching it from the Content hub link blocks every upload

- **Severity:** Medium (functional; it fails closed and is not a security weakness)
- **Merge call:** Fix before merge
- **Location:**
  - `next.config.ts`: the second `headers()` entry, `source: "/admin/content/program-library/:path*"`.
  - `src/app/admin/content/page.tsx` lines 100–101: the hub renders the new card as a `next/link` `<Link href="/admin/content/program-library">`.
- **Issue:** A CSP header belongs to the document that was loaded. A client-side (soft) `<Link>` navigation from `/admin/content` to `/admin/content/program-library` fetches only the RSC payload, so the page keeps the global `connect-src 'self'`. The editor's TUS POST and PATCH requests to the Supabase origin are then blocked by the CSP. `tusUpload` sees this as a network error, retries for about 39 seconds, and the editor shows "The upload did not finish." The hub card is the only in-app way into the library.
- **Why it matters:** Cover, promo, film and exhibition uploads (the sprint's core admin feature) fail on the normal click path and only work after a reload or a typed URL. For a new entry, the draft is already created before the upload fails.
- **Failure scenario:** An admin opens Content, clicks "Program Library", then "Add film", picks a cover and a film, and clicks Publish. The draft is created, the browser blocks the upload under its CSP, and the admin sees an upload error on every attempt. The e2e suite misses this: J11 and `program-library.spec.ts` open the editor with `goto(BASE…)`, a full page load that gets the scoped header.
- **Suggested fix:** Make every entry into the scoped path a full page load. The smallest change is a plain `<a href>` (or `reloadDocument`) for this one hub card. A defensive alternative is for the editor to detect a blocked or failed create request and reload. Add an e2e step that reaches the editor by clicking from `/admin/content` and then uploads.

  The reverse also happens: a document first loaded inside the editor and then soft-navigated elsewhere keeps the wider `connect-src`. That only affects the admin's own tab and the project's own origin, so it is acceptable, but it should be noted alongside the scope-change.
- **Confidence:** High

### Finding 2: `finishUploadAction` checks and deletes the object path the client sends, not the path the database reserved

- **Severity:** Low
- **Merge call:** Should-fix (or record as a deferral)
- **Location:** `src/lib/program-library/admin-actions.ts` lines 295–358.
  - `finishSchema` accepts `objectName` from the client and checks only its shape against `OBJECT_RE`.
  - `headBytes(supabase, objectName)` runs the magic-byte check on that object.
  - `abandon()` calls `removeObjects(supabase, [path, objectName])`.
- **Issue:**
  - `objectName` is never tied to `uploadId`. The magic-byte check can therefore run on a different object from the one `admin_finish_program_library_upload` then registers.
  - Every failure path deletes the client-named object, even when `admin_cancel_program_library_upload` returned no row (the upload was already finished or claimed).
- **Why it matters:** This breaks the brief's contract that finish "checks size and magic bytes before repointing" and that "a working published file is never removed". It is not a privilege escalation: only admins reach it, and `program_library_delete_admin` already lets an admin delete any object in the bucket.
- **Failure scenario:**
  - A finish call is repeated after the first one already registered the file, for example a retried request after a timeout. If the second call's `headBytes` fails transiently, `abandon` removes `objectName`, which is now the entry's live file. The file row stays, and members get a broken download.
  - A crafted call that pairs a pending `uploadId` with another entry's live object passes the byte check on the wrong object. Any later failure in that call then deletes the other entry's live file.
- **Suggested fix:** Have the database return the reserved path, by extending `admin_finish` or adding an admin-gated lookup by `uploadId`, and use that path for `headBytes`; or refuse when `objectName` differs from it. In `abandon`, remove only the path `admin_cancel_program_library_upload` returned, and never `objectName`.
- **Confidence:** High on the code behaviour; the realistic likelihood is low.

### Finding 3: Uploads that take more than 2 hours probably cannot finish

- **Severity:** Low
- **Merge call:** Follow-up (document or defer)
- **Location:**
  - `src/lib/program-library/tus-upload.ts` lines 8–17 (the header comment states "the token 2 hours") and lines 204–213 (a 4xx is not retried).
  - `beginUploadAction` mints one token with `createSignedUploadUrl` and has no way to renew it.
- **Issue:** Storage checks the `x-signature` token on resumable requests. Once it expires mid-upload, PATCH requests get a 4xx. `tusUpload` treats that as final, and the editor then cancels the reservation and deletes the bytes already sent. The film ceiling is 50 GB, so any upload slower than about 7 MB/s for that size runs past 2 hours.
- **Why it matters:** The sprint promises resumable uploads of many-gigabyte films. In practice, large films on ordinary home upload links may never finish, and each attempt throws away everything already sent.
- **Failure scenario:** An admin uploads a 20 GB film over a 20 Mbit/s link, which takes about 2.2 hours. After 2 hours the PATCH requests are refused, the upload is cancelled and the object is removed.
- **Suggested fix:** Either re-mint the token for the same reserved upload and retry once on 401/403, or state the practical size and time limit in `DEPLOYMENT.md` and the editor. Confirm the exact behaviour on TEST with a slow, throttled upload.
- **Confidence:** Medium. That Storage checks token expiry on each resumable request is inferred from Supabase's documented 2-hour signed-upload lifetime; it was not observed directly.

---

No gating, RLS, function-hardening, draft-leakage, secret or server/client-boundary failures were found. All 🔴 gating checks hold for the new routes, RPCs and Storage policies.

> **Verdict: REQUEST CHANGES** — the gating and data safety are sound, but the scoped upload CSP does not take effect when an admin reaches the editor by the normal in-app click from the Content hub, so uploads fail on that path. Fix Finding 1, and preferably Finding 2, then re-review the new head.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66` · Reviewed by an independent Claude agent (fresh context) on 2026-12-21.

### Build-side response to round 1 (fixes at `1b643bc`)

All three findings were checked against the code and accepted. None was Blocking; Finding 1 was fix-before-merge.

- **Finding 1 (Medium) — fixed.** `src/app/admin/content/page.tsx`: the Program Library card is a plain `<a href>` (a `fullLoad` flag on that one entry), so arriving from the hub loads a new document with the scoped CSP. The other cards keep `<Link>`. Navigations inside the manager and editor stay within the already-wide document. J11 now starts at `/admin/content`, clicks the card, switches to Artists and uploads; it asserts the TUS POST and PATCH happen with no CSP console error. The reverse case (the wider `connect-src` lingering after a soft navigation out) is accepted as the reviewer suggested and noted in `DEPLOYMENT.md`.
- **Finding 2 (Low) — fixed.** New migration `0038_program_library_upload_path` (0037 is applied on TEST and was not edited): `admin_get_program_library_upload(uuid)` returns a pending upload's reserved path, role and extension; `SECURITY DEFINER`, `search_path = ''`, `is_admin()` first, revoked from `public, anon`, granted to `authenticated`, with a post-condition. `finishUploadAction` now takes path, role and extension from it, refuses (and releases the reservation) when the browser's `objectName` differs, runs the byte check on the reserved path, and `abandon()` removes only the path `admin_cancel_program_library_upload` returned. An already-finished upload has no reservation, so a repeated finish returns early and deletes nothing.
- **Finding 3 (Low) — fixed, not exercised end to end.** `tusUpload` takes a `renewToken` callback. On a 401/403 it asks `renewUploadTokenAction` (admin-gated; re-signs the same DB-reserved path) for a fresh token, re-reads the offset with HEAD and carries on; up to 12 renewals (the 24-hour upload URL), and it gives up when a refusal follows a renewal with no bytes gained. Unproven without a 2-hour upload: recorded as PROJECT-STATUS §7 #25.
- **TEST database:** `0038` applied; `0038_verify_TEST_db_only.sql` returned exactly its expected message (admin reads own reservation=true · unknown id rows=0 · approved read refused 42501 · anon exec=false · auth exec=true); its down ran inside a rolled-back transaction; `0038_verify_PROD_safe_readonly.sql` reads `ok = true` on TEST. Production untouched.

## Round 2 — Codex · 2026-12-21 · REQUEST CHANGES

*Pasted by the owner; reproduced as returned, with its tables restored to Markdown.*

**Confirmed range**

`220eacd54a0b3136b0b6c08cac92ec20b84964bb..f7502a7a4445d9bee78dc8edae26c0a1ca0861f8`

Both SHAs resolve. The supplied base is the merge-base of the two commits. The range contains 17 commits. The checked-out branch is claude/pl1-program-library. Its subsequent commit changes only the review brief. All implementation findings below refer to the pinned head.

**Scope match**

Confirmed. All 67 changed files fall within the expected paths. No dependency, lockfile, environment file, unrelated migration or public marketing page change was found.

**Files and context inspected**
- AGENTS.md, the PL1 review brief and round-1 record, the sprint record, deployment and rollback instructions, and the specified project status, roadmap, security, workflow and Supabase safety sections.
- Both migrations, both down scripts and all four verification scripts for 0037 and 0038.
- Existing authorization and Storage patterns in 0003, 0010, 0017, 0024, 0029 and the toolkit download action.
- All changed Program pages, admin pages, file Route Handlers, Program Library components and data-layer modules, including the editor, upload client, validation and server actions.
- CSP configuration, toolkit navigation, search, reader links, admin revalidation, stylesheet scope, copy checker and e2e coverage.

**Commands and evidence**

| Check | Result |
|---|---|
| SHA resolution, merge-base, commit count, changed-file inventory | Passed |
| Comparison of 1b643bc with the reviewed head | Application code and tests identical. Migration change limited to comments. New read-only verification SQL inspected separately. |
| TypeScript with --noEmit --incremental false | Passed |
| ESLint with --no-cache over application code, configuration, copy checker and e2e tests | Passed |
| Copy checker with --without-delivery | 45 checks passed. Private delivery comparisons excluded. |
| Added-line secret and unsafe HTML scan | No suspected credential or unsafe HTML insertion found |
| Static SQL inspection | Four RLS-enabled tables, five Storage policies, 17 functions with pinned search paths, 16 SECURITY DEFINER functions and three internal helpers revoked from client roles |
| Mocked upload renewal and finalization | Passed the reserved-path, cancellation, repeated-finish and token-renewal cases described below |
| Mocked multi-file editor save | Reproduced Finding 2 |

The local pnpm exec invocation failed during package-manager fetching. The checks above ran successfully using the repository's already-installed executables, without installing dependencies.

The sprint record reports a successful build and a Preview run at 1b643bc with 186 tests, 184 passing initially, two passing on retry and zero failures. The reviewed head preserves that application code. The recorded critical dependency audit failure is unrelated to this diff.

I did not rerun the production build, deployed e2e suite or database probes. No migration was executed. No repository files were changed, staged, committed or pushed.

**Round-1 closure**

| Finding | Result | Evidence |
|---|---|---|
| 1. Hub navigation prevents upload CSP taking effect | Closed | src/app/admin/content/page.tsx:76–87,106–118 uses a plain anchor for the library card. J11 at tests/e2e/journeys.spec.ts:1031–1035,1067–1081 enters through that card and checks the TUS requests and CSP errors. |
| 2. Finish trusts the browser's object name | Closed | src/lib/program-library/admin-actions.ts:305–315,371–412 obtains the reservation from 0038, compares the supplied name, checks the reserved bytes and deletes only database-returned paths. Mocked mismatches, failed reads, lost cancellation races and repeated finishes behaved correctly. |
| 3. Long uploads cannot renew authorization | Closed at code level | admin-actions.ts:323–337 accepts an upload ID and signs only the database-reserved path. tus-upload.ts:217–237 renews on 401/403 and resumes from HEAD. Simulated 401 and 403 interruptions resumed correctly. Repeated refusal without progress stopped. A real upload exceeding two hours remains unverified under §7 #25. |

### Finding 1 — An unapproved administrator can access and manage the Program Library

- **Severity** — High · **Merge call** — Blocking · **Confidence** — High
- **Location** — src/app/admin/content/program-library/page.tsx:19 · src/app/admin/content/program-library/new/page.tsx:16 · src/app/admin/content/program-library/[id]/page.tsx:22 · src/lib/program-library/admin-actions.ts:55–64 · supabase/sql/migrations/0037_program_library.up.sql:445–488,562–570,607,622,675,728,885,940,1017,1082,1104 · supabase/sql/migrations/0038_program_library_upload_path.up.sql:40–46
- **Issue** — The PL1 admin pages, server actions, admin RPCs and privileged Storage policies check admin membership without checking profile approval. The file-resolution RPC also independently authorizes an admin regardless of approval. The existing is_admin() definition in 0003_admins_helpers.up.sql:22–34 checks only membership in admins. The existing 0024_admin_management_rpcs.up.sql:60–71 permits adding an existing account without requiring approval. These authorization states can therefore diverge.
- **Why it matters** — The sprint explicitly requires approved administrators. The repository's blocking gate requires both approval and admin authorization. An unapproved admin retains access to drafts, private contact information, files and publishing operations.
- **Failure scenario** — An existing account is added to the admin roster before approval, or an administrator's application is subsequently declined while their admin membership remains. The member pages deny access, but the new management pages, privileged RPCs and Storage policies still authorize that account.
- **Suggested fix** — Require both is_approved() and is_admin() throughout PL1's privileged paths, including page-level guards, server actions, database functions, file resolution and admin Storage policies. Ship the SQL correction through a new migration. Add a TEST case with admin membership and is_approved = false. Verify denial across pages, RPCs, uploads, downloads and publication operations.

### Finding 2 — Moving a published entry to draft can publish its replacement files

- **Severity** — High · **Merge call** — Blocking · **Confidence** — High
- **Location** — src/components/program-library/pl-editor.tsx:306–357,412–418,429–438 · src/lib/program-library/admin-actions.ts:397–413 · supabase/sql/migrations/0037_program_library.up.sql:418–433,1036–1064 · Routes /admin/content/program-library/[id] and /api/program-library/*
- **Issue** — The editor completes each upload and immediately repoints its live file row before saving the entry's requested publication status. The finish RPC preserves the entry's existing published status. The previous object is then deleted. When a later upload or the final entry save fails, the already-completed replacements remain attached to the published entry.
- **Why it matters** — Files intended for a draft can become accessible to members. A failed save can also permanently replace a previously working published file despite the administrator receiving an error.
- **Failure scenario** — An administrator edits a published film, selects a replacement cover and film, then confirms Move to draft. The cover succeeds and the film upload fails. I reproduced the following sequence using the pinned editor code with mocked upload operations: 1. Begin cover upload. 2. Finish cover upload. 3. Begin film upload. 4. Cancel failed film upload. 5. No draft save occurs. The SQL leaves the entry published with the replacement cover. The previous cover has already been scheduled for deletion.
- **Suggested fix** — Keep verified uploads staged until the entry save commits. Apply the file replacements, removals, metadata and publication status together in one database transaction. Delete superseded objects only after that transaction succeeds. Add regression coverage for a failed second upload, failed final save and moving a published entry to draft with replacement files. Verify member visibility throughout each operation.

### Finding 3 — Approved members can obtain raw file paths and issue longer-lived signed URLs directly

- **Severity** — High · **Merge call** — Blocking · **Confidence** — High
- **Location** — supabase/sql/migrations/0037_program_library.up.sql:452–459,546–573 · src/lib/program-library/file-access.ts:53–90 · /api/program-library/file/[id]/[role] and /api/program-library/media/[id]/cover
- **Issue** — get_program_library_file() returns the raw Storage path and is executable by authenticated. An approved member can invoke that RPC independently of the Next.js Route Handler. The member Storage SELECT policy also permits direct signing of visible objects. Supabase documents that SELECT authorizes signed-URL creation, that callers specify the expiry, and that existing signed URLs remain usable independently of subsequent policy checks. (Storage permissions · Signed URL reference · Storage access control)
- **Why it matters** — The accepted exposure in the brief covers the opaque path inside the application's 60-second redirect. These additional database and Storage permissions expose raw paths independently, including covers, and allow members to choose a longer authorization lifetime. The application enforces 60 seconds only on requests that pass through its own handler.
- **Failure scenario** — An approved member obtains a signed URL with a longer lifetime while an entry is published. The administrator subsequently moves the entry to draft, retaining its file for later republication. Existing directly issued URLs can continue serving that file beyond the documented 60-second window.
- **Suggested fix** — Separate member-facing authorization from privileged path resolution and signing. Restrict raw path access and signing to a narrowly scoped server-side mechanism that checks the caller's current approval and the entry's publication status and enforces the fixed expiry. Verify that an ordinary approved session cannot independently retrieve raw file metadata or mint arbitrary-duration URLs.

### Finding 4 — Direct upload finalization bypasses the server's file-content check

- **Severity** — Medium · **Merge call** — Fix before merge · **Confidence** — High
- **Location** — src/lib/program-library/admin-actions.ts:387–399 · supabase/sql/migrations/0037_program_library.up.sql:1005–1068
- **Issue** — The magic-byte validation exists exclusively in finishUploadAction. The underlying SECURITY DEFINER finalization RPC is executable by authenticated admins and checks the reserved object and its size without requiring evidence that the server performed content validation.
- **Why it matters** — The database can register an invalid replacement through a direct administrative RPC call. The round-1 reserved-path correction protects the server action, while the database still exposes an independent finalization path.
- **Failure scenario** — An authorized admin integration or modified client completes a reserved upload with incorrectly formatted content of the expected size and invokes the finalization RPC directly. The file row is repointed without the content check that the normal editor performs. This requires administrative access. It does not grant ordinary members write access.
- **Suggested fix** — Restrict final registration to a trusted server-side operation, with a verifiable validation result tied to the reservation and uploaded object. Incorporate this into the atomic save correction from Finding 2.

### Finding 5 — The production verification script fails before installation and after rollback

- **Severity** — Medium · **Merge call** — Should-fix before deployment · **Confidence** — High
- **Location** — supabase/sql/verification/0037_verify_PROD_safe_readonly.sql:4–7,66–78 · docs/program-library/DEPLOYMENT.md:25,58
- **Issue** — Checks 8 and 9 directly reference tables and a function created by 0037. When those objects are absent, PostgreSQL cannot resolve the references. The deployment guide promises that running the verification before installation or after rollback returns negative ok results.
- **Why it matters** — The prescribed production verification procedure fails precisely when the owner is confirming that the migration is absent or that rollback succeeded.
- **Failure scenario** — The owner completes the documented rollback and executes the production verification script. The category and completeness queries raise missing-object errors, preventing the promised verification result.
- **Suggested fix** — Provide an absence-safe, read-only catalog verification for pre-installation and post-rollback checks. Run the data-integrity queries only after confirming the required objects exist. Rehearse both states on TEST.

**Other checks verified**
- The four member page implementations check the caller's profile before rendering protected content or reading library entries.
- The member listing RPC enforces approval and published visibility. The member-facing DTO and search implementation omit draft records, raw Storage paths and uploader identifiers.
- All four new application tables enable RLS, have no client policies and revoke direct client table privileges.
- The two buckets have distinct policy predicates. Neither toolkit proof numbers nor dormant-table permissions changed.
- The normal file handler uses a 60-second signed URL, sanitized attachment names, PDF-only exhibition preview and no-referrer. Both handlers use uniform no-store 404 responses for their explicit refusals.
- The cover handler restricts image content types and sets private caching, Vary: Cookie and sandbox CSP.
- The CSP change is confined to the designated admin route pattern in production configuration.
- The toolkit move preserves the explorer, guide routes, search destinations, reader back links and CMS revalidation. The partial copy checker confirms 4 sections, 22 focus areas and 83 templates.
- Existing test coverage does not establish the mixed approval/admin case or failed multi-file replacement safety. J11 removes its cover when unpublishing, so its subsequent 404 also does not independently establish denial for a retained draft file.

> **Verdict: REQUEST CHANGES** — The three round-1 fixes are present, but approval enforcement, draft-file visibility and server-controlled download issuance still have blocking gaps.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..f7502a7a4445d9bee78dc8edae26c0a1ca0861f8` · Reviewed by Codex on 2026-12-21.

### Build-side triage of round 2

All five findings were checked against the code and hold: `is_admin()` (0003) tests admin membership only, and every PL1 privileged path relies on it alone; the editor registers each finished upload before the final save; `get_program_library_file()` returns a raw path to any approved session and `program_library_select_approved` lets that session sign; the finish RPC is callable directly by an admin session; checks 8 and 9 name 0037's objects directly. Fixes follow below, round by round.

### Build-side response to round 2 (fixes at `c584699`, tests at `358b8a8`)

The owner decided three questions the fixes raised, on 2026-12-21 (`PROJECT-STATUS.md` §5): **D-PL1-c**, the server may use the Supabase secret key for Program Library files and upload checks, and only there; **D-PL1-d**, an admin must be approved, everywhere; **D-PL1-e**, Storage's CDN may replay a signed link already opened until the file changes (accepted risk). Everything ships in one new migration, `0039_program_library_review_r2` (up, exact down, production-safe verification, TEST-only probe). `0037` and `0038` are not modified.

| Finding | Fix | Proof |
|---|---|---|
| 1. Unapproved admin | `is_admin()` = on the roster **and** `is_approved()` (D-PL1-d), so every `/admin/*` page refuses that account. The library's pages and actions ask `program_library_is_admin()` (`src/lib/program-library/admin-gate.ts`), and the parent `/admin` layout's `is_admin()` now requires approval too; every `admin_*` library function and the four admin Storage policies use it too | TEST probe (an unapproved account put on the roster): refused by the admin gate, every library function (list, categories, entry, upload read, remaining, save, unpublish, begin, cancel, stale claim), approving its own application, adding an admin, and every Storage read and write; the key gives it nothing and cannot seal for it. **J12 / PL-016** on the Preview: the pending robot put on the roster gets the not-found page (under a soft-404 200, as AC-006 records) on four admin pages (the library manager, its new-entry editor, the content hub and approvals) with no admin string in the HTML or RSC, `false` from both admin checks, an empty list, 42501 from begin, unpublish, save and the stale claim, and nothing from Storage; it is then removed (roster back to its baseline, checked in the database) |
| 2. Replacements before the save | Finishing an upload no longer touches the entry: the server **seals** the reservation (object present at the reserved name and size; no new token can be issued), checks the first bytes, then **accepts** it, recording the object's id and version. The new 6-argument `admin_save_program_library_entry(…, p_uploads uuid[])` registers accepted uploads together with the fields, the status and the removals in one transaction, refusing any upload that is not ready, belongs to another entry, duplicates a role or whose object changed. The paths it replaces come back to the server, which deletes them only after the commit. A failed save keeps the staged upload, and the next save reuses it | TEST probe: eleven save refusals (five uploads, a null, the same upload twice, a new entry with an upload, another entry's upload, sealed but not accepted, an upload for a removed role, two covers, an object rewritten after its accept, an unknown upload, a publish that is not ready with a cover staged) together leave the probe's state fingerprint unchanged (each probe entry's title and publish state, its file rows with path and version, and each upload's seal and accept stamps), and the staged cover stays staged; then a LIVE entry moved to draft with a replacement cover in one save: the file row becomes the new object with its identity, the entry is a draft, a member is refused, and after republishing the member gets the new object, pinned to its version (a rewritten or missing object is then refused). **J11 / PL-014** on the Preview: with cover B uploaded, the save request aborted in the network: "Something went wrong", members still get cover A's bytes; the same click again uploads nothing new and members then get cover B; cover C's upload refused by Storage: "The upload did not finish", no save request leaves the browser, members still get cover B. After the journeys, TEST holds no object at all: each replaced object was deleted after its save |
| 3. Members could read paths and sign | `get_program_library_file()` and the member Storage read policy are **dropped**. A member's session can call only `program_library_file_allowed(entry, role)`, a boolean. Then `src/lib/program-library/privileged.ts` (D-PL1-c: the one module that reads `SUPABASE_SECRET_KEY`, importable only by `file-access.ts` and `admin-actions.ts`, ESLint-enforced) calls the service-only `program_library_file_for_user()`, which re-checks approval and publication for that same user and joins `storage.objects` on the recorded id and version, and signs **one 60-second URL pinned to that version** | **PL-015** (read-only spec, both viewports): the approved partner's session gets `false` for a missing entry; `file_for_user`, seal, accept and the retired read all refuse with no data; the file table refuses; Storage lists nothing and signs nothing. **J13** on the Preview: a published exhibition PDF reaches the member as a 303 (`no-store`, `no-referrer`) to a link whose token lives exactly 60 s and names that entry's exhibition object, which serves exactly the uploaded bytes; the member, knowing that path, can neither sign nor download it; unpublished with its file still attached, the route answers 404 and the yes/no answers no. **J11**: the file route refuses a cover (covers only stream same-origin) |
| 4. Finish bypassing the content check | Seal and accept (`program_library_seal_upload`, `program_library_accept_upload`) are executable by `service_role` only; the save accepts only uploads in the accepted state, with the object identity unchanged. An admin session calling the database directly cannot register bytes the server never checked. The four library tables are revoked from `service_role` too, so the key reaches them only through these functions | TEST probe: a signed-in session calling seal or accept is refused (execute is granted to `service_role` only, so an admin's session, the same `authenticated` role, is refused alike); the key cannot seal for an unapproved admin or a non-admin actor, nor seal an unknown, missing, wrong-size or unversioned object, nor seal twice, nor accept before the seal or after the object was rewritten; a save naming a sealed-but-not-accepted upload is refused; the key reads no library table directly |
| 5. Production verification failing when absent | `0037_verify_PROD_safe_readonly.sql` reads the library's tables only through `query_to_xml` after `to_regclass` finds them; `0039_verify_PROD_safe_readonly.sql` is written the same way and adds a four-row integrity audit (13: registered files still the exact checked object; 14: orphans; 15: unapproved accounts on the roster; 16: uploads in flight) | Run read-only **on production** (nothing applied there): no error, the 0037/0039 rows read `false` as "not applied", row 15 reads **0**. On TEST (applied): every row `true` except row 15, which counts one non-robot unapproved account on TEST's roster (production has none) |

**Database evidence (TEST only; production untouched, still on `0034`).** `0039` applied; `0039_verify_TEST_db_only.sql` returned `PROBE 0039 bad=0` across its checks. The down was rehearsed inside a rolled-back transaction: every body it restores is byte-identical to the `0037`/`0038`/`0003` source, and compared object by object (definition and ACL) with a rebuild from the `0037` + `0038` statements TEST itself recorded, it left **no differences**; constraints, indexes, bucket and table ACLs matched the pre-`0039` fingerprints. Two TEST-only quirks surfaced and are recorded as §7 #30: TEST's `0037` was stored with its comments stripped from three function bodies, and TEST's `is_admin()` with CRLF line endings, so a byte fingerprint of TEST needs normalising (the logic is identical). One last transitive check (that rebuild compared with the original pre-`0039` fingerprint in its original collation) needs a confirmation for its `DROP`s that expired while the owner was away; it was **not** run.

**Checks.** typecheck ✅ · lint ✅ · build ✅ (at `c584699`; `358b8a8` changes tests and docs only). On the Preview of `c584699`: `program-library.spec.ts` 28/28 (both viewports, PL-015 included); J11, J12 and J13 each passed. **Full Launch Gate on the same Preview: 190 tests, 190 passed at the first attempt, 0 retries** (19.3 min). TEST was left at its baseline: two robot drafts, no files, no objects, the admin roster unchanged. After that run, a fact-check of these docs against the code (four checkers, each finding challenged by a second agent) corrected several statements and found one test gap: J13 moved its entry to draft in the same save that removed its file, so its 404 did not show that a draft alone shuts the route. J13 now unpublishes with the file still attached and asserts the 404 and the member's "no" before removing the file; re-run on the same Preview (after re-signing the robots, whose stored sessions AC-010 ends): passed.

**Residuals, recorded in `PROJECT-STATUS.md` §7:** CDN replay of an opened link (D-PL1-e, #28); a 60-second link cannot resume a stalled multi-GB download (#28); last-writer-wins edits and a possible duplicate draft on a lost create (#29); the key can still execute the internal helpers, and upload tokens minted before `0039` stay valid until they expire, though nothing uploaded under one can be registered without the server's seal (#27); no unit-test runner (#26); token renewal past 2 hours still unexercised end-to-end (#25).

## Round 3 — Codex · 2026-12-22 · REQUEST CHANGES

*Pasted by the owner; reproduced as returned, with its tables restored to Markdown.*

**Confirmed range**

`220eacd54a0b3136b0b6c08cac92ec20b84964bb..eefb6419a62082de1700626a85ef35ed884d9cdc`

Both SHAs resolve. The supplied base is the merge-base. The range contains 22 commits and 79 changed files, with 14,838 insertions and 51 deletions.

**Scope match**

Confirmed. All 79 changed files fall within the expected paths. The subsequent commit 1713b29 changes only the review document and was excluded from the reviewed implementation.

**Files and context inspected**
- AGENTS.md first, the round-3 brief, previous review records and build-side responses.
- The PL1 sprint record, library README and deployment instructions, relevant PROJECT-STATUS decisions and residual risks, ROADMAP, SECURITY-CHECKLIST, WORKFLOW and Supabase safety instructions.
- Migrations 0037, 0038 and 0039, their rollback files and all six verification scripts. Existing approval, admin-management and toolkit Storage definitions were consulted where the diff depends on them.
- All changed member and admin routes, both file handlers, library components and supporting modules, including upload staging, TUS renewal, validation, signing and the privileged server boundary.
- CSP, ESLint restrictions, toolkit navigation, search destinations, reader back links, CMS revalidation and copy checker changes.
- PL1 e2e specifications and journeys J11–J13 as supporting evidence.

**Commands and evidence**

| Check | Result |
|---|---|
| Git SHA resolution, merge-base, commit count and changed paths | Passed |
| TypeScript with --noEmit --incremental false | Passed |
| ESLint with --no-cache | Passed |
| Copy checker with --without-delivery | 45 checks passed, partial coverage |
| Secret-key source search | Only privileged.ts references the key under src |
| Existing .next/static secret-prefix scan | No matches |
| Rollback function comparison | All 14 restored function definitions matched their earlier definitions after normalising comments and whitespace |
| Isolated execution of the pinned collection metadata and page functions | Confirmed Finding 4 |
| Final tracked working-tree check | Clean |

The local checks used the already-installed project binaries. No installation, migration, database write, repository edit, push or merge was performed.

The recorded Preview run reports 190/190 passing at c584699, with the strengthened J13 subsequently passing independently. I verified that the later production-source differences through the reviewed head are comments only. The recorded TEST results and rollback rehearsal were inspected. I did not independently execute the deployment, database probes, production build or credential-dependent e2e suite.

The existing CI audit failure remains outside this diff. The partial copy check confirms the 4 · 22 · 83 figures. Full owner-document fidelity was not independently established.

**Previous findings — disposition**

| Round | Finding | Disposition |
|---|---|---|
| 1 | CMS navigation retains the wrong CSP | Closed. The hub uses a full document navigation and the production CSP extension remains route-scoped. |
| 1 | Browser-supplied upload path trusted | Closed. Finish and renewal resolve the reservation from the database. Cleanup uses database-returned paths. |
| 1 | Long uploads cannot renew expired tokens | Closed in implementation. Renewal retains the reservation and resumes from Storage's offset. The documented two-hour live-test gap remains. |
| 2 | Unapproved roster member retains admin access | Closed. The global and library-specific gates require approval. Finding 2 identifies a separate consequence of that change. |
| 2 | Replacement becomes visible before final save | Original editor defect closed. Registration, removals, fields and publication now commit together. Finding 1 identifies a remaining direct-Storage integrity gap. |
| 2 | Members can obtain raw paths and sign independently | Closed. The direct member policy and path-returning RPC are removed. The server checks the verified caller and signs the checked version for 60 seconds. D-PL1-e remains the accepted replay risk. |
| 2 | Direct finish bypasses content verification | Partially closed. The final schema requires service-only attestation for new uploads. Finding 3 identifies an unchecked migration path. |
| 2 | Production verification fails when objects are absent | Closed by inspection. The affected checks now use catalog guards and deferred queries. Independent execution across every schema state remains unverified. |

The four library tables retain default-deny RLS. The privileged module is server-only, derives its actor from the verified session and checks authorization before using the secret. The file handlers retain uniform private 404 responses, restricted inline delivery and private cover handling. The toolkit move and dormant-table isolation remain intact.

### Finding 1 — An approved admin session can destroy a registered live file outside the save transaction

- **Severity** — High · **Merge call** — Blocking · **Confidence** — High
- **Location** — supabase/sql/migrations/0039_program_library_review_r2.up.sql:191–218, 274–283, 633–644 · /admin/content/program-library and member file routes.
- **Issue** — The Storage SELECT and DELETE policies authorize an approved admin across the entire library bucket. DELETE does not exclude objects referenced by registered file rows. UPDATE also has an unrestricted existing-row predicate, although its destination must satisfy the reservation check. The carefully staged server-action flow therefore does not enforce the replacement contract at the Storage boundary.
- **Why it matters** — A registered file can disappear while its entry remains published. The version check correctly refuses to serve a missing object, but that leaves members with a broken download and no working original. The migration explicitly requires an unversioned bucket. This follows from the applicable Supabase Storage removal operation and PostgreSQL row-security policy semantics.
- **Failure scenario** — An approved admin session removes an existing published object directly through Storage before its replacement is registered. The replacement subsequently fails. The entry and file row survive, but the original download no longer works.
- **Suggested fix** — Restrict Storage deletion to objects that are no longer registered and have been released from their reservation. Restrict the existing-row side of UPDATE to eligible open reservations as well. Preserve cleanup of superseded objects after commit. Add TEST probes proving an approved admin cannot delete or move a registered object directly, while authorised cleanup still succeeds.

### Finding 2 — The global approval change invalidates the existing last-admin lockout protection

- **Severity** — High · **Merge call** — Blocking · **Confidence** — High. The ordinary approvals UI restricts its decision controls to pending applications, but the database RPC does not impose that restriction.
- **Location** — supabase/sql/migrations/0039_program_library_review_r2.up.sql:72–84 · /admin/approvals, /admin/content/admins and every admin route. Interacting definitions are 0010_admin_set_status_profile_guard.up.sql:30–51 and 0024_admin_management_rpcs.up.sql:94–114.
- **Issue** — 0039 changes an effective admin into a roster member with an approved profile. The existing last-admin guard continues counting every roster row. The existing application-status RPC also permits changing an approved administrator's profile to declined without preserving an effective administrator.
- **Why it matters** — The database's existing guarantee against administrative lockout no longer holds under D-PL1-d. The pre-deployment roster check establishes an initial condition only.
- **Failure scenario** — The last approved administrator has an application record. A direct authorised application-status call declines that application. The roster remains populated, but no account can pass is_admin() to restore access. A concurrent removal involving two approved administrators and an additional unapproved roster member creates another lockout case.
- **Suggested fix** — Extend the migration to protect the last approved roster member across both membership removal and approval changes. Serialize those operations under a common locking strategy and recheck authorization after acquiring the lock. Include rollback definitions and TEST cases for self-decline, mixed rosters and concurrent membership changes.

### Finding 3 — Migration 0039 treats previously registered, unchecked objects as verified

- **Severity** — High · **Merge call** — Fix before merge · **Confidence** — High for the migration behaviour. Exposure depends on files existing during the transition.
- **Location** — supabase/sql/migrations/0039_program_library_review_r2.up.sql:152–166, 274–283 · interacting with 0037_program_library.up.sql:1005–1068 and the 0039 production verification at lines 155–175.
- **Issue** — The migration backfills registered file identities from whatever object currently occupies each stored name. It does not establish that the server inspected those bytes. The earlier migration permits direct registration after checking object size. The new backfill consequently converts an earlier registration into a trusted, version-bound file without passing through the new attestation process.
- **Why it matters** — The production verification can report zero mismatches for such a file because its recorded identity matches the current object. That proves identity consistency without establishing content verification.
- **Failure scenario** — A file is registered through the earlier RPC between the separately committed migration steps, or during a rollback followed by reapplication. 0039 records its current identity. The service-only resolver can subsequently return it for signing despite the absence of a server content check. The recorded empty initial file set reduces the immediate likelihood, but the migration does not enforce that assumption.
- **Suggested fix** — Fail closed when legacy registered files exist, or quarantine them until their bytes have been independently verified and their identities recorded. For the planned empty rollout, an explicit zero-legacy-files precondition is sufficient. Add a migration-state test containing a previously registered unchecked file.

### Finding 4 — Denied member responses disclose library structure through metadata and loading UI

- **Severity** — Medium · **Merge call** — Blocking under the brief's route-isolation requirement · **Confidence** — High for the unconditional metadata disclosure. The loading fallback's presence in an individual streamed response depends on rendering timing.
- **Location** — src/app/(platform)/program/library/[collection]/page.tsx:22–31, src/app/(platform)/program/library/page.tsx:17–21, src/app/(platform)/program/library/loading.tsx:5–11 · /program/library and its collection routes.
- **Issue** — The collection metadata function resolves collection membership and returns its specific title before checking approval. The library home also declares an unconditional library title, and its loading fallback contains library-specific text. The page body correctly returns the pending notice, but that check does not govern the separate metadata and loading paths.
- **Why it matters** — The brief explicitly requires denied responses to contain no library strings. The collection page additionally states that pending callers should not learn which collections exist. This is structural disclosure. I found no associated disclosure of entry bodies or private files.
- **Failure scenario** — A pending account requests valid and invalid collection URLs. The pending notice is the same, while the returned titles distinguish the collections. An isolated execution of the pinned code produced six distinct titles across the five valid slugs and one invalid slug, with zero profile checks during metadata generation. The page functions subsequently performed all six profile checks. The existing LIBRARY_ONLY assertions at tests/e2e/program-library.spec.ts:35–41 omit these titles and the loading message.
- **Suggested fix** — Apply the cached profile check inside metadata generation before resolving collection-specific titles. Use neutral metadata and a neutral loading fallback for denied or unresolved sessions. Extend denied-response tests to cover titles and loading text in HTML and RSC responses.

> **Verdict: REQUEST CHANGES** — The staged editor and server-controlled signing fixes are substantial, but live-file protection, administrative lockout prevention, migration attestation and denied-response isolation still require correction.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eefb6419a62082de1700626a85ef35ed884d9cdc` · Reviewed by Codex on 2026-12-22.

### Build-side triage of round 3

All four findings were checked against the code and hold. ① The `0039` admin DELETE policy covers the whole bucket, and UPDATE's existing-row side is unrestricted; every app cleanup path removes the database row first, so restricting both to objects no row references breaks nothing. ② `admin_remove_admin` (`0024`) still counts roster rows, and `admin_set_application_status` (`0010`, the only app path that writes `is_approved`) can decline the last approved admin. ③ `0039`'s backfill stamps any 0037-era file row with its current object's identity, and nothing on a file row records that the server checked its bytes. ④ The collection page's `generateMetadata` and the home's static `metadata` name the library before any approval check, and `loading.tsx` says "Loading the library…". Fixes follow in a new migration, `0040` (`0037`–`0039` are applied on TEST and are not edited), and in the two pages.

### Build-side response to round 3 (fixes at `94052a6` and `21fb47d`, results at `b90c9c2`)

- **Finding 1 — closed.** `0040` replaces the admin Storage policies: DELETE needs `program_library_object_releasable(name)` (an approved admin, and no file row and no upload row names the object); UPDATE needs an open reservation on both the old and the new row. Every app cleanup path releases its row first (save returns `removed_paths` after commit; cancel and the stale claim delete the row, then the object). TEST probe: an admin session deletes 0 registered, legacy and reserved objects and updates 0 registered ones; it deletes an orphan, a cancelled reservation's object and a superseded cover after the save.
- **Finding 2 — closed.** `admin_remove_admin` and `admin_set_application_status` lock `public.admins` in SHARE ROW EXCLUSIVE, re-check `is_admin()` after the lock, and refuse to remove or decline the last approved account on the roster; 0024's roster-count guard is kept. TEST probe: the last approved admin cannot decline themselves; declining an unapproved roster account still works; a decline while another approved admin remains works, after which that admin cannot act; the last remaining one cannot be declined; removal and approval still work.
- **Finding 3 — closed.** `program_library_files.attested_at` is set only by a `BEFORE INSERT OR UPDATE` trigger, from the sealed and accepted upload with the same path, object id and version (the save registers the file before it releases the upload, so a normal save is always stamped). A row that keeps its object keeps its stamp. Any other write gets NULL. Rows existing at migration time stay NULL (quarantined; none on TEST or production). Both file reads require the stamp. TEST probe: a row inserted directly, even with its own `attested_at`, is quarantined and refused to members, admins and the key; a rename keeps a stamp; repointing to an unchecked version drops it.
- **Finding 4 — closed.** `generateMetadata` on the library home and `[collection]` returns nothing before approval (the site default title for every slug), and `library/loading.tsx` re-exports the site's own loading mark. PL-008/PL-010 assert no library or collection title and no library loading text in the HTML and RSC of every library address, including an unknown one, and one title for all of them; PL-010 failed on the round-3 head's Preview and passes on the new one.
- **Build-side adversarial check of the fix** (three reviewers, each followed by a verifier who tried to refute them): six items, all held, all handled in `21fb47d`. ① `0039`'s down would have run under `0040` and left a trigger reading dropped columns: it now refuses (tried on TEST). ② The rollback text understated a re-apply, which withholds **every** file: corrected in the down and `DEPLOYMENT.md`. ③ An unstamped required file still counts for publishing: verification row 8 now names unstamped files, and this is recorded as known issue #31 (not fixed in `0040`, which is applied on TEST). ④ Several probe checks also pass under `0039`: labelled "(regression)". ⑤ PL-010's title set included `/program`, which has its own long-standing title: narrowed to library addresses. ⑥ The library's static UI labels ship in the route's public `/_next/static` bundles, so "a pending account learns nothing" overstated the fix: the comment and PL-010 now say that only server responses are gated (no entry, category or file is in a bundle).
- **Not done:** `0040`'s down was not rehearsed on TEST (the confirmation expired unanswered); its blocks are copied by line range from `0039`, `0024` and `0010`, and it checks its own post-conditions before committing.
- **Evidence:** full Launch Gate on the Preview of `94052a6` (specs of `21fb47d`): 190/190 at the first attempt, 0 retries. TEST probes: `0040` 45/45, `0039` 89/89. Production untouched (`0034`).
- **Round 4 pinned:** `220eacd54a0b3136b0b6c08cac92ec20b84964bb..b90c9c2bc9bb8e1a99af94d12f10700d95106262`.

## Round 4 — Codex · 2026-12-22 · REQUEST CHANGES

### Confirmed range

`220eacd54a0b3136b0b6c08cac92ec20b84964bb..b90c9c2bc9bb8e1a99af94d12f10700d95106262`

Both SHAs resolve. The supplied base is the merge-base. The range contains 26 commits and 83 changed files, with 16,075 insertions and 51 deletions.

### Scope match

Confirmed. All 83 changed files match the expected paths. The subsequent working-tree HEAD `d0b8226` differs from the reviewed head only in the review document. It was excluded from the implementation review.

### Files and context inspected

- `AGENTS.md` first, the round-4 brief, previous review records and build-side responses.
- The PL1 sprint record, library README and deployment instructions, relevant PROJECT-STATUS decisions and residual risks, ROADMAP, SECURITY-CHECKLIST, WORKFLOW and Supabase safety instructions.
- Migrations `0037`–`0040`, their rollback files and all eight verification scripts. Existing approval, admin-management and toolkit Storage definitions were consulted where the diff depends on them.
- All changed member and admin routes, both file handlers, library components and supporting modules, including upload staging, TUS renewal, validation, signing and the privileged server boundary.
- CSP, ESLint restrictions, toolkit navigation, search destinations, reader back links, CMS revalidation and copy checker changes.
- PL1 e2e specifications and journeys J11–J13 as supporting evidence.

### Commands and evidence

| Check | Result |
|---|---|
| Git SHA resolution, merge-base, commit count and changed paths | Passed |
| TypeScript with `--noEmit --incremental false` | Passed |
| ESLint with `--no-cache` | Passed |
| Copy checker with `--without-delivery` | 45 checks passed, partial coverage |
| Secret-key source and importer search | Only `privileged.ts` reads the key, with the two permitted importers |
| Existing `.next/static` secret-prefix scan | No matches |
| `0040` rollback definition comparison | All four restored functions and both policies matched their earlier definitions |
| `0039` rollback definition comparison | All 19 restored function and policy definitions matched |
| Isolated execution of pinned member metadata and page functions | Passed for signed-out and unapproved callers |
| Final Storage-policy reconstruction | Four policies present. Three satisfy the `0039` verification expression, confirming Finding 3 |
| Final tracked working-tree check | Clean |

The local checks used already-installed project binaries. No installation, migration, database write, repository edit, staging, commit, push or merge was performed.

The recorded Preview run reports 190/190 passing at `94052a6` using the `21fb47d` specifications. I verified that subsequent application-source changes through the reviewed head are comments only. The recorded TEST results are 45/45 for `0040` and 89/89 for `0039`.

I did not independently execute the production build, credential-dependent e2e suite, hosted Storage operations or database probes. The `0040` down rehearsal remains outstanding. Full owner-document fidelity was not independently established. The existing CI audit failure remains outside this diff.

### Previous findings — disposition

| Round | Finding | Disposition |
|---|---|---|
| 1 | CMS navigation retains the wrong CSP | Closed. Full document navigation and route-scoped CSP remain intact. |
| 1 | Browser-supplied upload path trusted | Closed. Finish, renewal and cleanup use database-resolved paths. |
| 1 | Long uploads cannot renew expired tokens | Closed in implementation. The documented two-hour live-test gap remains. |
| 2 | Unapproved roster member retains admin access | Closed. Global and library-specific authorization require approval. |
| 2 | Replacement becomes visible before final save | Closed in the editor and save transaction. Finding 1 identifies a separate Storage integrity gap. |
| 2 | Members can obtain raw paths and sign independently | Closed. Direct member Storage access and the path-returning member RPC are removed. |
| 2 | Direct finish bypasses content verification | Closed for new registrations. Service-only seal and acceptance are required. |
| 2 | Production verification fails when objects are absent | Closed by inspection. Finding 3 concerns a separate final-schema verification failure. |
| 3 | Approved admin can destroy registered objects | Partially closed. Direct DELETE and UPDATE policies are corrected. Previously issued overwrite authority remains a problem under Finding 1. |
| 3 | Last approved administrator can be lost | Closed by inspection. Both operations take the same self-exclusive roster lock, recheck the caller and preserve an approved administrator. |
| 3 | Unchecked legacy objects become trusted | Partially closed. The trigger and both application file reads enforce attestation. Direct admin Storage access remains under Finding 2. |
| 3 | Denied responses disclose library structure | Closed. The isolated checks returned zero library titles, zero collection lookups and zero entry reads for both denied profile states across seven library addresses. The loading fallback is neutral. |

### Hunt-list results

- **1–4 — Approval, admin authorization, isolation and RLS.** Page-body gates precede protected reads and JSX. Denied metadata is neutral. The four library tables retain default-deny RLS. Unauthorized admin list reads return empty results, while protected writes reject unauthorized callers.
- **5–7 — Publication, Storage and replacement.** Save validation, staging, atomic registration, duplicate rejection and cleanup ordering are sound in the application flow. Findings 1 and 2 prevent full closure at the Storage boundary.
- **8–10 — Download issuance, validation and secrets.** The server verifies the caller, checks authorization before privileged access, rechecks the exact object version and signs for 60 seconds. Attachment handling, PDF-only inline preview, cover restrictions, private caching, uniform refusal responses and URL validation remain intact.
- **11 — Round-3 migration.** The stamp trigger handles insert and repoint correctly. The rollback definitions match, and `0039` refuses rollback while `0040` is present. The final verification conflict is detailed below.
- **12 — Regressions.** Toolkit navigation, hash forwarding, search destinations, reader back links, CMS revalidation and the 4 · 22 · 83 figures remain intact.

### Finding 1 — An overwrite-capable signed upload can outlive the reservation and damage a registered file

- **Severity:** High · **Merge call:** Blocking
- **Location:** `supabase/sql/migrations/0039_program_library_review_r2.up.sql:176–203`, `supabase/sql/migrations/0040_program_library_review_r3.up.sql:70–89`, `src/lib/program-library/admin-actions.ts:325–329, 382–389` · `/admin/content/program-library`.
- **Issue:** The application correctly requests signed upload tokens without overwrite permission. However, the approved admin's own Storage permissions also authorize upload signing for an open reservation. Those policies do not enforce the application's no-overwrite choice. Supabase supports overwrite-enabled signed uploads. Its signing implementation records that permission in the token, and its signed-upload handler subsequently honours that authority independently of the original session's current policy eligibility.
- **Why it matters:** `0040` closes ordinary session-based UPDATE and DELETE access to registered objects. It cannot retrospectively withdraw overwrite authority already granted by a signed upload token. The object-version comparison correctly prevents the replacement bytes from being served. The published file nevertheless becomes unavailable because the registered version no longer matches the current object.
- **Failure scenario:** An overwrite-capable upload authorization issued while a reservation is open remains valid after the corresponding file has been checked, registered and published. A later overwrite invalidates the registered object identity without an entry save.
- **Suggested fix:** Enforce the no-overwrite rule at the authorization boundary. Prevent admin sessions from independently obtaining overwrite-capable signed upload authority for eventual registered objects, or separate upload staging from final immutable object registration. Preserve resumable renewal and the owner-approved privileged boundary. Add a hosted Storage regression test covering authorization retained across registration.
- **Confidence:** High for the policy and upstream implementation analysis. The hosted behaviour was not independently exercised.

### Finding 2 — Direct admin Storage access bypasses the new quarantine requirement

- **Severity:** High · **Merge call:** Blocking
- **Location:** `supabase/sql/migrations/0039_program_library_review_r2.up.sql:191–194`, `supabase/sql/migrations/0040_program_library_review_r3.up.sql:223–261, 276–341`, `supabase/sql/verification/0040_verify_TEST_db_only.sql:107–120` · library Storage and file routes.
- **Issue:** `0040` correctly requires `attested_at` in both application file-resolution functions. It leaves the existing admin SELECT policy unchanged. That policy authorizes an approved admin across the entire bucket without checking attestation or reservation state. Supabase's Storage access-control documentation confirms that a matching SELECT policy permits direct listing and downloading.
- **Why it matters:** A quarantined object remains accessible through an approved admin's Storage session despite both application file reads refusing it. This contradicts round 3's explicit requirement that an unstamped registered file must be unavailable to anyone, admins included. This is separate from accepted issue #31, which concerns an unavailable file continuing to count towards an entry's publication readiness.
- **Failure scenario:** A rollback and reapplication leaves existing file rows unstamped. The application refuses their downloads, but the bucket-wide admin SELECT policy still permits direct access to the underlying objects.
- **Suggested fix:** Restrict the admin SELECT policy so registered objects require valid attestation and matching object identity. Preserve the narrowly required access for checking pending uploads and deleting released objects. Extend the TEST probes to verify direct Storage reads of quarantined objects under an approved admin session.
- **Confidence:** High.

### Finding 3 — The required production verification reports a failure after a correct `0040` deployment

- **Severity:** Medium · **Merge call:** Fix before merge
- **Location:** `supabase/sql/verification/0039_verify_PROD_safe_readonly.sql:48–57`, `supabase/sql/migrations/0040_program_library_review_r3.up.sql:56–68, 86–89`, `supabase/sql/verification/0040_verify_PROD_safe_readonly.sql:4–13` · production deployment verification.
- **Issue:** Check 3 of the `0039` verification requires all four Storage policies to contain the literal expression `program_library_is_admin`. After `0040`, the DELETE policy calls `program_library_object_releasable`. That helper correctly performs the admin check internally, but the policy expression itself no longer contains `program_library_is_admin`. Reconstructing the final policies from the pinned migrations: SELECT yes, INSERT yes, UPDATE yes, DELETE no. The verification consequently reports three matching policies where it requires four.
- **Why it matters:** The deployment instructions require every `0039` verification row to pass after all four migrations. Following those instructions produces a failure on a correctly migrated database. The reported `0040` 9/9 and `0039` TEST 89/89 results do not exercise this particular production-safe verification assertion.
- **Failure scenario:** The owner applies all four migrations successfully and runs the required production-safe verification. Row 3 returns false, preventing the documented deployment gate from being satisfied.
- **Suggested fix:** Make the verification recognize both schema states. Under `0040`, verify DELETE through the releasable helper and independently confirm that the helper enforces approved-admin authorization. Retain the four-policy count and absence of a member policy. Run the entire production-safe verification set against the final TEST schema.
- **Confidence:** High. The mismatch follows directly from the final policy definitions and verification predicate.

> **Verdict: REQUEST CHANGES** — The admin lockout and metadata fixes hold, but signed-upload overwrite authority, direct access to quarantined objects and the production verification conflict remain unresolved.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..b90c9c2bc9bb8e1a99af94d12f10700d95106262` · Reviewed by Codex on 2026-12-22.

### Build-side triage of round 4

All three findings were checked and hold. ③ was confirmed directly on TEST: the final DELETE policy reads `bucket_id = 'program-library' AND program_library_object_releasable(name)`, so row 3 of the `0039` production verification counts 3 of 4; the build side ran the `0040` verifications on TEST but not the earlier production verifications against the final schema, which is how it was missed. ① and ② are being designed against the Storage service's actual source (how upload signing tests permission, which role the signed-upload handler writes as, and the order of the byte write and the row update) before any change. Fixes follow in a new migration, `0041` (`0037`–`0040` are applied on TEST and are not edited).

### Build-side response to round 4 (fixes at `50cc8b0` and `c9319c8`, results at `1ffc722`)

- **Finding 1 — closed.** Storage's source confirmed the reviewer's path. The sign route mints an `upsert` claim after a permission probe that only needs INSERT and SELECT on an open reservation. Signed PUT and TUS uploads then write as Storage's own privileged role, past every policy. So no policy can stop the token later; only something on the table itself can. `0041` adds a `BEFORE UPDATE OR DELETE` row trigger on `storage.objects`, `WHEN (old.bucket_id = 'program-library')`. It refuses (42501, which Storage returns as 403) any delete, and any change to what identifies the object or its bytes, of an object a file row names. Storage's transaction then rolls back; the registered row and its bytes stay as they were, and the refused upload is cleaned up by Storage. The save's stamp trigger now locks the accepted object `FOR SHARE` and requires it unchanged, so an overwrite racing the save either fails the save or waits and meets the guard (the race is covered by inspection; one session cannot race it). Every cleanup path releases its row before deleting, so none is blocked. **Hosted proof, J14 (PL-017):** while the editor's cover upload is in flight, the admin robot's own session mints an overwrite-capable token for the reserved path. After the save, that token is refused: PUT 403, TUS create 201 then 403. The app's own token is refused 409 ("already exists") on both channels, which shows the path, token and metadata were live. The object keeps its id and version, members keep the original bytes, and removing the cover deletes it. TEST probe `0041`: Storage's role and the key are refused on a new version, a size change, a new id, a move, an archive and a delete; timestamps-only is allowed; an open reservation can still be written.
- **Finding 2 — closed.** The admin select policy is now `bucket and program_library_is_admin() and program_library_object_readable(name, id, version)`. For an object a file row names, that needs the row's `attested_at` and the same object id and version. Objects no file row names (an upload in progress, a staged upload the server is checking, an orphan being cleaned up) stay readable, because the upload check and the clean-up need them. TEST probe: an admin session reads the stamped cover, staged, open and orphan objects; it reads neither the quarantined legacy object nor another version of the cover; members and pending accounts read nothing. J14 confirms that the admin session can still read the stamped cover on hosted Storage.
- **Finding 3 — closed.** `0041` restates the select and delete policies so that all four name `program_library_is_admin()`. Row 3 of `0039_verify_PROD_safe_readonly.sql` therefore holds unchanged on the final schema, and `0041`'s own post-check asserts it. Every PROD-safe verification `0037`–`0042` was then run on the final TEST schema: all `true` except `0037` row 5 (false by design since `0039`) and `0039` row 15 (TEST's unapproved roster account; production reads 0).
- **Build-side adversarial check of the fix** (four reviewers, each followed by a verifier who tried to refute them): five items held, all handled in `c9319c8`. ① The `0041` guard refused every column change except two timestamps, so a Storage platform upgrade that backfills an unrelated column could have been aborted (TEST's Storage schema changed four times in the last two months). New migration `0042` (`0041` is applied on TEST and was not edited) narrows the comparison to bucket, name, id, version, `archived_at`, `is_delete_marker` and the recorded size, read through `to_jsonb` so a renamed or dropped column cannot break it. Deletes stay refused. Its probe: 17 checks, `bad=0`. ② J14's deletion check read a failed list as "deleted": it now fails. ③ The docs said nobody could bypass the guard. Corrected: the SQL Editor's role may drop it (`supautils.drop_trigger_grants`, read on both projects), as `0041`'s down does. ④ The `0041` TEST probe credited J14 with the race (it attacks after the save commits), and ⑤ the `0041` production verification's header miscounted its "not yet applied" rows: both headers corrected. Three J14 items were refuted (the token always carries its upsert claim; recovery on the next run already works; hosted Storage returns an https Location).
- **Not done:** the downs of `0040` and `0041` were not rehearsed on TEST. Each contains DROP statements that need a confirmation on the TEST connection, which expired unanswered. Both copy their blocks by line range and check their own post-conditions. `0040`'s refusal while `0041` is applied was run and refuses. `0042`'s down (no DROP) was rehearsed in a self-discarding transaction.
- **Evidence:** full Launch Gate on the Preview of `50cc8b0`: 191/191 at the first attempt, 0 retries. After `0042`: J11–J14 4/4 and the library spec 28/28 on the Preview of `c9319c8`. TEST left as found. Production untouched (`0034`).
- **Round 5 pinned:** `220eacd54a0b3136b0b6c08cac92ec20b84964bb..1ffc7224816a45aef188a91dfc902f1e2a2f8b8f`.

## Round 5 — Codex · 2026-12-22 · REQUEST CHANGES

### Confirmed range

`220eacd54a0b3136b0b6c08cac92ec20b84964bb..1ffc7224816a45aef188a91dfc902f1e2a2f8b8f`

Both SHAs resolve. The supplied base is the merge-base. The range contains 30 commits and 91 changed files, with 17,586 insertions and 51 deletions.

### Scope match

Confirmed. All 91 changed files match the expected paths. The subsequent HEAD `d7a652f` changes only the review document and was excluded from the implementation review.

The reviewed range follows the round-5 review target and the owner's instruction. The brief's sample verdict footer still contains the previous round's head.

### Files and context inspected

- `AGENTS.md` first, the round-5 brief, previous review records and build-side responses.
- The PL1 sprint record, library README and deployment instructions, relevant PROJECT-STATUS decisions and residual risks, ROADMAP, SECURITY-CHECKLIST, WORKFLOW and Supabase safety instructions.
- Migrations `0037`–`0042`, their rollback files and all twelve verification scripts. Existing approval, admin-management and toolkit Storage definitions were consulted where the diff depends on them.
- All changed member and admin routes, both file handlers, library components and supporting modules, including staging, TUS renewal, validation, signing and the privileged server boundary.
- CSP, ESLint restrictions, toolkit navigation, search destinations, reader back links, CMS revalidation and copy checker changes.
- PL1 e2e specifications and journeys J11–J14 as supporting evidence.

### Commands and evidence

| Check | Result |
|---|---|
| Git SHA resolution, merge-base, commit count and changed paths | Passed |
| TypeScript with `--noEmit --incremental false` | Passed |
| ESLint with `--no-cache` | Passed |
| Copy checker with `--without-delivery` | 45 checks passed, partial coverage |
| Secret-key source and importer search | Only `privileged.ts` reads the key, with the two permitted importers |
| Existing `.next/static` secret-prefix scan | No matches |
| `0039` rollback comparison | All 19 restored function and policy definitions matched |
| `0040` rollback comparison | All six restored definitions matched |
| `0041` rollback comparison | All three restored definitions matched |
| `0042` rollback comparison | Restored guard function matched `0041` |
| Final Storage-policy reconstruction | Four policies, all four satisfy the `0039` verification expression |
| Final tracked working-tree check | Clean |

The local checks used already-installed project binaries. No installation, migration, database write, repository edit, staging, commit, push or merge was performed.

The recorded Preview evidence reports 191/191 passing at `50cc8b0`, followed by J11–J14 4/4 and the library specification 28/28 after `0042` at `c9319c8`. I verified that `1ffc722` changes documentation only and that round 4 introduced no application-source changes.

The recorded TEST probes for `0039`–`0042` report `bad=0`. The final production-safe verification results have only the documented exceptions. The `0042` rollback was rehearsed. The `0040` and `0041` rollback rehearsals remain outstanding.

I did not independently execute the production build, credential-dependent e2e suite, hosted Storage operations or database probes. Full owner-document fidelity was not independently established. The existing CI audit failure remains outside this diff.

### Previous findings — disposition

| Round | Finding | Disposition |
|---|---|---|
| 1 | CMS navigation retains the wrong CSP | Closed. Full document navigation and route-scoped CSP remain intact. |
| 1 | Browser-supplied upload path trusted | Closed. Finish, renewal and cleanup use database-resolved paths. |
| 1 | Long uploads cannot renew expired tokens | Closed in implementation. The documented two-hour live-test gap remains. |
| 2 | Unapproved roster member retains admin access | Closed. Global and library-specific authorization require approval. |
| 2 | Replacement becomes visible before final save | Closed. File registration, removals, fields and publication commit together. |
| 2 | Members can obtain raw paths and sign independently | Closed. Member Storage access and the path-returning member RPC remain removed. |
| 2 | Direct finish bypasses content verification | Closed. New registrations require service-only sealing and acceptance. |
| 2 | Production verification fails when objects are absent | Closed by inspection. Catalog guards and deferred queries remain in place. |
| 3 | Approved admin can destroy registered objects | Closed. Session policies and the new database guard protect registered objects. |
| 3 | Last approved administrator can be lost | Closed by inspection. Both operations share the roster lock, recheck authorization and preserve an approved administrator. |
| 3 | Unchecked legacy objects become trusted | Closed for registered file resolution. Unstamped registrations fail closed. Finding 1 identifies a remaining exposure during removal. |
| 3 | Denied responses disclose library structure | Closed. Metadata checks and neutral loading UI remain intact. |
| 4 | Overwrite-capable signed upload outlives registration | Closed. The database guard protects registered object identity independently of session RLS. J14 provides relevant hosted evidence. |
| 4 | Direct admin Storage access bypasses quarantine | Partially closed. Registered objects now require matching attestation. Releasing the file row can restore unrestricted read access to the surviving bytes, as detailed in Finding 1. |
| 4 | Production verification fails after correct deployment | Closed. All four final policies explicitly name the approved-admin gate. |

### Hunt-list results

- **1–4 — Approval, admin authorization, isolation and RLS.** Member and admin page gates precede protected reads and JSX. Denied metadata is neutral. All seven admin actions recheck authorization. The four library tables retain default-deny RLS. Unauthorized admin list reads return empty results, while protected writes reject unauthorized callers.
- **5–7 — Publication, Storage and replacement.** Transactional registration, duplicate rejection, staging, object-version matching and cleanup ordering are present. The toolkit and library policies remain bucket-scoped. Finding 1 concerns the residual read permission after removal.
- **8–10 — Downloads, validation and secrets.** The server derives the actor from the verified session, checks authorization before privileged access, rechecks the object identity and signs for 60 seconds. Attachment handling, restricted PDF previews, private covers, uniform refusal responses, URL validation and secret isolation remain intact.
- **11 — Round-3 protections.** The last-admin guards and attestation trigger remain in place. The rollback-order preconditions protect the dependent migrations. The documented quarantined-file listing limitation remains accepted under issue #31.
- **12 — Toolkit regressions.** The six Program focus areas, legacy fragment forwarding, search destinations, reader back links, CMS revalidation and 4 · 22 · 83 figures remain intact.
- **Round-4 guard review.** The final trigger checks deletion and changes to bucket, name, object ID, version, archive state, delete-marker state and recorded size. The attestation trigger locks the accepted object with `FOR SHARE`. PostgreSQL's row-locking semantics and Read Committed behaviour support the intended serialization. The concurrent overwrite race was assessed by inspection. The cleanup callers release their database references before requesting object deletion.

### Finding 1 — Removing a quarantined file makes its surviving bytes readable and signable again

- **Severity:** High · **Merge call:** Blocking
- **Location:** `supabase/sql/migrations/0041_program_library_review_r4.up.sql:158–187`, `supabase/sql/migrations/0039_program_library_review_r2.up.sql:682–687, 708–724, 746–752, 939–952`, `src/lib/program-library/admin-actions.ts:96–114, 213–230` · `/admin/content/program-library` and direct library Storage access.
- **Issue:** The new `program_library_object_readable()` helper correctly rejects an unstamped registered file. Its first alternative grants read access whenever no file row references the object. Removing or replacing a file deletes or repoints that reference in the save transaction. Physical deletion happens separately, after commit, and is explicitly best-effort. Consequently, an object that was inaccessible because it was quarantined becomes accessible to approved admin sessions as soon as its file row is released. That access continues for as long as the underlying object survives. The same rule allows access to surviving superseded objects.
- **Why it matters:** The quarantine protection depends on retaining the very database row that a legitimate removal or replacement operation releases. An unsuccessful cleanup therefore changes the authorization outcome for previously denied bytes. The stated reason for permitting orphan reads is cleanup. Supabase uses SELECT permission for multiple operations, including downloads, signed URL creation and deletion. It provides operation-aware Storage helpers to distinguish those uses. The Storage permissions reference confirms that deletion and signing can require the same underlying SELECT privilege. This finding concerns approved admin sessions. I found no corresponding member Storage access.
- **Failure scenario:** An unstamped legacy file exists following rollback and reapplication. An approved admin replaces or removes it. The save succeeds, releasing its database reference, but the subsequent Storage deletion fails. The surviving object now satisfies the no-file-row alternative and can be read or signed directly. Cleanup is retried when a later upload begins, subject to the stale-object threshold. There is no guaranteed immediate deletion. The current TEST probe at `0041_verify_TEST_db_only.sql:149–180` demonstrates both relevant states independently. It verifies that an admin cannot read a registered quarantined object and explicitly expects an admin to read an orphan. It does not verify continued denial of downloads or signing when a quarantined object transitions between those states.
- **Suggested fix:** Separate cleanup authorization from general file-read authorization in a new migration. Permit ordinary registered-object reads only for an attested, matching identity. Preserve the specific access needed to verify pending uploads. Restrict released-object access to the Storage operations required for deletion and housekeeping. Add regression coverage for a quarantined file being removed or replaced while its underlying object survives, confirming that download and signing remain denied while deletion succeeds.
- **Confidence:** High. The authorization transition follows directly from the final policy predicate and the save transaction. Hosted reproduction was not performed.

> **Verdict: REQUEST CHANGES** — The registered-object guard and verification fixes hold, but releasing a quarantined file can restore direct read and signing access to its surviving bytes.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..1ffc7224816a45aef188a91dfc902f1e2a2f8b8f` · Reviewed by Codex on 2026-12-22.

### Build-side triage of round 5

The finding holds. `program_library_object_readable()`'s first branch (`not exists` a file row) is true for every released object, so an approved admin session can download or sign the bytes of a quarantined or superseded file whenever the post-commit delete fails, until the stale sweep removes them. The brief's sample verdict footer is fixed (it now points at the pinned range instead of naming a head). Supabase Storage sets the operation it is running per request (`storage.operation()`, read on TEST and production alongside `storage.allow_only_operation` and `storage.allow_any_operation`), so the fix is being designed against Storage's source: which operation name each route sets, whether a delete consults the SELECT policy under its own operation, and every app and test call that reads an object no file row names. The fix follows in a new migration, `0043` (`0037`–`0042` are applied on TEST and are not edited).

### Build-side response to round 5 (fix at `7981b3a`, hardening and results at `6f873a3`)

- **Finding 1 — closed.** Storage's source (v1.112.28; TEST and production run the same operation helpers, their source hashes compared) settled the design. Each Storage route sets its own operation name for the transaction (`storage.object.delete_many` for `remove()`, `storage.object.delete`, `storage.object.sign`, `storage.object.get_authenticated` and so on), and no client input chooses it. `remove()` asks the SELECT policy which of the named objects the caller may see, under its own operation name, and skips the rest silently. Signing, download, info and list read under theirs. New migration `0043` (`0037`–`0042` are applied on TEST and were not edited) splits `program_library_object_readable()` three ways for an approved admin session:
  - **a registered object** (a file row names it): readable only if the row is stamped (`attested_at`) and names that exact object id and version, as in `0041`;
  - **a reserved object** (an upload row names it, no file row): readable while the upload is open, or once sealed only at the sealed id and version. The upload check (`headBytes`) needs this read;
  - **a released object** (nothing names it: a removed, replaced or quarantined file whose delete failed, or an orphan): visible **only** when Storage is running a delete (`storage.allow_any_operation(array['object.delete_many', 'object.delete'])`). Download, sign, info, HEAD, list, copy, move and every other operation are refused. The app's cleanup (`remove()`) and the stale sweep still delete it.
  
  Members and pending accounts still see nothing under any operation. The fix changes no app code.
- **Regression coverage, as the reviewer asked.** **TEST probe `0043`**: one approved admin, one member and one pending account. The objects are stamped, staged, sealed-then-overwritten, open, quarantined legacy rows (one removed, one replaced) and an orphan. Every object is checked under every operation Storage defines, 41 read-type operations (S3 multipart and the CDN purge included) plus the two deletes. Each of the three sessions has its own expectations: released bytes are refused to an admin under every read-type operation and deleted under both deletes. Members and pending accounts read and delete nothing. The probe aborts, so it writes nothing. Result: `bad=0`, 320 checks. Probes `0040` (45/45) and `0041` (38/38) were re-run with `0043` applied. Their harness now sets the operation a real delete runs under. Two `0041` checks now expect a refusal (an admin reading the staged object overwritten after its seal, and reading an orphan). **Hosted proof, J14 (PL-018):** the journey removes the cover through the app, then uses the app's own upload token to put bytes back at the released path. It then asks the admin session to sign, download, read info and list them: all refused. It deletes them through `remove()`, which removes exactly one object, and a second `remove()` finds none.
- **Build-side adversarial check of the fix** (three reviewers, each followed by a verifier who tried to refute them). Three items held, all handled in `6f873a3`:
  1. The docs said released bytes "cannot be read or signed by any session". That is true of new reads only. A link an admin session signed **before** the release still works until it expires, and the admin chooses that link's lifetime; the server's key is not bound by RLS. The docs now say "newly read or signed" and name both residuals. `0043`'s own header carries the old wording and is not edited, because it is applied on TEST.
  2. If J14's put-back failed, the error blamed the test setup. In fact the app's delete had left the bytes behind. The message now says that.
  3. FEATURE-LIST and the probe header overstated how many operations were covered. The probe was widened to every operation Storage defines, and the wording now matches.
  
  Two items were refuted but hardened anyway: `0043`'s down now refuses unless `0043` is applied, and J14 asserts the entry read returns exactly one entry. **Added for production:** row 4 of `0043_verify_PROD_safe_readonly.sql` counts library objects that nothing names. `DEPLOYMENT.md` step 7 has the owner replace or remove the smoke cover, wait a minute, and read 0 there. That is the check that hosted production Storage runs `remove()` under the operation name `0043` expects; this side cannot read production's Storage version.
- **Residuals, named in `DEPLOYMENT.md` and the README:**
  - a link signed before a file's release works until it expires;
  - the server's key bypasses RLS by design (D-PL1-c; it signs only for members, after their session says yes);
  - released bytes are deleted only by the app's best-effort `remove()` after the save, or by the stale sweep. The sweep runs when an admin begins an upload, takes orphans older than 24 hours, and handles 100 at a time.
  
  Possible later work for the owner: move the upload check's read to the key, so admin sessions never sign library objects; run the sweep on a schedule.
- **Not done:**
  - The `0039` and `0042` probes were not re-run. Neither makes an admin-session Storage read, so `0043` cannot change their results.
  - The downs of `0040` and `0041` are still unrehearsed, for the same expired DROP confirmations as in round 4.
  - `0043`'s down was rehearsed in a self-discarding block and restored `0041`'s function byte for byte. That was before its new precondition was added; the precondition was checked read-only on TEST afterwards: it passes with `0043` applied.
- **Evidence:**
  - Full Launch Gate on the Preview of `7981b3a`: 174 passed at the first attempt, 2 on retry (connection resets on public pages), 1 failed (CT-010 at 320 px, outside PL1; its file then passed 17/17), which stopped the 14 journeys.
  - Journeys on the same Preview: re-run alone, 14/14.
  - After the hardening: setup plus J14 on the Preview of `6f873a3`: 1/1 (setup 3/3); TEST then held 0 library objects that nothing names.
  - `0043` PROD-safe verification: rows 1–4 `true` on TEST; read-only on production, rows 2–3 `true`, row 1 `false` and row 4 `n/a` (not yet applied, as expected).
  - TEST left with `0043` applied. Production untouched (`0034`).
- **Round 6 pinned:** `220eacd54a0b3136b0b6c08cac92ec20b84964bb..e10c2b4582632a60bf85386faf6a13395025ba13`.

## Round 6 — Codex · 2026-12-22 · APPROVE

### Confirmed range

`220eacd54a0b3136b0b6c08cac92ec20b84964bb..e10c2b4582632a60bf85386faf6a13395025ba13`

Both SHAs resolve. The supplied base is the merge-base. The range contains 34 commits and 95 changed files, with 18,332 insertions and 51 deletions.

### Scope match

Confirmed before reviewing the implementation. All 95 changed files match the brief's expected paths. The subsequent HEAD `b22df2e` changes only the review document and was excluded from the implementation review.

### Files and context inspected

- `AGENTS.md` first, the round-6 brief, previous review records and build-side responses.
- The PL1 sprint record, library README and deployment instructions, relevant PROJECT-STATUS decisions and residual risks, ROADMAP, SECURITY-CHECKLIST, WORKFLOW and Supabase safety instructions.
- Migrations `0037`–`0043`, their rollback files and all fourteen verification scripts. Existing approval, admin-management and toolkit Storage definitions were consulted where the diff depends on them.
- All changed member and admin routes, both file handlers, library components and supporting modules, upload staging and renewal, validation, signing, privileged server access, CSP, lint restrictions, toolkit navigation, copy checks and relevant Preview tests.
- Supabase Storage v1.112.28 source, including operation assignment, transaction scope, object authorization and deletion.

### Commands and evidence

- `git rev-parse --verify`, `git merge-base`, `git rev-list --count`, `git diff --name-status`, `git diff --shortstat`, pinned `git show` and targeted `git grep` checks.
- TypeScript with `--noEmit --incremental false` passed. ESLint with `--no-cache` passed. The partial public-copy checker passed 45/45. Owner-delivery fidelity was not independently verified.
- `SUPABASE_SECRET_KEY` has one source reader, `privileged.ts`, and the privileged module has only its two permitted importers. The existing static build contained no secret-key prefix matches.
- Compared the restored function and policy definitions in the `0039`–`0043` downs with their predecessors. All 30 matched. Checked rollback ordering and preconditions.
- Reviewed the recorded TEST results for `0043` (320/320), `0040` (45/45) and `0041` (38/38), including the operation-aware delete probes. The `0040` and `0041` downs remain unrehearsed. `0043`'s restoration was rehearsed before its additional precondition, which was subsequently checked separately.
- Reviewed the recorded Preview results at `7981b3a`. The initial run had 174 first-attempt passes, two retry passes and one unrelated viewport failure. The affected file subsequently passed 17/17 and journeys passed 14/14 separately. At `6f873a3`, setup passed 3/3 and J14 passed 1/1.
- The production build evidence predates this head. Application behaviour is unchanged since `94052a6`. The recorded critical dependency-audit failure remains outside this diff, which changes neither dependency manifest nor lockfile.
- No installation, build, hosted test, database operation, migration or repository modification was performed during this review.

### Previous findings and full-range recheck

- **Round 1 — all three closed.** The CMS entry uses full-document navigation into the scoped upload CSP. Upload completion and renewal resolve the reservation server-side. TUS renewal preserves the reserved destination and resumable offset. The documented long-duration live-test limitation remains.
- **Round 2 — all five closed.** Approval and roster membership are required for admin access. Publication, replacement and removals commit atomically. Members have no direct library Storage policy. Server signing rechecks the authenticated caller, publication and exact object version. Seal and acceptance remain service-only. Production verification handles absent and intermediate schema states.
- **Round 3 — all four closed.** Registered and reserved objects retain their mutation protections. Cleanup releases references first. Admin removal and decline share the roster lock and recheck authorization. Attestation derives from the accepted upload. Denied library requests expose no collection-specific metadata, loading text or gated content through HTML or RSC.
- **Round 4 — all three closed.** The Storage guard protects registered object identity and bytes across privileged and ordinary writes. The attestation trigger locks the object during registration. Registered reads require the stamp and exact identity. The final policy shape satisfies the production verification predicates, including the documented `0037` row 5 exception.
- **Round 5 — closed.** `supabase/sql/migrations/0043_program_library_released_reads.up.sql:62–98` requires approved-admin authorization and distinguishes registered, reserved and released objects correctly.
  - Released objects receive SELECT authorization only during `object.delete_many` and `object.delete`. Download, signing, information, listing, copying, moving and other operation names fail that condition. Members and pending accounts fail the admin condition even during deletion.
  - Storage assigns the operation from its route definitions and writes it into the transaction scope. The caller cannot select that setting through the reviewed request paths.
  - Both deletion paths retain caller authorization. The separate bulk deletion implementation can return metadata for successfully deleted rows. The application consumes only the count at `src/lib/program-library/admin-actions.ts:104–112`. This does not grant an independent information read or access to surviving bytes.
  - Registered objects require exact attestation. Open reservations remain usable, and sealed reservations require their recorded identity. Upload checking, cancellation, stale claims and post-save cleanup remain compatible.
  - J14's PL-018 covers the released-object regression through hosted Storage. The broader operation matrix is SQL role simulation.

Other full-range checks passed. Page-level approval gates, admin actions, default-deny tables, hardened RPCs, private-bucket isolation, uniform file refusals, attachment and PDF handling, cover response protections, input validation, server-only secrets, scoped CSP, toolkit links, search, revalidation and the 4 · 22 · 83 proof numbers remain intact.

### Residual risks and deployment

The named residuals are acceptable within the recorded owner decisions.

- Previously issued links retain their existing authority. Admin-issued links can have longer lifetimes than the application's 60 seconds. Smart CDN caching can extend replay of previously authorized responses beyond token expiry. Immediate revocation is not guaranteed.
- D-PL1-c remains a narrowly constrained server-key exception with caller-derived authorization and restricted imports.
- PROJECT-STATUS §7 #32 appropriately retains the cleanup risk. The sweep processes up to 100 eligible orphans when an admin begins an upload. Without another upload, leftovers can persist indefinitely. The 24-hour threshold establishes eligibility, with no guaranteed deletion deadline.

Production remains on `0034`. Retain the documented deployment gates, including `0039` row 15 before application, migrations `0037`–`0043` in order, all production-safe verification checks, and the post-smoke cover replacement or removal followed by `0043` row 4 reading zero after one minute. Production Storage deletion behaviour remains to be confirmed by that smoke check.

### Findings

No findings. No serious correctness, authorization, Storage, data-safety, secret-boundary or build regression was identified in the reviewed diff.

> **Verdict: APPROVE** — All five rounds' findings are closed, with the documented residual risks acceptable and production verification gates retained.
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..e10c2b4582632a60bf85386faf6a13395025ba13` · Reviewed by Codex on 2026-12-22.

### Build-side note on round 6

The D-SYS-1 gate is met: an independent APPROVE over the pinned range, with no Blocking finding open.

**Production pre-flight (build side, read-only, after the approval).** Fourteen agents checked whether `0037`–`0043` will apply on production: seven checkers, one per migration plus the runbook, each followed by a verifier who tried to refute it. They used catalog reads only, on production and TEST, and wrote nothing. Every migration was verified **will apply**, with no blocker:
- every object the migrations depend on exists on production with the expected signature, and nothing they create already exists;
- `admin_remove_admin` and `admin_set_application_status` match what `0040` restates;
- `postgres` may create policies and triggers on `storage.objects` through `supautils`, set identically on both projects;
- `storage.objects` and `storage.buckets` have the same columns on both projects;
- Storage's operation helpers have identical source on both projects;
- nothing depends on the Darb `0035`/`0036`;
- all three admins on the roster are approved;
- every PROD-safe verification ran on production in its "not yet applied" state without error.

The runbook audit found two gaps for an owner pasting by hand, both fixed in `DEPLOYMENT.md`:
- `0037`'s verification is eleven separate queries, and the SQL Editor shows only the last result, so its checks are now run one at a time;
- step 4 said nothing about a failed paste. It now says to stop, not merge, run `rollback;` if the transaction is aborted, report the error, and re-paste safely once the cause is fixed. It also says to check each paste's success before the next, and to expect the destructive-operation confirmation.

**What changed after the reviewed head.** The later commits change only records and the owner's instructions:
- `b22df2e`, the build side's round-5 response;
- the commit that adds this record, updates the trackers and clarifies `DEPLOYMENT.md`'s steps 4, 5 and 7.

No code, migration, verification SQL or test changed, so the approval stands at the new head. What remains is the owner's: the production steps in [`DEPLOYMENT.md`](../program-library/DEPLOYMENT.md) (row 15 of the `0039` verification, `0037`–`0043` in one sitting, the read-only verifications, then the merge and the live smoke with row 4 of the `0043` verification).

**At the merge (2026-12-22).** Two more record commits followed: `99523de` (the production apply and its verification) and `6737537` (the owner's approval of FEATURE-LIST §I). Then `e79a059` merged `main` into the branch to bring in PR #119: `pnpm-lock.yaml` only (`cross-spawn` 7.0.6 to 7.1.2, reached through `eslint` and never shipped). PR #118's own diff against `main` was byte-identical before and after that merge, so nothing the reviewer approved moved. The owner merged PR #118 as `03852a3`, whose tree equals `e79a059`'s.
