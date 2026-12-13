# Darb | درب — TEST runbook (0035 on palestine-house-test-database)

Status on 2026-12-13: production preflight reviewed (clean). Nothing applied anywhere. Gemini stays disabled. Every hosted step below is run **by you**, by hand, on **TEST only**.

## 0. Production preflight — review of the nine rows

| # | Row | Your result | Meaning |
|---|---|---|---|
| 1 | PostgreSQL and public schema | OK (17.6) | Supported. 0035 needs no extension. |
| 2 | Identity and approval columns | OK | `auth.users.id`, `profiles.id`, `profiles.is_approved` present with the right types. |
| 3 | Required functions | OK | `auth.uid()`, `is_approved()`, `get_my_profile()`, `gen_random_uuid()` present. |
| 4 | Roles and user PK | OK | `anon`, `authenticated`, PK on `auth.users.id`. |
| 5 | programming_sessions | OK | The table exists. This row does **not** check its policies (see DARB-02 row 2). |
| 6 | CLI history | UNAVAILABLE | `supabase_migrations.schema_migrations` is absent or unreadable. That is consistent with the documented manual SQL Editor workflow (`supabase/sql/README.md` §1) and with the Dashboard's "No migrations". It is **not** evidence that 0001–0034 are missing; rows 2–5 prove the specific dependencies exist. |
| 7–8 | Relations / routines named `planning_*` | CLEAR | No naming collision with any table, index, sequence or function. |
| 9 | 0035 footprint | NO OBJECTS FOUND (0/5, 0 routines) | 0035 has never been applied, not even partially. No rerun question exists. |

**Verdict:** no missing dependency, no partial installation, no collision. **Next manual action on production: none.** Production waits until TEST passes and the owner reviews it.

Optional, read-only: run `DARB-02-TEST-BASELINE-READONLY.sql` on production too, purely to compare with TEST. Expected: rows 2–6 `OK`, row 7 `0 robot accounts` (robots must never exist on production), row 8 `NOT YET APPLIED`.

Locally reproduced (harness, not hosted): on a stand-in database built from this checkout, the preflight returns the same statuses as your production rows. After the current 0035 it returns `APPEARS PRESENT — 5 of 5, 17 routines`. On a database missing the baseline it returns `STOP` rows, and 0035 aborts with zero partial objects.

## 1. Confirm TEST is the right, isolated, running project

1. Dashboard URL shows `…/project/sdszcralogcrujtyghig`, org **Test Databases (FREE)**, name **palestine-house-test-database**. This matches `supabase/sql/README.md` §1 and `docs/PROJECT-STATUS.md` §6. Production is `jwogtqizqujwhbvpoziu` in the **86400 (PRO)** org, a separate organisation.
2. Status must read **Healthy**. Your screenshot shows "Checking…" with connections unavailable. Refresh after a minute. If it says the project is **paused**, use the Dashboard's restore option. That is part of the free plan and needs no billing.
3. In SQL Editor, read the project selector immediately before every run.

**Expected:** Healthy, TEST ref, TEST org. **Stop if:** the ref or org differs, or it won't come up.

## 2. Read-only baseline on TEST

Run `DARB-01-PREFLIGHT-READONLY.sql`, then `DARB-02-TEST-BASELINE-READONLY.sql`.

**Expected DARB-01:** the same as production: rows 1–5 `OK`, row 6 `UNAVAILABLE` (or `REVIEW` with version ids, which is also fine), rows 7–8 `CLEAR`, row 9 `NO OBJECTS FOUND`.

**Expected DARB-02:**

| Row | Expected |
|---|---|
| 2 programming_sessions | `OK — RLS on: true, policies: 0` (0033 applied) |
| 3 anon SECURITY DEFINER | `OK — none` (0034 applied; the records say 0034 is on TEST) |
| 4 App RPCs | `OK` |
| 5 Content RPCs | `OK — 3 of 3` |
| 6 Signup trigger | `OK` |
| 7 Robots | `INFO` — normally 3 robot accounts, 2 approved (pending, approved, HQ admin) |
| 8 Planning schema | `NOT YET APPLIED` |

**If TEST lacks the baseline** (row 2 or 3 `STOP`, or row 4 or 5 missing): do not improvise. The repository procedure is to apply the missing migrations in number order to TEST. But `0028`–`0032` depend on the content load (`scripts/load-content.ts`, TEST-only, `docs/PROJECT-STATUS.md` D-PP-r). On the harness, a fresh replay stops at `0028_platform_seed` without it. Report the rows and stop. **If row 8 says ALREADY PRESENT:** stop, and compare objects before any rerun.

## 3. Forward migration and postchecks on TEST (only after you authorise it)

Check the file you will paste is the reviewed revision (run locally):

```bash
sha256sum supabase/sql/migrations/0035_event_planning.up.sql
# expected a31ac04b5ecb9a14378fbd6263fccfa47552e234b4f08f6ac78b3cdf4293a5e6
```

