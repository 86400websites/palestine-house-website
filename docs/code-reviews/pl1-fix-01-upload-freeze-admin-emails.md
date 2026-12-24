# Codex Review Brief — PL1-FIX-01 — upload freeze + admin email copies

> Filled from [`docs/templates/CODEX-REVIEW-PROMPT-TEMPLATE.md`](../templates/CODEX-REVIEW-PROMPT-TEMPLATE.md). Point the reviewer at this file ("read and execute `docs/code-reviews/pl1-fix-01-upload-freeze-admin-emails.md`"). The returned record is appended below; the reviewer never writes into the repo.
>
> **Required (D-SYS-1):** this diff adds a second reader of the RLS-bypassing Supabase key and changes the server side of admin uploads. **No merge while a Blocking finding stands.**

---

# The brief

You are my independent code reviewer for the Palestine House website.

Read [`AGENTS.md`](../../AGENTS.md) in the repo root **first**. It governs you: review style (serious issues only), the review priorities, the Security / App Router / Supabase / Vercel checks, and the 🔴 **Palestine House gating checks**, any failure of which is blocking. Follow it exactly. This brief adds facts; it does not relax a single rule in that file.

**Scope:** review the branch **DIFF only**, inside the pinned SHA range below, not the whole repo. Report **serious issues only**: correctness, security and data safety, secret leaks, broken approval gating, App Router boundary mistakes, Supabase risks, Vercel/env risks, build breakage. **No style nits. Do not critique the approved copy or the locked design.** Verify every claim against the diff.

**Do not make changes, stage, commit, push, merge, install dependencies, or run migrations.**

## Review target

