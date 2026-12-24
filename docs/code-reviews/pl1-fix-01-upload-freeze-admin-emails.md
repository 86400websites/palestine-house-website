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
- Reviewed head SHA: `bb30eedfca8f65df5ced4600fc863e9c12faf7a8`
- **Immutable range: `824cbd72a53cb3b1e73223670f208f8b8078751f..bb30eedfca8f65df5ced4600fc863e9c12faf7a8`**
- Sprint record: [`docs/sprint-prompts/pl1-fix-01-upload-freeze-admin-emails.md`](../sprint-prompts/pl1-fix-01-upload-freeze-admin-emails.md)
- Expected changed paths:
  - `src/lib/program-library/head-bytes.ts` (new), `admin-actions.ts`, `tus-upload.ts`, `privileged.ts` (header comment only)
  - `src/components/program-library/pl-editor.tsx`, `src/styles/program-library.css`, `src/app/admin/content/program-library/layout.tsx` (`maxDuration`)
  - `src/lib/resend/notify-admins.ts` (new), `src/app/api/resend/contact/route.ts`, `src/lib/auth/actions.ts`
  - `eslint.config.mjs` (one more permitted reader of `SUPABASE_SECRET_KEY`)
  - `scripts/verify-program-library-upload.ts`, `scripts/verify-notify-admins.ts` (new), `tests/e2e/journeys.spec.ts`, `tests/e2e/helpers/realistic-files.ts` (new)
  - Docs: `AGENTS.md`, `CLAUDE.md`, `README.md`, and under `docs/`: `EMAIL-SETUP-CHECKLIST`, `ENV-VARS-SAFETY`, `FEATURE-LIST`, `PROJECT-STATUS`, `ROADMAP`, `SECURITY-CHECKLIST`, `TECH-ARCHITECTURE`, `program-library/README`, `program-library/DEPLOYMENT`, and the sprint record; and `supabase/sql/README.md` (a rule's wording; no SQL)
  - This file, in an earlier version that pins `d5cae01`. The version you are reading is committed after the reviewed head, because it names it; use this one's range
- Review round: **1**.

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
- **Preview state:** the Vercel Preview of PR #122. The last commit that changes app behaviour is `3c5b680`; `15687b2` changes tests, and later commits change docs only.

## Standing repo facts (already decided, not new findings)

- **The test suite is not a review command.** `pnpm run test:e2e` needs a deployed Preview and robot credentials. The build side ran it; verify the record, not the run. The two `scripts/verify-*.ts` files above are offline and you may run them.
- **Public writes are not yet rate-limited or CAPTCHA-verified** (SYS1.5, §7 #1). This diff adds no public write, but it multiplies the emails an existing one sends by the number of admins (§7 #33).
- **`SUPABASE_SECRET_KEY` in `privileged.ts`** is an earlier owner decision (D-PL1-c). Its second reader, `notify-admins.ts`, is D-PL1F-a: owner-approved in principle, and its implementation is what you are asked to judge.
- **Saving the entry has no limit in the browser** (§7 #34): not the save that creates a new entry's draft before its files go up, nor the last one, nor the lost-answer check after it. Left on purpose; the server ends each at 60 seconds.

## Checks and evidence

- **Full suite, every group, on the Preview of `15687b2`** (app code as at `3c5b680`): **193 tests · 193 passed at the first attempt · 0 retries · 0 failed**, 2026-12-24. Run group by group with one worker: sign-in 3 · desktop and 320 px 142 (34.7 min) · morning 32 (2.4 min) · journeys 16 (20.5 min), J15 and J16 among them. An earlier full run on `e376079`, before the outage rule, was also 193 of 193.
- **J15 on a brand-new entry:** its first run on the same Preview created its robot entry, failed the first check on purpose and finished on the retry, with one entry in TEST afterwards. Later runs reuse that entry.
- **Offline scripts** at `15687b2`: `verify-program-library-upload.ts` 26 of 26 and `verify-notify-admins.ts` 19 of 19.
- **CI** on `15687b2`: install, typecheck, lint, build and audit green. Typecheck and lint also pass locally. A local `pnpm run build` passed earlier on the branch and was not repeated; CI and Vercel built the final code.
- **TEST after the run** (read-only): four robot entries, all drafts; no files, no uploads, no stored objects.

A green run from an **earlier** commit is not evidence for this head.

## Hunt list (specific to this diff, on top of the template's ten)

1. **The secret key.** Can `notify-admins.ts` be reached from client code, return or log an address, take a recipient from its caller, or do anything beyond its one read? Is the key still unreadable everywhere else (ESLint, imports, the client bundle)?
2. **Who gets a copy.** Only accounts on the admin roster **and** approved; never a partner, an applicant or an ex-admin. One message each, so no admin sees another's address. Nothing sent unless `VERCEL_ENV` is `production`.
3. **The business inbox.** Same recipient, subject, text, reply-to and failure behaviour as before, on both forms. Can a failed or slow admin lookup delay, fail or change the visitor's response?
4. **Untrusted text in the copies.** Name, subject and message come from the public. Header injection, or a reply-to that is not the submitter?
5. **The bounded read.** Does `readHead` always settle: no response, a body that never ends, one shorter than the limit, a server that ignores `Range`? Can a partial read pass a file the full read would refuse?
6. **Seal → check → accept.** Is the order unchanged, and is a file whose bytes could not be read still refused, with nothing registered?
7. **The uploader.** Does it always continue from the offset Storage confirms? Can a late event from an abandoned request settle, repeat or corrupt a later one? Is every loop bounded without cutting off a slow link that is making progress? A file over 100 MB with some of it stored retries for up to ten minutes instead of three stalls: is that bounded, and does it stay off photos?
8. **The editor.** Can any path leave it busy, submit twice, lose what was typed, show success before the server accepts, or change a published entry when a replacement fails? Can releasing a reservation without waiting for it delete a file that is in use?
9. **`maxDuration = 60`.** Does it cover the server actions of all three editor pages, and is any legitimate action likely to need longer?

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

- [ ] Append the returned record below, each round with its own range.
- [ ] Blocking findings are fixed on this branch; Should-fix items fixed or explicitly deferred (owner, reason, residual risk) into `PROJECT-STATUS.md` §7.
- [ ] Any substantive change after the reviewed head invalidates the approval: re-review the new head. The one exemption is a commit that only appends a review record.
- [ ] The owner merges. Then: one contact message on the live site, and one real upload.

---

# Review records
