# Applying 0047, 0049, 0050 and 0051 to Supabase TEST

Nothing here has been applied to a hosted database. Each step needs the owner's
approval and is done by hand, on **TEST** only. Production is not part of this
guide. 0045 stays off: nothing needs it.

| File | What it does | Changes existing rows? |
| --- | --- | --- |
| `0047_darb_decision_history` | Keeps replaced decisions in a history | No |
| `0049_darb_plan_consistency` | One-step "Save to event plan", history for every kind of decision, replies keep their choices and Library matches after a refresh | No |
| `0050_program_library_contact_privacy` | Members can no longer read contact emails and mobile numbers by calling the database directly | No |
| `0051_darb_conflict_code` | When two saves collide the second gets an answer at once instead of waiting for ever | No |

**Never stop after 0047.** On its own it refuses ordinary attendance edits once
an attendance decision exists. 0047 and 0049 belong together, and 0051 must come
after both, because 0047 brings back the code that 0051 corrects.

The updated application requires 0049 for review saves and fails closed if it
is missing. A pending draft can be accepted only while its stored generation
version matches the event, including the verified same-turn memory update.
Any later event edit makes the draft stale, even if unrelated. Dismiss it or
copy useful text manually into the plan editor; no new AI request is required.
Before 0050, members can still read contact details through the API.
Keep testers paused until the updated application is serving TEST: older app
versions do not enforce the temporary-draft and fallback protections.

## 1. Before

1. Open the Supabase dashboard and check that the project is **TEST**
   (`sdszcralogcrujtyghig`), not Production.
2. Take a backup (Database, Backups), or note the time of the latest one.
3. Ask Beta testers to pause for ten minutes.
4. In the SQL editor run all of `docs/darb/0049-PREFLIGHT-READONLY.sql`. It only
   reads. Every row with a "wanted" value must say `ok = true`. Copy rows 20 to 23.

**Stop** if any row says false. In particular, if row 7, 8, 9 or 10 is false some
of this has been applied before and needs a look first.

## 2. Apply, one file at a time

Paste the whole file, run it, and wait for success before the next one:

1. `supabase/sql/migrations/0047_darb_decision_history.up.sql`
2. `supabase/sql/migrations/0049_darb_plan_consistency.up.sql`
3. `supabase/sql/migrations/0050_program_library_contact_privacy.up.sql`
4. `supabase/sql/migrations/0051_darb_conflict_code.up.sql`

Each file is one transaction: if it fails, that file changed nothing. If 0049
fails after 0047 succeeded, run the 0047 rollback (section 4) and stop.

## 3. After

1. Run all of `docs/darb/0049-POST-MIGRATION-VERIFY.sql`. Every row with a
   "wanted" value must say `ok = true`, and rows 21 to 24 must equal the preflight's 20 to 23.
2. If the app reports a missing function, run `notify pgrst, 'reload schema';`
   once. It only refreshes the API's list of functions.
3. In the Beta: change 50 guests to 100, review and save. The plan, Word and PDF
   should all say 100, and "Previous decisions" should show the old one.
4. Open the same event in two windows and change the same detail in both. The
   second window should ask which version to keep within a few seconds.

## 4. Rolling back

Newest first, stopping where you need to:

1. `0051_darb_conflict_code.down.sql`
2. `0050_program_library_contact_privacy.down.sql` (contact details become readable again)
3. `0049_darb_plan_consistency.down.sql`
4. `0047_darb_decision_history.down.sql`

Events, tasks, messages and the decision history table are kept. Because the table
stays, preflight row 7 says `false` if you apply everything again later. That one
row is expected after a rollback.

## What was tested

On a throwaway PostgreSQL 16 with this repository's migrations, not on TEST:
applying over existing events left every row identical, both check scripts ran,
permissions and overlapping saves behaved as described, stale drafts remained
pending (including after 0051), and rolling back all four files and applying
them a second time preserved the event and decision history. Hosted settings,
event triggers and TEST's real data were not available. See
`tests/integration/darb-local-db.mjs`.

## Production, later

The contact-details issue that 0050 closes is in the Program Library itself, so it
also exists wherever 0037 to 0039 are applied. Plan 0050 for Production separately,
**after** the site version that reads contacts through the server is live there.
