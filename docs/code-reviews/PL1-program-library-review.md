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
- Reviewed head SHA: `eeb97b6eebb54f2c20055398782c5a4d9cb6bf66`
- **Immutable range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66`**
- Sprint record: [`docs/sprint-prompts/pl1-program-library.md`](../sprint-prompts/pl1-program-library.md)
- Expected changed paths:
  - `supabase/sql/migrations/0037_program_library.up.sql`, `.down.sql`; `supabase/sql/verification/0037_verify_PROD_safe_readonly.sql`, `0037_verify_TEST_db_only.sql`
  - `src/app/(platform)/program/**` (the landing, `guides/`, `library/`, `layout.tsx`)
  - `src/app/admin/content/page.tsx` (one hub card), `src/app/admin/content/program-library/**`
  - `src/app/api/program-library/**` (two Route Handlers)
  - `src/components/program-library/**`, `src/lib/program-library/**`, `src/styles/program-library.css`
  - `src/lib/workspace-v2/section-href.ts` (new), `src/lib/workspace-v2/content.ts`, `src/components/workspace-v2/pw-guide-reader.tsx` (the Program toolkit's links now point at `/program/guides`)
  - `src/lib/admin/content-actions.ts`, `src/lib/admin/file-actions.ts` (revalidate `/program/guides` too)
  - `next.config.ts` (CSP, scope-change note), `scripts/verify-public-copy.ts` (scan the library dirs, scope-change note)
  - `tests/e2e/**`, `docs/**` (this file, the sprint record, `docs/program-library/**`, FEATURE-LIST, PROJECT-STATUS, ROADMAP, TECH-ARCHITECTURE)
- Review round: 1 (first round)

**Confirm both SHAs resolve and the actual changed-file list matches the expected paths before you review anything.** A mismatch is reported and the review stops.

## Read for context

- [`AGENTS.md`](../../AGENTS.md), in full, first.
- The sprint record above, and [`docs/program-library/README.md`](../program-library/README.md) + [`DEPLOYMENT.md`](../program-library/DEPLOYMENT.md).
- [`docs/PROJECT-STATUS.md`](../PROJECT-STATUS.md) §1, §4, §5 (D-PL1-a), §7, and the PL1 row in [`docs/ROADMAP.md`](../ROADMAP.md).
- [`docs/SECURITY-CHECKLIST.md`](../SECURITY-CHECKLIST.md) §5 RLS · §6 auth/session · §8 Route Handlers · §13 production deployment · **§15 blocking invariants**.
- [`docs/WORKFLOW.md`](../WORKFLOW.md) §14 · [`docs/SUPABASE-MCP-SAFETY.md`](../SUPABASE-MCP-SAFETY.md).
- Existing patterns the diff mirrors: `0029` (the toolkit's bucket, its Storage policies and the compensation contract) and the toolkit's signed-URL download action.

## Sprint intent

- **Goal and exit condition.** `/program` becomes a two-card landing; the Program toolkit moves unchanged to `/program/guides` (old `/program#topic-…` links forward in the browser); approved members get a Program Library of published films, exhibitions and contacts at `/program/library` and its five collections; admins curate it at `/admin/content/program-library` (drafts, publish, unpublish, custom categories, private files, resumable direct-to-Storage uploads). Done when `0037` is applied and verified on TEST with its down rehearsed, the checks and the full e2e suite are green on the Preview, and this review approves.
- **Out of scope (by the owner's brief):** bookings, calendars, payments, screening permissions, member submissions, ratings, favourites, any per-user state, Arabic, an admin redesign, public-page changes, proof-number changes, and adding the library to the Ctrl/⌘+K search (it has its own search).
- **Deliberate deviations, already recorded in `PROJECT-STATUS.md`:** migration numbered `0037` (D-PL1-a); verification files named `0037_verify_*`, not `PL1*`; `next.config.ts` and `scripts/verify-public-copy.ts` touched under scope-change notes; FEATURE-LIST §I added as PROPOSED lines.
- **Preview state:** the Vercel Preview of PR #118 (each push deploys its own; the final run used the deployment of `7cdcb13`, the last commit that changes code — `eeb97b6` adds docs only), tested at `7cdcb13` (see Checks and evidence).
- **Database state:** ships `0037` (additive: 4 tables, 16 functions, 1 private bucket, 5 Storage policies, 40 preset categories). Applied to TEST on 2026-12-21, down rehearsed, up re-applied. **Deliberately NOT applied to production**: the owner applies it before merging (`DEPLOYMENT.md`). Production is on `0034`.

## Standing repo facts (already decided, not new findings)

- **The test suite is not a review command.** `pnpm run test:e2e` needs a deployed Preview and robot credentials. The build side ran it; verify the record, not the run.
- **Public writes are not yet rate-limited or CAPTCHA-verified** (SYS1.5, D-SYS-9, §7 #1). This diff adds no public write.
- **CSP shape before this diff:** `connect-src 'self'`; the YouTube embed origin is the only allow-list extension. **This diff widens `connect-src` by exactly one origin (the project's own `NEXT_PUBLIC_SUPABASE_URL` origin, https only), on `/admin/content/program-library/:path*` only**, as a second `headers()` entry that overrides the global one for those paths. The reason: admin film uploads go straight from the browser to Supabase Storage over TUS, so they never pass through a Vercel function body (4.5 MB cap). Judge whether that is scoped and safe; any wider effect is a finding.
- **Migrations `0027`–`0034` are applied to production and immutable.** `0035`/`0036` belong to the unmerged Darb branch and are applied on TEST only (D-PL1-a).
- **`docs/page-copy/` and `docs/source-assets/` are gitignored.** The library's UI strings come from the owner's approved prototype, which stays off-repo under `output/` (never committed).
- **One accepted exposure, documented:** a member download is a 303 to a 60-second signed URL, whose `Location` necessarily names the bucket and an opaque object path (`entries/{entry id}/{role}/{uuid}.{ext}`). This is the toolkit's existing pattern. The admin editor's browser additionally receives the bucket name and its own reserved object name, to upload into. Neither reaches a member's page or payload.
- **CI's only red step is `pnpm audit --audit-level critical`**: a new critical advisory in `cross-spawn` (via `eslint`, dev-only) that this branch did not introduce (no `package.json` or lockfile change; `main` has the same dependency tree). It is reported to the owner as a separate fix, outside PL1.

## Checks and evidence

- Typecheck `pnpm run typecheck` ✅ · Lint `pnpm run lint` ✅ · Build `pnpm run build` ✅ (local, at `7cdcb13`; `eeb97b6` changes docs only).
- Copy checker `pnpm exec tsx scripts/verify-public-copy.ts --without-delivery`: 45 checks, 0 failures.
- CI ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)): install, typecheck, lint, build green; **the blocking `pnpm audit --audit-level critical` step is red** on the `cross-spawn` advisory described above (not introduced here).
- **Launch Gate, full `pnpm run test:e2e` on the Preview of `7cdcb13`**, non-production database: 186 tests · 183 passed first time · 3 passed on retry (`/bring-ph` load timeouts in PG-004/006/007, public pages outside this diff) · 0 failed. It covers PL-001…PL-013 (`tests/e2e/program-library.spec.ts` and journey J11: a real resumable cover upload under the scoped CSP, a member seeing it, move to draft, the cover then 404), plus every pre-existing gate check over the new routes.
- Database, TEST only: `0037` applied; `0037_verify_TEST_db_only.sql` expected message recorded in the file; down rehearsed (fixed once for `storage.protect_delete`) and up re-applied. **Production untouched** (on `0034`).
- Visual QA at nine widths, 320 → 1920, on the Preview; screenshots kept outside the repo.

A green run from an **earlier** commit is not evidence for this head.

## Hunt list (PL1-specific, on top of the template's ten)

1. **Approval enforcement.** Every library page (`/program`, `/program/guides`, `/program/library`, `[collection]`) gates on session **and** `is_approved` before any JSX or data read; the pending/declined account gets `PwSectionPending`. `get_program_library_entries()` and `get_program_library_file()` re-check `is_approved()` in the database.
2. **Admin authorization.** Every admin page calls `isAdmin()` first and `notFound()`s; every server action in `admin-actions.ts` re-checks `is_admin` before doing anything; every `admin_*` function raises 42501 without `is_admin()`. An approved non-admin can do nothing.
3. **Route isolation and streamed leakage.** No draft, storage path, bucket name or uploader id in any member HTML or RSC payload; no library string in a denied response (anonymous gets only the `/login?next=` instruction). The two Route Handlers answer every refusal with the same 404, `private, no-store`.
4. **RLS and function hardening.** Four tables: RLS on, zero policies, privileges revoked from `anon`/`authenticated`. Every `SECURITY DEFINER` function: `set search_path = ''`, fully-qualified names, revoke from `public, anon` before the grant, narrow returns. Internal helpers granted to no client role.
5. **Draft vs published.** `_program_library_visible` and the published-shape CHECK; unpublishing stops new signed URLs immediately (the file route re-checks every call) and the Storage SELECT policy for members goes through `program_library_object_visible()`.
6. **Private Storage isolation.** The bucket is private; its policies cannot sign or read a toolkit object, and the toolkit's cannot read a library object.
7. **Upload authorization and file replacement.** The browser never chooses the object path; the Storage INSERT policy admits only a pending upload the server registered; `finish` checks size and magic bytes before repointing; the old object is removed only after the new one is registered; a failed upload leaves the published file intact; stale pending uploads are reclaimed. Is there any way to overwrite or replace another entry's file, or to finish an upload twice?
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
> Reviewed range: `220eacd54a0b3136b0b6c08cac92ec20b84964bb..eeb97b6eebb54f2c20055398782c5a4d9cb6bf66` · Reviewed by [REVIEWER] on [DATE].

If there is nothing to report, say **No findings** and list the gating, secret, storage, build and Preview paths you actually verified. **A bare approval is not a review.**

---

## After the review

- [ ] Append the returned record below, each round with its own range.
- [ ] Blocking findings are fixed on this branch; Should-fix items fixed or explicitly deferred (owner, reason, residual risk) into `PROJECT-STATUS.md` §7 or `POST-LAUNCH-BACKLOG.md`.
- [ ] Any substantive change after the reviewed head invalidates the approval: re-review the new head. The one exemption is a commit that only appends a review record.
- [ ] Before merging: the reviewed head is still the PR head; `0037` is applied and verified on production (`DEPLOYMENT.md`).

---

# Review records