| Order | Paste in TEST SQL Editor | Expected output | Stop if |
|---|---|---|---|
| 1 | `supabase/sql/migrations/0035_event_planning.up.sql` (whole file) | "Success. No rows returned". Record time and checksum. | Any error. It is one transaction, so an error leaves nothing behind. Keep the message; don't re-run blindly. |
| 2 | `DARB-01-PREFLIGHT-READONLY.sql` | Row 9 `APPEARS PRESENT — 5 of 5 expected tables; 17 planning routines`. Rows 7–8 now `REVIEW`, listing the new planning objects (expected). | Any other count. |
| 3 | `supabase/sql/verification/0035_verify_PROD_safe_readonly.sql` | 9 rows, every `ok` = `true` | Any `false`. #9 false means TEST lacked 0033. |
| 4 | Isolated security script (§4) | 48 rows `pass = true`, then `leftover_seed_rows = 0` | Any `false`, any error. |

Rollback (TEST only, if needed): `0035_event_planning.down.sql`. It drops only planning objects and deletes saved test plans. Harness result: 0 planning objects afterwards, base tables intact, re-apply clean.

## 4. Isolated security script — prerequisites

- Three **disposable** TEST accounts, never real partners: two approved, one pending. The existing robots fit: approved robot = **A**, HQ-admin robot = **B** (approved; being an admin grants nothing in planning tables, which is itself worth proving), pending robot = **pending**. To use a dedicated second approved account instead, sign it up with a `@robot-test.invalid` address and approve it through `/admin/approvals` as the admin robot (the existing approval path, no SQL).
- Get the three ids in TEST SQL Editor (read-only):
  ```sql
  select u.id, u.email, p.is_approved
  from auth.users u join public.profiles p on p.id = u.id
  where u.email like '%@robot-test.invalid' order by u.email;
  ```
- Copy `0035_verify_TEST_db_only.sql` to a **local, uncommitted** file. Replace only `APPROVED_A_UUID`, `APPROVED_B_UUID`, `PENDING_UUID`. Don't paste the ids into chat or commit them (the repo is public).
- What it does: role-simulates anon, pending, A, B and revoked-A. It temporarily sets A's approval to false and restores it. It deletes A's consent row for version `2026-12` and all `__ep_seed__` fixtures. The whole run is one statement, so an error rolls back everything.
- After it: re-run the id query and confirm A is still `true`.

**Never run it on production.**

## 5. Connect the real app on port 3000 (TEST only, Gemini off)

1. Keep the mock preview on port 3001 as is. Use a separate terminal for the real app.
2. In `.env.local` (gitignored; you enter the values; never share them):
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://sdszcralogcrujtyghig.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<from the TEST project's Connect dialog / API Keys>
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   # PLANNING_AI_ENABLED  ← leave unset
   # GEMINI_API_KEY       ← leave unset
   ```
3. Tripwire before starting (prints only the ref, never the key). `.env.local` has pointed at production before (PROJECT-STATUS 2026-08-16):
   ```bash
   grep -o 'https://[a-z0-9]*\.supabase\.co' .env.local
   # expected: https://sdszcralogcrujtyghig.supabase.co   — stop if you see jwogtqizqujwhbvpoziu
   grep -c '^PLANNING_AI_ENABLED=true' .env.local   # expected: 0
   ```
4. `pnpm install --frozen-lockfile` (if needed), then `pnpm dev`. It serves on **http://localhost:3000**.
5. Password sign-in at `/login` needs no redirect change. Reset or confirm emails would need `http://localhost:3000/**` in TEST Auth redirect URLs (`docs/SUPABASE-VERCEL-SETUP.md`). Robots use `.invalid` addresses and can't receive mail anyway.

**Expected:** pending robot → approval notice on `/dashboard` and `/my-events`. Approved robot → **Event Planner** section and guided steps (no "AI" wording, because AI is off).

## 6. Persistence, isolation and conflicts — walkthrough

Use unique synthetic markers. Record the result of each row as **Observed (TEST)**. The other two columns are what is already known, so you can keep the kinds of evidence apart.

| # | You do (port 3000, TEST) | Expected | Local fixture result | Code inspection |
|---|---|---|---|---|
| 1 | As A: create **DARB-T1 Workshop** (24 guests) and **DARB-T2 Screening** (51 guests). In each: one guided answer, one task, one plan section, one confirmed decision, a manual venue. Note both URLs. | Two events, distinct ids | Harness: create, idempotent create, update, tasks pass | Create uses a client idempotency key |
| 2 | Reload each event; switch T1 ↔ T2 several times | Each keeps its own facts, stage, tasks, progress, history | Preview reload re-reads stored rows (in-memory DB) | Bundle loaded per event id; provider keyed by event |
| 3 | Sign out, sign in as A | Same ids and values | Not possible in fixture (simulated session) | Reads resolve `auth.uid()` from the session |
| 4 | Fresh private window (or second device on the same TEST config): sign in as A | Same ids and values, no reliance on the first browser's storage | Not possible in fixture | No planning data in browser storage |
| 5 | TEST Table Editor: filter `planning_events` by the two ids, then `planning_messages` / `planning_tasks` by `event_id` | Rows match what the UI showed | — | Proves storage; rows 1–4 prove RLS reads |
| 6 | As B: open A's T1 URL | Same 404 as an unknown id | Matrix: B gets 0 rows and 42501 on 8 write paths | Ownership in RLS and RPCs |
| 7 | As pending: `/my-events` and A's URL | Approval notice; never a 404 | Matrix: pending sees 0 rows; RPCs refused | Page checks approval before reading |
| 8 | As A, open T1 in two tabs. Tab 1: change venue → **Saved**. Tab 2 (not reloaded): change venue | Tab 2 toast "That detail was changed elsewhere, so we've kept the latest version"; Tab 1's value stays | Matrix: stale version refused (40001) | `save()` re-reads and won't overwrite a field changed elsewhere |
| 9 | Same two tabs. Tab 2: change a **different** field (e.g. languages) | **Saved**, both changes kept | — | Same-field snapshot check passes, so it re-applies |
| 10 | DevTools → Network → Offline, edit a field, then back online | "Unable to save — Retry", never "Saved"; Retry saves | — | "Saved" set only on a confirmed result |
| 11 | Archive T2, restore it | All data retained | Matrix: archive/restore passes | Status RPC preserves the previous status |

