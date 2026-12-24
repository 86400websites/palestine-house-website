# Sprint PL1-FIX-01 — Program Library upload freeze + admin email copies

| | |
|---|---|
| **Date merged** | — (built and approved 2026-12-24; the owner merges) |
| **Branch / PR** | `claude/pl1-fix-01-upload-and-admin-emails` (from `main` = `824cbd7`) / [#122](https://github.com/86400websites/palestine-house-website/pull/122) |
| **Review** | [`code-reviews/pl1-fix-01-upload-freeze-admin-emails.md`](../code-reviews/pl1-fix-01-upload-freeze-admin-emails.md): required (D-SYS-1), because the diff adds a second reader of the Supabase secret key. Round 1 (Codex, 2026-12-24): REQUEST CHANGES, two Blocking findings, both real, both fixed. **Round 2: APPROVE, no findings**, over `824cbd7..dd37b41` |
| **Goal** | Uploads in the Program Library editor finish and save, or say what went wrong and let the admin try again. Every approved admin gets a copy of the site's application and contact emails, with the business inbox unchanged. |

No migration, no RLS change, no new dependency, no new environment variable. Production stays on `0043`; the next migration is still `0044`.

## Root cause (confirmed)

After an upload, the server reads the file's first 1,024 bytes to check it is the type it claims to be. `firstBytes()` in `admin-actions.ts` stopped there and awaited `reader.cancel()`. Next.js wraps `fetch`, and a request without an abort `signal` gets back one half of a split response. Cancelling one half waits for the other, which nobody reads, so the wait never ended.

- **Every file of 1 KB or more was affected, on every attempt:** covers, PDFs, ZIPs, guides and films. PL1's tests used images of about 70 bytes, which reach their end before the cancel, so all of them passed.
- **Reproduced offline** with Next's own code: a body of 70 or 1,023 bytes finishes, and one of 1,024 hangs. The script below keeps that as a control.
- **Matches production's own records** (read-only, the owner's attempts of 2026-12-23): eight cover uploads, none accepted. In the seven the logs still showed, Storage took the file, the server sealed it and requested the first bytes, and nothing followed.

The brief's second path was real too: the uploader's `XMLHttpRequest` had no time limit, so a final request whose answer never came would wait for ever. It was not what stopped these uploads, because Storage had answered.

## What shipped

**The upload**
- `src/lib/program-library/head-bytes.ts` (new): the bounded read. It fetches with an abort signal, which Next does not split, races the read against a deadline and never waits on a cancel.
- `src/lib/program-library/admin-actions.ts`: uses it, 8 seconds an attempt, three attempts. A file whose bytes could not be read now says "We could not check that file. Your details are still here. Please try again." The type check and the seal → check → accept order are unchanged.
- `src/lib/program-library/tus-upload.ts`: each request gives up after 60 quiet seconds (30 to 60 for a reply, 300 for the last one of a file over 100 MB), then asks Storage how much it has and continues from there. It stops after three stalls in a row with no progress, except that a file over 100 MB with some of it stored keeps trying for up to ten minutes, because a retry starts from the first byte. The whole upload has no time limit.
- `src/components/program-library/pl-editor.tsx` + `src/styles/program-library.css`: Preparing upload… → Uploading… X% → Verifying image… (or file…) → Saving…, announced to screen readers and also shown by the buttons, on phones too. The percentage stops at 99 until the server accepts the file. A failure gives the buttons back and keeps the form.
- `src/app/api/program-library/upload/route.ts` and `src/lib/program-library/upload-api.ts` (new, review round 1): the editor's calls around an upload (begin, renew, finish, cancel, remaining) are plain requests, each cancelled after 75 seconds (30 for a renewal). As server actions they queued one behind another and none could be cancelled, so a check that never answered also held the retry. The functions and their approved-admin gate are the same ones; the route accepts this site's own pages only. Saving the entry is still a server action.
- `src/app/admin/content/program-library/layout.tsx`: `maxDuration = 60`, so a hung save is ended; the new route has the same limit.

**The emails**
- `src/lib/resend/notify-admins.ts` (new): one separate email per approved admin, sent after the response, in Production only. The list is the Admins page. The secret key is used for one question, the approved admins' addresses (**D-PL1F-a**). Who is an approved admin is asked again as the last read before sending (review round 1), so someone removed meanwhile gets no copy; if that cannot be answered, no copy goes out.
- `src/app/api/resend/contact/route.ts`, `src/lib/auth/actions.ts`: the business email is the same as before; the copies follow it.
- `eslint.config.mjs`: names the second permitted reader of the key.

**Tests**
- `scripts/verify-program-library-upload.ts` and `scripts/verify-notify-admins.ts` (new): offline, in seconds.
- `tests/e2e/program-library.spec.ts`, `tests/e2e/helpers/upload-route.ts` (new) and J12: PL-021, who may use the new endpoint.
- `tests/e2e/journeys.spec.ts` J15 and J16, `tests/e2e/helpers/realistic-files.ts` (new): PL-019 and PL-020, on TEST with files of real size.

