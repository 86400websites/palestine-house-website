# EP1 — Supabase setup for the Event Planning Assistant

> **Nothing in this document has been run against any of your databases.** The SQL was written and tested in an isolated local PostgreSQL 16 with a stand-in for Supabase's `auth` schema and roles. You apply it by hand, **TEST first, then PRODUCTION**, exactly like every other migration in `supabase/sql/` (see `supabase/sql/README.md` §3).

## 1. Files and order

| Order | File | Where | What it does |
|---|---|---|---|
| 1 | `supabase/sql/migrations/0035_event_planning.up.sql` | TEST, then PROD | Creates the five `planning_` tables, RLS, policies, grants and the RPCs. One transaction. |
| 2 | `supabase/sql/verification/0035_verify_PROD_safe_readonly.sql` | TEST and PROD | Read-only catalog checks. Every `ok` must be `true`. |
| 3 | `supabase/sql/verification/0035_verify_TEST_db_only.sql` | **TEST only** | Role-simulated security proof: 48 checks, self-cleaning. Every `pass` must be `true`. |
| rollback | `supabase/sql/migrations/0035_event_planning.down.sql` | where needed | Drops only the `planning_` objects. ⚠️ Deletes all saved events. |

Prerequisites (already on production, `0001`–`0034`): `public.profiles`, `public.is_approved()`, `auth.users`. The migration touches **no existing table, policy or function**, and does **not** reuse `programming_sessions`.

## 2. What each table is for

| Table | Purpose | Client access |
|---|---|---|
| `planning_events` | One row per event: structured details (title, category, description, purpose, audience, attendance, budget + currency, date, times, time zone, venue, location, languages, accessibility), the editable plan sections (`plan` jsonb), the compact memory (`decisions`, `open_questions`, `proposals`, `summary`, `next_step`), `field_sources` (provenance of each fact: `manual` / `guided` / `conversation`), `current_stage`, `status`, and a `version` for safe concurrent edits. | SELECT own rows while approved |
| `planning_messages` | The conversation, per event. `(event_id, client_id)` is unique, so a retried send never duplicates. Roles: `user`, `assistant`, `guide` (guided planning). | SELECT through the parent event |
| `planning_tasks` | The checklist, per event. Assistant suggestions arrive as `status = 'suggested'` and do not count toward progress until accepted. | SELECT through the parent event |
| `planning_user_settings` | Per-user AI-processing consent (version + timestamp). | SELECT own row while approved |
| `planning_ai_turns` | One content-free row per AI attempt (ids, status, timestamps). It is the shared rate limiter, the duplicate guard and the retry ledger; rows older than 3 days are pruned automatically. | **None** (no policy) |

Consolidation note: the brief suggested a separate `planning_event_memory` table. Memory lives on `planning_events` instead, because one row with one `version` makes "the AI and the partner edited at the same time" a single, atomic conflict check rather than a cross-table one.

## 3. RLS and security model

- **RLS is on for all five tables, default-deny.**
- **Reads:** one `SELECT` policy per table (none on `planning_ai_turns`): `owner_id = auth.uid() AND is_approved()`. The child tables (`messages`, `tasks`) prove ownership through `EXISTS (… planning_events … owner_id = auth.uid())`; they hold no owner column a client could forge. `is_approved()` is evaluated on every read, so a revoked partner loses access on the next request.
- **Writes:** there are no INSERT, UPDATE or DELETE policies, and `authenticated` holds `SELECT` only. Every write is a `SECURITY DEFINER` RPC with `search_path = ''`, fully-qualified names, `auth.uid()` authorisation (no owner argument exists anywhere), `is_approved()` checked inside, and `EXECUTE` revoked from `public` and `anon`, granted to `authenticated`.
- **Not-owned, not-found and not-approved all return the same `42501`**, so ids cannot be probed.
- **The assistant cannot overwrite a fact the partner typed.** `planning_apply_ai_update` drops every key whose provenance is `manual`, refuses to remove a confirmed decision, adds tasks as `suggested`, and applies each completed turn at most once, within 10 minutes.
- **Limits enforced in SQL:** 100 events per user, 200 tasks per event, field lengths, array sizes, a one-in-flight AI turn per event, and per-user AI turns per minute and per day (capped at 20 and 500 whatever the server asks for).
- **Delete** needs the literal confirmation `'delete'`, then cascades to messages and tasks. AI turn rows keep no content and have their `event_id` set to NULL.