**Stop if:** an event shows another event's or user's data, a stale tab silently overwrites, or the UI says Saved without the TEST rows changing.

## 7. If TEST is unavailable — local Supabase (real Auth + Data API)

Not run in the authoring sandbox (no Docker there). Free, local, disposable.

1. Install the Supabase CLI and Docker Desktop. In a **new empty folder outside the repo** (the repo's `supabase/` folder holds the SQL runbook; don't `init` into it): `supabase init`, then `supabase start`. `supabase status` shows the local API URL (`http://127.0.0.1:54321`), the local publishable key, and Studio (`http://127.0.0.1:54323`).
2. In local Studio → SQL Editor, apply the planning-capable baseline:
   - `supabase/sql/bundles/S2_apply_all.sql` (0001–0007)
   - `0008` → `0027` in order
   - then `0035`

   On the harness, 0001–0027 apply cleanly. `0028`–`0033` need the content load and can't be replayed on a fresh database (the harness stopped at `0028`). On this baseline, expect postcheck **#9 = false** (programming_sessions keeps its pre-0033 policies). That is a known deviation of the local stack, not a defect. Dashboard content pages will be empty; `/my-events` works.
3. Accounts: Studio → Authentication → Add user (auto-confirm), with `@robot-test.invalid` addresses. Approve two with `update public.profiles set is_approved = true where id in (…)` **in local Studio only**. `create-test-users.ts` deliberately refuses anything but the TEST ref, so don't use it here.
4. Point a **separate** `.env.local` (or worktree) at `http://127.0.0.1:54321` and the local key. Run §4 (security script) and §6 against it. Results count as "Observed (local stack)", not hosted TEST.

## 8. AI phase — required before Gemini is ever enabled (not now)

**Confirmed on the harness (executed, not just read):** an authenticated session with no route and no provider can claim a turn with its own limits (20/min, 500/day), store a forged assistant reply via finish, apply a memory patch, and record consent under any version string. It's limited to the caller's own data; cross-user calls stay refused (matrix).

**Required boundary (a future migration `0036`, plus a route change):**

1. Revoke `EXECUTE` on `planning_claim_ai_turn`, `planning_finish_ai_turn` and `planning_apply_ai_update` from `authenticated`. Grant them only to the server role. The route calls them with the server-only secret key, passing the user id it verified with `auth.getUser()`. This is the one documented exception to "no service role for ordinary access"; all reads stay on the user's session.
2. Remove `p_per_minute` / `p_per_day`. Quota and the consent version come from a server-owned singleton (e.g. `planning_ai_policy`: `consent_version`, `per_minute`, `per_day`, `project_daily_cap`) that no client can read or write.
3. `planning_set_ai_consent` stores the policy's version, not a caller-chosen string. Claim requires `consent_version = policy.consent_version`.
4. `project_daily_cap` keeps total use under the free project quota (zero spend; no billing account linked). The regional eligibility gate stays as is: guided planning everywhere, free Gemini only in eligible regions.
5. Tests, in a new `0036_verify_TEST_db_only.sql`: authenticated calls to the three RPCs → `42501`. The server role with a mismatched user/event → `42501`. Quota enforced from policy whatever the input. Consent with a stale version → refused. Project cap enforced. Plus all 48 existing checks.

**Owner decision before production (does not block TEST):** ship 0035 to production with those three grants removed now, so no direct calls are possible while AI is off. That would remove five or six `approved A` claim/finish/apply rows from the current matrix and move them to the AI-phase script. TEST can proceed with 0035 as reviewed either way.

## 9. Handover (fill in as you go)

- Last confirmed result: production preflight clean (9/9 reviewed); current checkout's SQL passes the local harness (48/48 twice, 9/9, rollback clean).
- Next exact step: §1, confirm TEST is Healthy, then §2, run DARB-01 and DARB-02 on TEST and share the rows.
- Unresolved: TEST status unconfirmed ("Checking…"); TEST baseline at 0034 per records, not yet re-verified; AI trust boundary (§8) open by design.