## Prompt used
<details><summary>The owner's brief and the agreed plan</summary>

```text
SPRINT PL1-FIX-01 | Fix Program Library image upload freeze

Work against the latest main branch of 86400websites/palestine-house-website. Read AGENTS.md and CLAUDE.md first. Treat this as a small, surgical bug-fix sprint following PR #118, not a feature or redesign sprint.

BUG
The image upload reaches 100%, but the editor remains locked and the entry does not finish saving.

The read-only investigation identified two stall paths:
- src/lib/program-library/admin-actions.ts (398–433): firstBytes() awaits reader.cancel() after reading 1,024 bytes. Next.js can split the fetch response into two streams, causing cancellation to hang while the other branch remains unconsumed. This behavior was reproduced independently; confirm the exact failing path in TEST.
- src/lib/program-library/tus-upload.ts (106–138): XHR has no timeout handling, so a stalled final PATCH can leave the upload promise pending indefinitely.
- src/components/program-library/pl-editor.ts: the editor stays busy while awaiting finishUploadAction() (actual file: pl-editor.tsx, 371–402), leaving the UI stuck at 100%.

REQUIRED FIX
1. Resolve the post-upload verification hang. Use an explicit abort signal to bypass Next.js fetch deduplication, bound the verification request/body read, and ensure stream cleanup cannot block completion indefinitely. Preserve the limited-byte read, file-type checks and existing seal/accept security workflow.
2. Add sensible per-request/inactivity timeouts and bounded error recovery to the TUS uploader. Preserve resumability, confirmed server offsets and existing large-file support. Do not impose a short timeout on the entire upload.
3. Show clear, accessible progress states in the existing editor:
   - Preparing upload…
   - Uploading… X%
   - Verifying image… (indeterminate spinner)
   - Saving…
   - Success or a specific error with a safe retry path.
   Never display 100% as completed until server acceptance succeeds. Prevent duplicate submissions, but keep the interface responsive. Ensure failures release the busy state and preserve unsaved form values. Preserve the original published entry if a replacement fails.
4. Support valid portrait, landscape, square and non-standard image dimensions/aspect ratios. Keep existing JPG/JPEG, PNG and WebP support and the current 8 MB cover limit. Do not impose a fixed aspect ratio, distort, upscale or destructively crop source images. Keep existing card dimensions and approved layout; preserve proportions in displayed images and provide a loading/error fallback where needed.

ACCEPTANCE TESTS
- Upload and save realistic portrait, landscape, square and wide exhibition cover images, including files larger than 1 KB and one near the existing limit.
- Reproduce a stalled final PATCH, delayed/failed verification and interrupted connection. Confirm visible feedback, bounded recovery and successful retry without duplicate or orphaned records.
- Test both new entries and replacement covers, draft and published flows, plus an invalid image. Confirm existing PDF, ZIP and video upload behavior is unaffected.
- Add focused regression tests; the existing 1×1 PNG test alone is insufficient. Run typecheck, lint, build and relevant existing tests in TEST/Preview only.

STRICT SCOPE
No redesign, unrelated refactoring, dependency upgrades, schema migrations, RLS changes, permission changes, or changes to other features. Do not weaken file validation, private Storage, authorization, attestation or atomic saving. Preserve all existing functionality, layout and copy outside the affected upload UI.

Keep the diff minimal. Report the confirmed root cause, exact files changed, test evidence and any remaining uncertainty. Prepare the patch for independent review; do not merge, deploy to production or run production SQL without my approval.
```

The owner also asked, in the same message, for all admins to receive the website's email notifications, with the main business inbox kept "exactly as is", and to agree the plan first. The plan agreed (2026-12-24, "yes go ahead with the upload fix and admin emails"): both applications and contact messages; a separate copy per approved admin, the list taken from the Admins page; the secret key used only to look up those addresses; nothing sent to admins outside Production; one branch, one PR.

</details>

## Acceptance

| The brief asked for | Evidence |
|---|---|
| Portrait, landscape, square, wide; over 1 KB; one near the limit | J15: JPG 1200×1800, WebP 1800×1200, JPG 1000×1000, PNG 3240×810 at 7.8 to 8 MB. Each is fetched as a member and compared byte for byte, at its own proportions |
| Stalled final PATCH | J15 drops the answer to the last chunk of the big photo: the wait is said, Storage is asked for its offset, and no chunk is sent twice. The offline script covers the stall limits |
| Delayed or failed verification | J15 loses the check twice: before a first save it is never answered at all, and on a live entry the connection drops. Each time: a plain message, the form kept, the live cover untouched, and the same click then finishes. The offline script covers a delayed one |
| Interrupted connection | The offline script: dropped requests, resume from the confirmed offset, and a five-minute outage in the middle of a film |
| New and replacement; draft and published | J15: a draft with a cover and a PDF (on 2026-12-24 a brand-new entry whose first check failed on purpose, and TEST holds that one entry); published as it stands, replaced three times while live, back to draft |
| Invalid image | J15: a text file named `.png` is refused, and members keep the photo they had |
| No duplicate or orphaned records | J15: one entry after every retry, the brand-new one included, and TEST read afterwards: no files, uploads or stored objects left |
| PDF, ZIP and video | J15 (PDF, 400 KB) and J16 (MP4 7 MB, DOCX 60 KB, ZIP 1.5 MB), each compared byte for byte |