- Repo: `palestine-house`. **This GitHub repository is PUBLIC.**
- PR: #122 — https://github.com/86400websites/palestine-house-website/pull/122
- Branch: `claude/pl1-fix-01-upload-and-admin-emails` (context only; it is not the review scope)
- Merge-base SHA: `824cbd72a53cb3b1e73223670f208f8b8078751f`
- Reviewed head SHA: `dd37b41649507ca646b4c5a0a825edf1f6ca4123`
- **Immutable range: `824cbd72a53cb3b1e73223670f208f8b8078751f..dd37b41649507ca646b4c5a0a825edf1f6ca4123`**
- What changed since round 1: `bb30eedfca8f65df5ced4600fc863e9c12faf7a8..dd37b41649507ca646b4c5a0a825edf1f6ca4123`
- Sprint record: [`docs/sprint-prompts/pl1-fix-01-upload-freeze-admin-emails.md`](../sprint-prompts/pl1-fix-01-upload-freeze-admin-emails.md)
- Expected changed paths:
  - `src/lib/program-library/head-bytes.ts` (new), `admin-actions.ts`, `tus-upload.ts`, `privileged.ts` (header comment only)
  - `src/components/program-library/pl-editor.tsx`, `src/styles/program-library.css`, `src/app/admin/content/program-library/layout.tsx` (`maxDuration`)
  - **Since round 1:** `src/app/api/program-library/upload/route.ts` (new), `src/lib/program-library/upload-api.ts` (new), `tests/e2e/helpers/upload-route.ts` (new), `tests/e2e/program-library.spec.ts`
  - `src/lib/resend/notify-admins.ts` (new), `src/app/api/resend/contact/route.ts`, `src/lib/auth/actions.ts`
  - `eslint.config.mjs` (one more permitted reader of `SUPABASE_SECRET_KEY`)
  - `scripts/verify-program-library-upload.ts`, `scripts/verify-notify-admins.ts` (new), `tests/e2e/journeys.spec.ts`, `tests/e2e/helpers/realistic-files.ts` (new)
  - Docs: `AGENTS.md`, `CLAUDE.md`, `README.md`, and under `docs/`: `EMAIL-SETUP-CHECKLIST`, `ENV-VARS-SAFETY`, `FEATURE-LIST`, `PROJECT-STATUS`, `ROADMAP`, `SECURITY-CHECKLIST`, `TECH-ARCHITECTURE`, `program-library/README`, `program-library/DEPLOYMENT`, and the sprint record; and `supabase/sql/README.md` (a rule's wording; no SQL)
  - This file, in an earlier version that pins `bb30eed`. The version you are reading is committed after the reviewed head, because it names it; use this one's range
- Review round: **2**. Round 1's record and the answer to it are at the end of this file. Judge the two fixes first, then the whole range.

**Confirm both SHAs resolve and the actual changed-file list matches the expected paths before you review anything.** A mismatch is reported and the review stops.

## Read for context

- [`AGENTS.md`](../../AGENTS.md), in full, first.
- The sprint record above, and [`docs/program-library/README.md`](../program-library/README.md).
- [`docs/PROJECT-STATUS.md`](../PROJECT-STATUS.md) §1, §5 (D-PL1-c, D-PL1-d, **D-PL1F-a**), §7 (#1, #32 to #34).
- [`docs/SECURITY-CHECKLIST.md`](../SECURITY-CHECKLIST.md) §4 · §8 · **§15 blocking invariants**, and [`docs/ENV-VARS-SAFETY.md`](../ENV-VARS-SAFETY.md).

## Sprint intent

- **Goal and exit condition.** An upload in the Program Library editor always ends: saved, or with a specific message, the form kept and a retry that works. (Saving the entry itself has no browser-side limit, §7 #34 below.) A failed replacement never changes what members see. Each approved admin gets a separate copy of application and contact emails, in Production only, and the business inbox gets exactly what it got before.
- **Out of scope (by the owner's brief):** redesign, refactoring, dependency upgrades, migrations, RLS or permission changes, other features. File validation, private Storage, authorization, attestation and atomic saving must not get weaker.
- **Database state:** no migration. Production and TEST are both on `0043`.
- **Preview state:** the Vercel Preview of PR #122. The last commit that changes the app or the tests is `ca9ae1a`; later commits change docs only.

## Standing repo facts (already decided, not new findings)

- **The test suite is not a review command.** `pnpm run test:e2e` needs a deployed Preview and robot credentials. The build side ran it; verify the record, not the run. The two `scripts/verify-*.ts` files above are offline and you may run them.
- **Public writes are not yet rate-limited or CAPTCHA-verified** (SYS1.5, §7 #1). This diff adds no public write, but it multiplies the emails an existing one sends by the number of admins (§7 #33).
- **`SUPABASE_SECRET_KEY` in `privileged.ts`** is an earlier owner decision (D-PL1-c). Its second reader, `notify-admins.ts`, is D-PL1F-a: owner-approved in principle, and its implementation is what you are asked to judge.
- **Saving the entry has no limit in the browser** (§7 #34): not the save that creates a new entry's draft before its files go up, nor the last one. (The lost-answer check after a save has had a limit since round 1.) Left on purpose; the server ends each at 60 seconds. It is also the only call the editor still makes as a server action, so it is the only one that can hold another up.

## Checks and evidence

- **Full suite, every group, on the Preview of `ca9ae1a`** (the last commit that changes the app or the tests), 2026-12-24, one worker: **201 of 201 passed, no retries** (sign-in 3, desktop 75, 320 px 75, morning 32, journeys 16). J15, J12 and PL-021 had also passed there on their own.
- **One run was thrown away, and why:** the build side first ran the journeys before the desktop and 320 px group. The last journey (AC-010) signs the approved robot out everywhere, so that group then had no session, and it failed from its first test. `playwright.config.ts` puts the journeys last for this reason. With the robots signed in again, the whole group was run from the start; the result above is that run.
- **The round 1 finding, proved on the code that had it:** J15 now leaves the first check unanswered and keeps it so until the retry has saved. Against the Preview of `1ec7823` it **fails**: the editor gives up at 75 seconds, the admin presses the same button, and in the next five minutes the page sends no request at all. On `ca9ae1a` the same run passes.
- **Offline scripts** at `ca9ae1a`: `verify-program-library-upload.ts` 32 of 32 and `verify-notify-admins.ts` 24 of 24. Of the new email cases, the removed admin, the withdrawn approval, the swapped account and the failed second read all failed on the round 1 code.
- **CI** on `ca9ae1a`: install, typecheck, lint, build and audit green. Typecheck and lint also pass locally.
- **TEST after the run** (read-only): four robot entries, all drafts; no files, no uploads, no stored objects. The upload that the failing run on the old code left behind was marked as over 24 hours old, and the editor's own sweep removed it and its file at the next upload.

A green run from an **earlier** commit is not evidence for this head.

## Hunt list (specific to this diff, on top of the template's ten)

1. **The secret key.** Can `notify-admins.ts` be reached from client code, return or log an address, take a recipient from its caller, or do anything beyond its one read? Is the key still unreadable everywhere else (ESLint, imports, the client bundle)?
2. **Who gets a copy.** Only accounts on the admin roster **and** approved; never a partner, an applicant or an ex-admin. Since round 1 both are read again, together, as the last read before sending. What remains is the moment between that answer and Resend's; is that window as small as it can be without a migration, and does a failed second read really stop the send? One message each, so no admin sees another's address. Nothing sent unless `VERCEL_ENV` is `production`.
3. **The business inbox.** Same recipient, subject, text, reply-to and failure behaviour as before, on both forms. Can a failed or slow admin lookup delay, fail or change the visitor's response?
4. **Untrusted text in the copies.** Name, subject and message come from the public. Header injection, or a reply-to that is not the submitter?
5. **The bounded read.** Does `readHead` always settle: no response, a body that never ends, one shorter than the limit, a server that ignores `Range`? Can a partial read pass a file the full read would refuse?
6. **Seal → check → accept.** Is the order unchanged, and is a file whose bytes could not be read still refused, with nothing registered?
7. **The uploader.** Does it always continue from the offset Storage confirms? Can a late event from an abandoned request settle, repeat or corrupt a later one? Is every loop bounded without cutting off a slow link that is making progress? A file over 100 MB with some of it stored retries for up to ten minutes instead of three stalls: is that bounded, and does it stay off photos?
8. **The editor.** Can any path leave it busy, submit twice, lose what was typed, show success before the server accepts, or change a published entry when a replacement fails? Can releasing a reservation without waiting for it delete a file that is in use?
9. **`maxDuration = 60`.** Does it cover the save on all three editor pages and the new route, and is any legitimate call likely to need longer?
10. **The new endpoint (round 1, finding 2).** `POST /api/program-library/upload`: can anyone but an approved admin learn or change anything with it, from this site or another? Is the same-origin check as strict as the one Next.js makes for a server action? Can `op` or `input` reach anything but the five functions, or skip their zod checks and `adminGuard`? Is it ever cached?
11. **No queue left.** Does any upload step still go through a server action? Calls can now overlap (a cancel beside a check, a late check beside a retry): can that delete a file in use, register one that was refused, or leave a second entry?

## Safety lines (restated, never weakened)

- Never open, read, echo or copy `.env.local` or any live-value env file. Report a suspected secret by **file, line and type** only.
- Env vars and services by **name** only. Production Supabase is **read-only** from here.
- **This repository is public.** Nothing in your returned record may carry identities, account emails, gated content, Storage object paths, project refs or dashboard deep links.

## What to return

A paste-ready record: **Confirmed range** · **Scope match** · **Files and context inspected** · **Commands and evidence**, then one block per finding (Severity · Merge call · Location · Issue · Why it matters · Failure scenario · Suggested fix · Confidence), then **Residual risks**, and end with:

> **Verdict: [APPROVE / REQUEST CHANGES]** — [one-line reason].
> Reviewed range: `[the immutable range pinned under Review target above]` · Reviewed by [REVIEWER] on [DATE].

If there is nothing to report, say **No findings** and list the gating, secret, storage, build and Preview paths you actually verified. **A bare approval is not a review.**

---

## After the review

- [x] Append the returned record below, each round with its own range.
- [x] Blocking findings are fixed on this branch; Should-fix items fixed or explicitly deferred (owner, reason, residual risk) into `PROJECT-STATUS.md` §7.
- [ ] Any substantive change after the reviewed head invalidates the approval: re-review the new head. The one exemption is a commit that only appends a review record.
- [ ] The owner merges. Then: one contact message on the live site, and one real upload.

---

# Review records

## Round 1 — Codex · 2026-12-24 · REQUEST CHANGES

- **PR #122:** Fix the Program Library upload freeze and email admins
- **Reviewer:** Codex
- **Date:** 2026-12-24

**Confirmed range**

- Merge base — 824cbd72a53cb3b1e73223670f208f8b8078751f
- Reviewed head — bb30eedfca8f65df5ced4600fc863e9c12faf7a8
- Branch — claude/pl1-fix-01-upload-and-admin-emails

Both commits resolve. The merge base is correct. The requested branch was already checked out and matches the fetched remote tip.

**Scope match**

PASS. All 30 changed paths match the review brief exactly. The subsequent branch commit changes only the review brief and is excluded from the reviewed range.

No migration, dependency change or environment file appears in the diff.

**Files and context inspected**

- Root AGENTS.md in full, review brief, sprint record and Program Library README.
- PROJECT-STATUS.md §§1, 5 and 7 as specified, SECURITY-CHECKLIST.md §§4, 8 and 15, and ENV-VARS-SAFETY.md.
- All changed application code, ESLint configuration, offline verification scripts, J15/J16 and their fixtures.
- Supporting upload validation, session gates, privileged operations, existing database functions and Storage protections through 0043.
- Installed Next.js Server Action queue and after() implementation, Resend batch implementation and existing local build artifacts.

Supporting files outside the diff were inspected solely to verify the changed behaviour.

**Commands and evidence**

| Check | Result |
|---|---|
| Git fetch, SHA resolution, merge-base and changed-path comparison | PASS |
| git diff --check | PASS |
| verify-program-library-upload.ts | 26/26 PASS |
| verify-notify-admins.ts | 19/19 PASS |
| Secret-key reader search in src/ | PASS — exactly two permitted modules |
| Existing local client bundle secret-marker scan | PASS — no matches |
| Existing functions configuration manifest | PASS — all three admin routes specify 60 seconds |
| GitHub CI at 15687b2 | Confirmed successful secret scan, install, typecheck, lint, build and audit |
| Vercel deployment status at 15687b2 | Confirmed successful |
| Preview browser suite | Sprint record reports 193/193, zero retries. Not rerun |

The pinned head differs from 15687b2 only in documentation. GitHub returned no separate workflow or deployment status for the exact pinned head.

The package-manager launcher encountered a fetch failure. Both permitted offline scripts were successfully executed using the already-installed local tsx executable.

No files were edited, staged or committed. No packages were installed, migrations executed, environment files opened or browser tests run.

### Finding 1 — A former admin can receive a private notification

- **Severity:** High
- **Merge call:** Blocking
- **Location:** src/lib/resend/notify-admins.ts:44–60, 64–80 · /api/resend/contact and /apply

**Issue.** The recipient lookup reads the admin roster, checks profile approval in a separate request, then resolves account addresses through further requests. These operations do not share a consistent database snapshot. Membership is never checked again before dispatch.

Removing an admin leaves their approved partner profile intact, as confirmed in 0040_program_library_review_r3.up.sql:98–142.

**Why it matters.** An account whose administrative access has been revoked can receive private application or contact information. The new privileged reader therefore does not reliably satisfy D-PL1F-a's approved-admin-only requirement.

**Failure scenario.**

1. A notification reads the roster while an account is an admin.
2. Another admin removes that account.
3. The subsequent profile query still finds the account approved.
4. The account lookup returns its address, and the batch includes the former admin.

A pending roster member removed and subsequently approved as an ordinary partner between the two reads could also qualify without ever simultaneously satisfying both conditions.

**Suggested fix.** Resolve membership, approval and account address together in one authoritative database snapshot, as close to dispatch as possible. A narrowly scoped, service-only database function would provide that guarantee at lookup time. If retaining the no-migration constraint, revalidate both conditions immediately before dispatch and explicitly assess the remaining concurrency window.

Add a regression case that changes roster membership between lookup stages.

- **Confidence:** High. The separate reads and removal semantics are directly verifiable. The concurrent scenario was established by code inspection.

### Finding 2 — A timed-out upload action can prevent every subsequent retry

- **Severity:** High
- **Merge call:** Blocking
- **Location:** src/components/program-library/pl-editor.tsx:83–93, 386–402, 414–437 and src/lib/program-library/tus-upload.ts:260–274 · /admin/content/program-library/new and /admin/content/program-library/[id]

**Issue.** The editor uses Promise.race() to stop waiting for upload preparation and verification. Token renewal uses the same approach. None of these timeouts cancels the underlying Next.js Server Action request.

The installed Next.js implementation serializes Server Actions. Its app-router-instance.js:45–86, 121–154 starts the next queued action when the preceding action settles. The underlying fetch in server-action-reducer.js:48–62 has no caller-controlled abort signal.

Consequently, the editor can release its busy state while the original request continues to occupy the action queue.

**Why it matters.** The admin receives a retry message and retains the form, but the retry can remain unable to reach the server. Recovering may require reloading the page and losing unsaved changes.

This directly affects the sprint's requirement that an unsuccessful upload leave a working retry.

**Failure scenario.**

1. An upload reaches verification.
2. The server finishes, but its response remains indefinitely pending in the browser.
3. After 75 seconds, the editor shows the verification error and enables the buttons.
4. Cancellation queues behind the unresolved verification action.
5. The admin retries. The next preparation action joins the same queue and eventually times out without starting.
6. Subsequent retries encounter the same problem.

The server's 60-second execution limit cannot terminate an independently stalled browser connection.

J15 aborts the intercepted request at tests/e2e/journeys.spec.ts:2098–2107. That rejects the original request and frees the queue, so the test does not exercise this failure.

**Suggested fix.** Give preparation, verification and renewal an independently cancellable request mechanism that cannot strand subsequent operations behind an unresolved Server Action. Preserve all existing server-side admin gates, validation and attestation checks.

Add a regression test that keeps the first verification request pending beyond the browser deadline, then proves a second attempt reaches the server and completes while retaining the form.

- **Confidence:** High. Verified against the editor and installed Next.js queue implementation. The exact browser failure was not executed.

**Verified protections**

The following checks passed within the reviewed scope.

| Area | Assessment |
|---|---|
| Secret isolation | Both permitted readers are server-only. No additional application reader or client-bundle secret marker found. |
| Recipient isolation | Each batch item contains one recipient. The business inbox is excluded from duplicate copies. |
| Production restriction | Admin dispatch requires an explicit Production environment match. |
| Visitor response | Admin work is scheduled through after(). Lookup and dispatch failures are contained. |
| Business inbox | Existing recipients, subjects, message bodies, reply-to fields and failure behaviour are preserved. |
| Upload verification | The bounded read handles silent responses, stalled bodies, short files and ignored range requests. The original freeze was reproduced by the offline control. |
| File validation | Existing extension rules, size limits and byte-signature predicates are unchanged. Shorter matching prefixes do not weaken the existing predicates. |
| Attestation | Session and approval checks remain in place. Seal → check → accept order and object identity checks are preserved. |
| Published entries | Failed verification does not register a replacement. Registration remains part of the atomic entry-save transaction. |
| Cancellation | Reservation release cannot delete a registered file through the inspected database and Storage protections. |
| TUS recovery | Offline tests confirm ordinary interrupted transfers, lost final replies, partial progress, slow transfers, renewal and bounded outage recovery. |
| Route gates | All three admin pages retain their own pre-render authorization checks. |

**Residual risks**

- Known issues #1 and #33 — Public-form abuse controls remain deferred. Additional notification copies increase consumption of the existing email allowance.
- Known issue #32 — Failed object deletion and previously issued signed links retain their documented limitations.
- Known issue #34 — Initial draft creation, final saving and lost-answer reconciliation retain their documented browser-side timeout limitation. Finding 2 concerns the newly bounded upload operations separately.
- Logging and public input — The notification exception handler still records raw exception messages. The offline tests demonstrate address-free logging for their simulated failures. They do not establish that every possible upstream exception is safe to log. Public subject fields also continue to permit embedded line breaks. No successful header injection or actual address disclosure was established.
- Production evidence — Actual admin inbox delivery and a real production upload remain unverified.
- Build evidence — The existing local build artifacts were inspected without rebuilding. Their exact originating commit was not independently established.

The original upload freeze is convincingly resolved, and the file-validation and attestation protections remain intact. Both blocking findings require correction and a review of the resulting new head before merge.

> **Verdict: REQUEST CHANGES — Recipient eligibility can become stale during lookup, and an unresolved Server Action can prevent the promised upload retry.**
> Reviewed range: 824cbd72a53cb3b1e73223670f208f8b8078751f..bb30eedfca8f65df5ced4600fc863e9c12faf7a8 · Reviewed by Codex on 2026-12-24.

### Build side's answer to round 1 · 2026-12-24

**Both findings are real, and both are fixed on this branch.** The new head is under *Review target*; round 1's range is superseded.

**Finding 1, a former admin can receive a notification.** Fixed in `src/lib/resend/notify-admins.ts` (`d600572`) without a migration, by the second route the finding offers. The roster and the approvals are both read again, together, as the last read before the send, and only an account in both answers gets a copy. If either cannot be read, no copy goes out. *Remaining window:* from that answer until Resend accepts the batch, which is one request. A removal inside it still reaches that admin once, for a message whose sending had begun. A single database snapshot would leave the same window, so it was not worth a migration in this sprint. The script changes the roster and the approvals between the stages, for both parts of the finding (an admin removed, and a waiting admin removed and then approved as a partner), and those cases failed on the round 1 code.

**Finding 2, a timed-out action holds every retry.** Fixed at the cause (`16e7c06`). The five calls around an upload are no longer server actions. They are requests to `POST /api/program-library/upload`, which the editor cancels when it gives up. The functions, their zod checks and `adminGuard` are the same ones, unchanged, and the route adds a same-origin check. PL-021 tests who may use it. J15 now leaves the first check unanswered past the browser's limit and until the retry has saved: on the round 1 code it fails, with no request leaving the page for five minutes after the retry; on this head it passes.

**From the residual risks.** Raw exception messages are no longer logged by the notification handler: only our own fixed sentences, or the error's kind. Line breaks in the public subject field are unchanged from before this sprint. The rest stand as recorded (§7 #1, #32 to #34).

**The build side's own check of these fixes** (two readers, then a verifier) found no fault in the app and two in the proof, both fixed in `ca9ae1a`: the first version of the J15 step let the lost check go before the retry, so it also passed on the old code, and the log check in the email script never reached the handler it was about.

## Round 2 — Codex · 2026-12-24 · APPROVE

- **PR #122:** Fix the Program Library upload freeze and email admins
- **Reviewer:** Codex
- **Date:** 2026-12-24

**Confirmed range**

- Merge base — 824cbd72a53cb3b1e73223670f208f8b8078751f
- Reviewed head — dd37b41649507ca646b4c5a0a825edf1f6ca4123
- Previous reviewed head — bb30eedfca8f65df5ced4600fc863e9c12faf7a8
- Branch — claude/pl1-fix-01-upload-and-admin-emails

All three commits resolve. The merge base is correct. The requested branch was fetched, checked out and updated using fast-forward only.

**Scope match**

PASS. All 34 changed files match the expected paths in the round 2 brief.

The subsequent commit, 4e15cef, changes only the review brief. It is excluded from the reviewed range.

No migration, dependency change, environment file, CSP change or deployment configuration change appears in the diff.

**Files and context inspected**

- Root AGENTS.md in full, updated review brief, round 1 record and build-side response.
- Sprint record, Program Library README and deployment documentation.
- PROJECT-STATUS.md §§1, 5 and 7 as specified, SECURITY-CHECKLIST.md §§4, 8 and 15, and ENV-VARS-SAFETY.md.
- All changed application code, ESLint configuration, verification scripts, browser-test changes and fixtures.
- Supporting session checks, upload validation, privileged operations and existing database and Storage protections through 0043.
- Installed Next.js request handling, Server Action queue, fetch behaviour and relevant Supabase client behaviour.

Supporting files outside the diff were inspected solely to establish the behaviour of the reviewed changes.

**Commands and evidence**

| Check | Result |
|---|---|
| Git fetch, checkout and fast-forward pull | PASS |
| Commit resolution and merge-base verification | PASS |
| Changed-file comparison | 34/34 match |
| git diff --check | PASS |
| verify-program-library-upload.ts | 32/32 PASS |
| verify-notify-admins.ts | 24/24 PASS |
| Secret-key reader search | PASS — exactly two permitted application modules |
| Existing local client bundle secret-marker scan | PASS — no matches |
| GitHub CI at ca9ae1a | Confirmed successful |
| Vercel deployment status at ca9ae1a | Confirmed successful |
| J15, J12 and eight PL-021 tests | Reported passing at first attempt on the relevant Preview |
| Full 201-test Preview suite | Still recorded as running at review time |

GitHub CI confirms successful secret scanning, installation, typechecking, linting, building and dependency auditing at ca9ae1a.

I verified that every change between ca9ae1a and the reviewed head is documentation only. GitHub returned no separate workflow or deployment result for the exact pinned head.

Both permitted offline scripts were executed using the existing local tsx executable. No installation was required.

The browser suite was not run. No repository files were edited, staged or committed. No migrations were executed or environment files opened.

### Round 1 findings — disposition

#### Finding 1 — A former admin can receive a private notification

| Field | Assessment |
|---|---|
| Original severity | High |
| Original merge call | Blocking |
| Round 2 disposition | CLOSED |
| Location | src/lib/resend/notify-admins.ts:46–115 |
| Confidence | High |

**Verification**

The implementation now performs the following sequence.

1. Reads the admin roster.
2. Selects approved accounts from that roster.
3. Resolves their account addresses.
4. Reads membership and approval again in parallel.
5. Retains only accounts present in both final results.
6. Removes duplicate destinations and the business inbox.
7. Dispatches separate messages in Production.

Both final database reads explicitly throw on failure. The enclosing Promise.all() must complete successfully before recipients are returned to the sending function.

An unsuccessful final read therefore prevents dispatch. The outer notification handler catches the failure without changing the visitor's response.

**Regression evidence**

The offline script passed all five additional notification checks.

- Admin removed during lookup.
- Approval withdrawn during lookup.
- Pending admin removed and subsequently approved as an ordinary partner.
- Failure of the final eligibility check.
- An exception containing an address must not reproduce that address in the log.

**Remaining window**

The final membership and approval queries are concurrent, independent reads. They do not constitute a single transactional snapshot. A revocation after one query has answered can still race the other query or the subsequent dispatch.

For the current roster size, the implementation performs both checks immediately before a single batch submission. This satisfies the no-migration remediation offered in round 1.

The remaining timing window is acceptable for this sprint. It is documented under residual risks below.

Merge call — Closed.

#### Finding 2 — A timed-out upload action can prevent every subsequent retry

| Field | Assessment |
|---|---|
| Original severity | High |
| Original merge call | Blocking |
| Round 2 disposition | CLOSED |
| Location | src/app/api/program-library/upload/route.ts:32–66, src/lib/program-library/upload-api.ts:26–50, src/components/program-library/pl-editor.tsx:369–435, 555–557 |
| Confidence | High |

**Verification**

The editor now makes all five upload-related operations through independent HTTP requests.

| Operation | Transport | Browser deadline |
|---|---|---|
| Begin | POST | 75 seconds |
| Renew | POST | 30 seconds |
| Finish | POST | 75 seconds |
| Cancel | POST | 75 seconds |
| Remaining | POST | 75 seconds |

Each request receives its own AbortController. The deadline remains active while the response body is being consumed.

The editor imports the five server functions through an erased type-only import in upload-api.ts. The editor's remaining direct Server Action is saveEntryAction, consistent with the documented exception.

An abandoned verification request can therefore no longer occupy the Next.js Server Action queue and prevent a later upload attempt from starting.

**Regression evidence**

All six additional offline upload checks passed.

- A second request completes while the first remains unanswered.
- A silent request expires.
- A partially received response expires.
- Both abandoned requests are actually cancelled.
- The same operation succeeds on retry.
- An outright refusal produces an error.

J15 now retains the unanswered interception until the retry has saved. The recorded failure on the round 1 Preview and subsequent pass on ca9ae1a provide relevant regression evidence.

Merge call — Closed.

### New findings

**No findings.**

No new serious correctness, authorization, data-safety, secret-handling or deployment defect was established in the reviewed range.

### New upload endpoint — security assessment

POST /api/program-library/upload

| Check | Assessment |
|---|---|
| Authentication | PASS — the operation functions establish the caller's session server-side. |
| Approval and admin membership | PASS — all five operations invoke adminGuard() before protected access. |
| Database authorization | PASS — the underlying database functions independently enforce admin eligibility. |
| Origin validation | PASS for the deployed host-based protection. Missing, invalid and foreign-host origins are rejected. |
| Operation selection | PASS — explicit five-operation allowlist using Object.hasOwn(). |
| Input validation | PASS — each operation retains its existing Zod schema. |
| Unexpected operations | PASS — inherited properties, arbitrary names and non-string operations are refused. |
| Caching | PASS — POST, force-dynamic handling, client no-store requests and private no-store responses. |
| Error handling | PASS — exceptions produce a generic refusal without upstream details. |
| Privileged access | PASS — the endpoint introduces no additional secret-key reader. |
| Execution limit | PASS — the route declares maxDuration = 60. |

The origin comparison follows Next.js's host-based Server Action protection and additionally rejects a missing Origin. It compares hosts without independently comparing schemes. No practical authorization bypass was established under the existing HTTPS deployment and session controls.

The endpoint does not expose general entry saving, publishing, arbitrary RPC execution or unrestricted Storage operations.

**Overlapping requests**

I traced the newly possible overlap between preparation, verification, cancellation and retry.

- Each new reservation has an independent identifier and object identity.
- A cancellation targets its particular reservation.
- Acceptance requires the original sealed object and its recorded version.
- A cancelled reservation cannot subsequently be accepted.
- Registration requires a verified reservation and occurs inside the entry-save transaction.
- A cancellation that arrives after registration cannot recover the consumed reservation for deletion.
- Existing database and Storage protections independently prevent deletion or replacement of registered objects.

I found no path introduced by the new transport that permits a late verification or cancellation to replace a published file, register a refused upload or create an additional entry.

### Whole-range verification

**Notifications and secret isolation**

**PASS.**

- The secret key remains confined to the two permitted server-only modules.
- The new reader accepts notification content without accepting a recipient or account identifier.
- The ESLint restrictions retain the existing privileged-module boundary.
- Application and contact notifications preserve the existing business inbox destination, subject, body, reply-to and failure behaviour.
- Admin copies are scheduled through after() and cannot directly change the form response.
- Dispatch requires an explicit Production environment match.
- Each message has one destination.
- Unexpected exception messages are no longer logged by the notification handler.
- Public input remains structured data passed to the provider. No demonstrated header injection or recipient substitution was established.

**Bounded verification and file validation**

**PASS.**

src/lib/program-library/head-bytes.ts:15–56 uses an explicit abort signal, a deadline covering request and body consumption, and cleanup that does not await stream cancellation.

The offline control reproduced the original freeze. The replacement passed tests covering silent servers, incomplete bodies, ignored range requests, short responses and files above the original failure threshold.

The existing file-signature predicates are unchanged. A shorter matching prefix cannot invalidate a successful match that the longer prefix would otherwise have rejected under those predicates.

The existing image formats and cover-size limit remain unchanged.

**Seal → check → accept**

**PASS.**

Verified in admin-actions.ts:420–480, privileged.ts:185–218 and the supporting database definitions.

1. The caller's session and approved-admin status are established.
2. The reservation supplies the authoritative object identity, role and extension.
3. The server seals the expected object and size.
4. The server reads and checks its bytes.
5. An unreadable or mismatched file fails before acceptance.
6. Acceptance rechecks object identity and version.
7. The subsequent atomic save registers the accepted upload.

The privileged module's behavioural implementation is unchanged. No permission, validation or attestation weakening was found.

**Resumable uploader**

**PASS.**

- Individual unanswered requests are bounded.
- Progress refreshes the inactivity deadline.
- A stalled request is rejected and aborted independently.
- Recovery queries Storage for the retained offset.
- Progress between interrupted requests restores the retry allowance.
- The extended outage allowance applies only to sufficiently large, partially stored files.
- Token renewal remains bounded.
- A slow transfer making progress has no short whole-file timeout.

The offline outage simulations confirmed recovery for an interrupted large transfer and eventual failure for a persistent outage. Photos do not inherit the extended allowance.

**Editor and published entries**

**PASS.**

- Progress remains below 100% pending server acceptance.
- Preparation, transfer, retry, verification and saving states are distinguished.
- Failed upload attempts release the busy state and retain pending files and form values.
- An already-created draft retains its identifier across upload retries.
- Previously accepted staged files can be reused.
- Failed replacement verification does not commit changes to the published entry.
- Registration, removals, fields and publication status remain part of one save transaction.

**Build, deployment and Preview**

PASS for the reviewed code and available evidence.

The three admin pages retain their own approval and admin checks before rendering. The editor layout and new upload route both declare a 60-second execution limit.

The bounded byte-read attempts consume at most 26 seconds including their scheduled retry delays, excluding surrounding service calls. File transfer itself remains direct to Storage.

The existing local build manifest confirms the three admin-page limits. That local artifact predates the new upload route, so the endpoint's limit was verified from source rather than from that artifact.

The last application-and-test commit has successful CI and Vercel statuses. The relevant targeted Preview tests are recorded as passing. The full 201-test result remains outstanding.

**Residual risks**

| Risk | Assessment |
|---|---|
| Admin revocation during final dispatch | Accepted residual. The parallel final reads are separate snapshots. A slow or retried query can extend the interval, and a notification already dispatched cannot be recalled. A future roster exceeding one batch would warrant revalidation per batch. |
| Entry saving — §7 #34 | Draft creation and final saving retain their documented browser-side timeout limitation. The five upload operations and lost-answer check are now independently bounded. |
| Storage cleanup — §7 #32 | Lost preparation responses or failed cleanup can leave temporary reservations or unreferenced objects until the existing stale-upload sweep. |
| Public-write protection — §7 #1 and #33 | Existing abuse-control deferral remains. Admin copies increase consumption of the email allowance. |
| Upload outage duration | The ten-minute allowance governs retry eligibility. An already-started request can extend actual elapsed time beyond ten minutes. Recovery remains bounded. |
| Deployment transition | Editors opened before deployment may require a reload and a repeated upload. The documented deployment precaution remains appropriate. |
| Production verification | Actual admin inbox delivery and a real production upload remain unverified. |
| Release evidence | The complete 201-test Preview result and the outstanding owner acceptance items should be recorded before release. |

### Merge recommendation

Approve the reviewed code. Both round 1 Blocking findings are closed. No new Blocking or Should-fix finding was established.

The outstanding full-suite result and owner acceptance remain release-process checks.

> **Verdict: APPROVE — Both round 1 blockers are resolved, and the reviewed changes preserve authorization, upload attestation and atomic publication.**
> Reviewed range: 824cbd72a53cb3b1e73223670f208f8b8078751f..dd37b41649507ca646b4c5a0a825edf1f6ca4123 · Reviewed by Codex on 2026-12-24.

### Build side's note on round 2 · 2026-12-24

**Approved, no findings.** Nothing in the app, the scripts or the tests has changed since the reviewed head; later commits change records only. The two release items Codex left open are closed: the full suite is under *Checks and evidence* above, and the owner approved FEATURE-LIST PL-021 with this round's additions to PL-020 and FM-009 the same day. The admin copies in a real inbox and a real upload on production are checked after the merge.
