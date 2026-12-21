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
- Reviewed head SHA: `f7502a7a4445d9bee78dc8edae26c0a1ca0861f8`
- **Immutable range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..f7502a7a4445d9bee78dc8edae26c0a1ca0861f8`**
- Sprint record: [`docs/sprint-prompts/pl1-program-library.md`](../sprint-prompts/pl1-program-library.md)
- Expected changed paths:
  - `supabase/sql/migrations/0037_program_library.up.sql`, `.down.sql`; `supabase/sql/verification/0037_verify_PROD_safe_readonly.sql`, `0037_verify_TEST_db_only.sql`
  - `supabase/sql/migrations/0038_program_library_upload_path.up.sql`, `.down.sql`; `supabase/sql/verification/0038_verify_PROD_safe_readonly.sql`, `0038_verify_TEST_db_only.sql` (added after round 1)
  - `src/app/(platform)/program/**` (the landing, `guides/`, `library/`, `layout.tsx`)
  - `src/app/admin/content/page.tsx` (one hub card), `src/app/admin/content/program-library/**`
  - `src/app/api/program-library/**` (two Route Handlers)
  - `src/components/program-library/**`, `src/lib/program-library/**`, `src/styles/program-library.css`
  - `src/lib/workspace-v2/section-href.ts` (new), `src/lib/workspace-v2/content.ts`, `src/components/workspace-v2/pw-guide-reader.tsx` (the Program toolkit's links now point at `/program/guides`)
  - `src/lib/admin/content-actions.ts`, `src/lib/admin/file-actions.ts` (revalidate `/program/guides` too)
  - `next.config.ts` (CSP, scope-change note), `scripts/verify-public-copy.ts` (scan the library dirs, scope-change note)
  - `tests/e2e/**`, `docs/**` (this file, the sprint record, `docs/program-library/**`, FEATURE-LIST, PROJECT-STATUS, ROADMAP, TECH-ARCHITECTURE)
- Review round: **2**. Round 1 (an independent Claude agent, range `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66`) asked for changes; its record and the build side's response are under *Review records* below. The fixes are commit `1b643bc` (code, `0038`, J11) and `f7502a7` (docs). **Review the whole range again, not only the fixes**, and confirm each round 1 finding is actually closed: ① the hub card now loads a new document and J11 arrives by clicking it; ② `finishUploadAction` uses only the database's reserved path for the byte check, registration and deletion; ③ the token renewal cannot be turned into a way to sign a path other than the reserved one.

**Confirm both SHAs resolve and the actual changed-file list matches the expected paths before you review anything.** A mismatch is reported and the review stops.

## Read for context

- [`AGENTS.md`](../../AGENTS.md), in full, first.
- The sprint record above, and [`docs/program-library/README.md`](../program-library/README.md) + [`DEPLOYMENT.md`](../program-library/DEPLOYMENT.md).
- [`docs/PROJECT-STATUS.md`](../PROJECT-STATUS.md) §1, §4, §5 (D-PL1-a), §7, and the PL1 row in [`docs/ROADMAP.md`](../ROADMAP.md).
- [`docs/SECURITY-CHECKLIST.md`](../SECURITY-CHECKLIST.md) §5 RLS · §6 auth/session · §8 Route Handlers · §13 production deployment · **§15 blocking invariants**.
- [`docs/WORKFLOW.md`](../WORKFLOW.md) §14 · [`docs/SUPABASE-MCP-SAFETY.md`](../SUPABASE-MCP-SAFETY.md).
- Existing patterns the diff mirrors: `0029` (the toolkit's bucket, its Storage policies and the compensation contract) and the toolkit's signed-URL download action.

## Sprint intent

- **Goal and exit condition.** `/program` becomes a two-card landing; the Program toolkit moves unchanged to `/program/guides` (old `/program#topic-…` links forward in the browser); approved members get a Program Library of published films, exhibitions and contacts at `/program/library` and its five collections; admins curate it at `/admin/content/program-library` (drafts, publish, unpublish, custom categories, private files, resumable direct-to-Storage uploads). Done when `0037` and `0038` are applied and verified on TEST with its down rehearsed, the checks and the full e2e suite are green on the Preview, and this review approves.
- **Out of scope (by the owner's brief):** bookings, calendars, payments, screening permissions, member submissions, ratings, favourites, any per-user state, Arabic, an admin redesign, public-page changes, proof-number changes, and adding the library to the Ctrl/⌘+K search (it has its own search).
- **Deliberate deviations, already recorded in `PROJECT-STATUS.md`:** migration numbered `0037` (D-PL1-a); verification files named `0037_verify_*`, not `PL1*`; `next.config.ts` and `scripts/verify-public-copy.ts` touched under scope-change notes; FEATURE-LIST §I added as PROPOSED lines.
- **Preview state:** the Vercel Preview of PR #118 (each push deploys its own). The last commit that changes code is `1b643bc`; `f7502a7` changes docs and SQL comments only (plus the new read-only `0038_verify_PROD_safe_readonly.sql`). Tested at `1b643bc` (see Checks and evidence).
- **Database state:** ships `0037` (additive: 4 tables, 16 functions, 1 private bucket, 5 Storage policies, 40 preset categories) and `0038` (additive: one admin-only read of a pending upload's reserved path). Both applied to TEST on 2026-12-21; `0037`'s down rehearsed and its up re-applied; `0038`'s down run in a rolled-back transaction. **Deliberately NOT applied to production**: the owner applies `0037` then `0038` before merging (`DEPLOYMENT.md`). Production is on `0034`.

## Standing repo facts (already decided, not new findings)

- **The test suite is not a review command.** `pnpm run test:e2e` needs a deployed Preview and robot credentials. The build side ran it; verify the record, not the run.
- **Public writes are not yet rate-limited or CAPTCHA-verified** (SYS1.5, D-SYS-9, §7 #1). This diff adds no public write.
- **CSP shape before this diff:** `connect-src 'self'`; the YouTube embed origin is the only allow-list extension. **This diff widens `connect-src` by exactly one origin (the project's own `NEXT_PUBLIC_SUPABASE_URL` origin, https only), on `/admin/content/program-library/:path*` only**, as a second `headers()` entry that overrides the global one for those paths. The reason: admin film uploads go straight from the browser to Supabase Storage over TUS, so they never pass through a Vercel function body (4.5 MB cap). Judge whether that is scoped and safe; any wider effect is a finding. Because a CSP belongs to the loaded document, the one in-app entry (the Content admin card) is a plain `<a>` since round 1; the reverse (the wider `connect-src` lingering in the admin's tab after a soft navigation out) was accepted in round 1.
- **Migrations `0027`–`0034` are applied to production and immutable.** `0035`/`0036` belong to the unmerged Darb branch and are applied on TEST only (D-PL1-a).
- **`docs/page-copy/` and `docs/source-assets/` are gitignored.** The library's UI strings come from the owner's approved prototype, which stays off-repo under `output/` (never committed).
- **One accepted exposure, documented:** a member download is a 303 to a 60-second signed URL, whose `Location` necessarily names the bucket and an opaque object path (`entries/{entry id}/{role}/{uuid}.{ext}`). This is the toolkit's existing pattern. The admin editor's browser additionally receives the bucket name and its own reserved object name, to upload into. Neither reaches a member's page or payload.
- **CI's only red step is `pnpm audit --audit-level critical`**: a new critical advisory in `cross-spawn` (via `eslint`, dev-only) that this branch did not introduce (no `package.json` or lockfile change; `main` has the same dependency tree). It is reported to the owner as a separate fix, outside PL1.

## Checks and evidence

- Typecheck `pnpm run typecheck` ✅ · Lint `pnpm run lint` ✅ · Build `pnpm run build` ✅ (local, at `1b643bc`; `f7502a7` changes no TypeScript).
- Copy checker `pnpm exec tsx scripts/verify-public-copy.ts --without-delivery`: 45 checks, 0 failures.
- CI ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)): install, typecheck, lint, build green; **the blocking `pnpm audit --audit-level critical` step is red** on the `cross-spawn` advisory described above (not introduced here).
- **Launch Gate, full `pnpm run test:e2e` on the Preview of `1b643bc`**, non-production database: 186 tests · 184 passed first time · 2 passed on retry (PG-007 and PG-009, public-page load timeouts on the cold Preview, outside this diff) · 0 failed (20.2 min). The earlier full run at `7cdcb13` is superseded. It covers PL-001…PL-013 (`tests/e2e/program-library.spec.ts` and journey J11: from `/admin/content`, a click on the Program Library card, then a real resumable cover upload under the scoped CSP, a member seeing it, move to draft, the cover then 404), plus every pre-existing gate check over the new routes.
- Database, TEST only: `0037` applied; `0037_verify_TEST_db_only.sql` expected message recorded in the file; down rehearsed (fixed once for `storage.protect_delete`) and up re-applied. `0038` applied; `0038_verify_TEST_db_only.sql` returned exactly its expected message; `0038_verify_PROD_safe_readonly.sql` reads `ok = true`. **Production untouched** (on `0034`).
- Visual QA at nine widths, 320 → 1920, on the Preview; screenshots kept outside the repo.

A green run from an **earlier** commit is not evidence for this head.

## Hunt list (PL1-specific, on top of the template's ten)

1. **Approval enforcement.** Every library page (`/program`, `/program/guides`, `/program/library`, `[collection]`) gates on session **and** `is_approved` before any JSX or data read; the pending/declined account gets `PwSectionPending`. `get_program_library_entries()` and `get_program_library_file()` re-check `is_approved()` in the database.
2. **Admin authorization.** Every admin page calls `isAdmin()` first and `notFound()`s; every server action in `admin-actions.ts` re-checks `is_admin` before doing anything; every `admin_*` function raises 42501 without `is_admin()`. An approved non-admin can do nothing.
3. **Route isolation and streamed leakage.** No draft, storage path, bucket name or uploader id in any member HTML or RSC payload; no library string in a denied response (anonymous gets only the `/login?next=` instruction). The two Route Handlers answer every refusal with the same 404, `private, no-store`.
4. **RLS and function hardening.** Four tables: RLS on, zero policies, privileges revoked from `anon`/`authenticated`. Every `SECURITY DEFINER` function: `set search_path = ''`, fully-qualified names, revoke from `public, anon` before the grant, narrow returns. Internal helpers granted to no client role.
5. **Draft vs published.** `_program_library_visible` and the published-shape CHECK; unpublishing stops new signed URLs immediately (the file route re-checks every call) and the Storage SELECT policy for members goes through `program_library_object_visible()`.
6. **Private Storage isolation.** The bucket is private; its policies cannot sign or read a toolkit object, and the toolkit's cannot read a library object.
7. **Upload authorization and file replacement.** The browser never chooses the object path, and since round 1 the server never trusts the browser's copy of it (`0038`); the Storage INSERT policy admits only a pending upload the server registered; `finish` checks size and magic bytes before repointing; the old object is removed only after the new one is registered; a failed upload leaves the published file intact; stale pending uploads are reclaimed. Is there any way to overwrite or replace another entry's file, or to finish an upload twice?
8. **Secure download issuance.** 60-second TTL, attachment by default, inline only for a PDF exhibition preview, a sanitized download name, `Referrer-Policy: no-referrer`. The cover stream: image types only, `Vary: Cookie`, sandbox CSP, `private` cache.
9. **Input validation.** zod in the server actions, the database CHECKs as the backstop (HTTPS-only links, no credentials in the authority, email and phone shapes, lengths). `javascript:` and `data:` links impossible anywhere they render.
10. **Secrets.** Nothing beyond `NEXT_PUBLIC_*` in client code; no service-role key anywhere in the diff (normal authorization only).
11. **Regressions.** The Program toolkit at `/program/guides` (six focus areas, deep links, guide reader back links, admin revalidation), the CMS hub, the search index, and the 4 · 22 · 83 numbers.

## Safety lines (restated, never weakened)

- Never open, read, echo or copy `.env.local` or any live-value env file. Report a suspected secret by **file, line and type** only.
- Env vars and services by **name** only. Production Supabase is **read-only** from here.
- **This repository is public.** Nothing in your returned record may carry identities, account emails, gated content, Storage object paths, project refs or dashboard deep links.

## What to return

A paste-ready record: **Confirmed range** · **Scope match** · **Files and context inspected** · **Commands and evidence**, then one block per finding (Severity · Merge call · Location · Issue · Why it matters · Failure scenario · Suggested fix · Confidence), then exactly one verdict:

> **Verdict: [APPROVE / REQUEST CHANGES]** — [one-line reason].
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..f7502a7a4445d9bee78dc8edae26c0a1ca0861f8` · Reviewed by [REVIEWER] on [DATE].

If there is nothing to report, say **No findings** and list the gating, secret, storage, build and Preview paths you actually verified. **A bare approval is not a review.**

---

## After the review

- [ ] Append the returned record below, each round with its own range.
- [ ] Blocking findings are fixed on this branch; Should-fix items fixed or explicitly deferred (owner, reason, residual risk) into `PROJECT-STATUS.md` §7 or `POST-LAUNCH-BACKLOG.md`.
- [ ] Any substantive change after the reviewed head invalidates the approval: re-review the new head. The one exemption is a commit that only appends a review record.
- [ ] Before merging: the reviewed head is still the PR head; `0037` and then `0038` are applied and verified on production (`DEPLOYMENT.md`).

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