## Checks & results

- **Full suite, every group, on the Preview of `ca9ae1a`** (the last commit that changes the app or the tests), 2026-12-24, one worker: **201 of 201 passed, no retries** (sign-in 3, desktop 75, 320 px 75, morning 32, journeys 16). J15, J12 and PL-021 had also passed there on their own.
- **One run was thrown away, and why:** the build side first ran the journeys before the desktop and 320 px group. The last journey (AC-010) signs the approved robot out everywhere, so that group then had no session, and it failed from its first test. `playwright.config.ts` puts the journeys last for this reason. With the robots signed in again, the whole group was run from the start; the result above is that run.
- **The round 1 finding, proved on the code that had it:** J15 now leaves the first check unanswered and keeps it so until the retry has saved. Against the Preview of `1ec7823` it **fails**: the editor gives up at 75 seconds, the admin presses the same button, and in the next five minutes the page sends no request at all. On `ca9ae1a` the same run passes.
- **Offline scripts** at `ca9ae1a`: `verify-program-library-upload.ts` 32 of 32 and `verify-notify-admins.ts` 24 of 24. Of the new email cases, the removed admin, the withdrawn approval, the swapped account and the failed second read all failed on the round 1 code.
- **CI** on `ca9ae1a`: install, typecheck, lint, build and audit green. Typecheck and lint also pass locally.
- **TEST after the run** (read-only): four robot entries, all drafts; no files, no uploads, no stored objects. The upload that the failing run on the old code left behind was marked as over 24 hours old, and the editor's own sweep removed it and its file at the next upload.

## Deviations & learnings
- **Test files must be of realistic size.** A 70-byte image is a valid PNG and proved nothing about the read that failed at 1,024 bytes.
- **Any server `fetch` whose body is not read to the end needs an abort signal** while Next splits responses.
- **The build side read the diff three times before asking for this review.** The first read raised six points: three fixed (slow links that make progress no longer run out of attempts, the progress line shows on phones, only `VERCEL_ENV = production` may email admins), one refuted, one a repeat, one left as it is (below). The second found that a two-minute silence would end a long film upload, which is fixed, and that these docs claimed more than J15 and the email script proved, so both now test it. The third, over those fixes, corrected two sentences in these docs.
- **Codex found what those three reads missed (round 1).** Next.js runs a page's server actions one at a time, and a caller can stop waiting for one but never cancel it. Our time limit gave the buttons back while the unanswered call still held the queue. Anything that must be able to give up has to be a request it can cancel.
- **A new regression test has to be seen failing on the old code.** The first version of that J15 step passed there: taking a Playwright route handler away releases the request it was holding, and the late answer freed the queue. Running it against the old Preview showed that, a fresh reviewer found the same by reading, and the handler now stays until the retry has saved.
- Images needed no code change: sizes and shapes were never restricted, the cards already crop the view without stretching the picture, and a cover that fails to load already falls back to its collection's picture.

## Not proven, and left as it is
- **The admin copies have not been seen in an inbox.** They are sent in Production only, by design. The offline script runs both forms and proves who would be emailed and what they would get. After launch, one contact message settles that path, and the next real application settles the other.
- **No admin has uploaded on production with this code yet.** The owner's next real upload is that check.
- **The original freeze was not run through J15 on `main`'s code.** The script's control and production's logs show that failure.
- **An admin removed in the instant between the last check and Resend taking the emails still gets that one copy.** Closing it needs a migration and would still leave Resend's own delivery time. An email already sent cannot be called back either way.
- **Saving the entry has no limit in the browser, only the server's 60 seconds.** That holds for the save that creates a new entry's draft before its files go up, and for the last one. Giving up sooner on the first of those could make a second entry, because the browser cannot tell whether it landed. Mostly inherited from PL1.

## Follow-ups (owner)
- **Resend, checked 2026-12-24:** the free plan (100 emails a day, 3,000 a month) is enough at today's volume. With three admins a contact message is four emails and an application is five, so about 25 messages in a day would use it up, and the public forms have no rate limit until SYS1.5 (`PROJECT-STATUS.md` §7 #1, #33).
- FEATURE-LIST PL-019, PL-020, PL-021 and FM-009: approved by the owner, 2026-12-24.
- **Merge while nobody has the editor open.** A page loaded before the merge cannot start or check an upload on the new version; it says so and keeps the form, but the file has to be sent again after a reload.
- After the merge: send one contact message, retry a real upload, and reuse or finish the two entries the failed attempts left behind. Their stuck uploads are swept when an admin next begins an upload, once they are 24 hours old.