RPCs: `planning_create_event`, `planning_update_event`, `planning_save_guided_answer`, `planning_set_status`, `planning_delete_event`, `planning_upsert_task`, `planning_delete_task`, `planning_set_ai_consent`, `planning_claim_ai_turn`, `planning_finish_ai_turn`, `planning_apply_ai_update`. Internal helpers (`_planning_*`, six of them) are executable by no client role.

## 4. Applying it (TEST, then PROD)

1. **TEST** project → SQL Editor → paste `0035_event_planning.up.sql` → Run. Expect "Success. No rows returned".
2. Run `0035_verify_PROD_safe_readonly.sql`. All nine `ok` columns should be `true`.
3. Pick three TEST users (two approved, one pending):
   ```sql
   select p.id, p.is_approved, (select email from auth.users u where u.id = p.id)
   from public.profiles p order by p.is_approved desc;
   ```
   Replace `APPROVED_A_UUID`, `APPROVED_B_UUID` and `PENDING_UUID` in `0035_verify_TEST_db_only.sql`, then run it. All 48 rows should read `pass = true`, and the last query should return `leftover_seed_rows = 0`.
4. Deploy the app branch to a **Preview** that points at TEST. Check `/dashboard` → Start Planning → create, rename, archive, restore and delete an event. You can also run the Playwright specs `tests/e2e/event-planning*.spec.ts`.
5. Only then apply the same `.up.sql` to **PRODUCTION** and run the read-only verification there. **Never run the `TEST_db_only` file on production.**
6. Record what was applied, where and when in `docs/PROJECT-STATUS.md`.

## 5. Useful verification queries (read-only)

```sql
-- Objects present
select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace and relname like 'planning\_%' and relkind = 'r';

-- Policies (expect 4, all SELECT)
select tablename, policyname, cmd, qual from pg_policies
where schemaname = 'public' and tablename like 'planning\_%';

-- No RPC is anon-executable
select proname, has_function_privilege('anon', oid, 'EXECUTE') as anon
from pg_proc where pronamespace = 'public'::regnamespace and proname like '%planning\_%';

-- Usage overview (counts only, no content)
select status, count(*) from public.planning_events group by status;
select status, count(*) from public.planning_ai_turns
where created_at > now() - interval '1 day' group by status;
```

## 6. Rollback

- **Prefer turning things off over dropping data.** To stop live AI only, unset `PLANNING_AI_ENABLED` in Vercel and redeploy; guided planning keeps working. To hide the whole feature, revert the app commit; the tables can stay.
- To remove the schema, export the `planning_` tables first if their data matters, then run `0035_event_planning.down.sql` (TEST first). It drops the 11 RPCs, the 6 helpers and the 5 tables, and nothing else.

## 7. What was actually tested (local PostgreSQL 16.15)

- The base migrations `0001`, `0003`, `0004` and `0005`, then `0035`, applied cleanly with `ON_ERROR_STOP`.
- `0035_verify_TEST_db_only.sql`: **48/48 pass**, re-runnable, self-cleaning (it was run four times, including after a down → up cycle).
- `0035_verify_PROD_safe_readonly.sql`: **9/9 ok**.
- Rollback: after `down`, 0 planning tables and 0 planning functions remained, and `profiles` was intact. Re-apply was clean.
- Concurrency: four simultaneous claims on one event gave **1 `ok` and 3 `busy`**.
- Retry: a cancelled partial reply was replaced, not duplicated, by its regeneration.
- TypeScript ↔ SQL contract: a realistic model reply went through the real splitter, validator and merge code, and the resulting patch was applied by the real `planning_apply_ai_update`. The manual venue was kept, the conflicting value became a proposal, facts were saved as `conversation`, and the suggested task was added.

The local harness emulated `auth.uid()` and the API roles. It is **not** a Supabase project, so step 3 above, on your TEST project, is still the authoritative proof.
