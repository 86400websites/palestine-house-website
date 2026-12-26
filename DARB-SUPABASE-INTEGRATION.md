# Darb | درب — Supabase integration

## Current decision

Run [DARB-01-PREFLIGHT-READONLY.sql](DARB-01-PREFLIGHT-READONLY.sql) first and send back the nine result rows. Wait for review before applying any migration. The checkout’s highest existing foundation migration is 0034 and the proposed planning migration is 0035. The hosted revision and object inventory are unverified. The repo names a separate test environment, `palestine-house-test-database`. Confirm that it still exists and is isolated by comparing project references inside the company Dashboard.

## Application architecture

The browser and server Supabase clients in `src/lib/supabase/client.ts` and `server.ts` use the same publishable key. The server gets cookies through Next.js. `src/lib/supabase/middleware.ts` refreshes the session and propagates cookies to the request and response. The private layout and planning pages use `auth.getUser()`, and `src/lib/auth/profile.ts` resolves the caller’s own approval via `get_my_profile()`. The existing `is_approved()` checks `profiles.is_approved` using `auth.uid()`. Role and ownership checks are repeated in the database.

The application already has the real persistence path. `src/lib/planning/queries.ts` reads through the caller’s session and RLS. `actions.ts` validates inputs and invokes planning RPCs. It needs a verified Supabase schema, a TEST URL and publishable key, and approved TEST users to exercise the real Auth and Data API. The preview already uses the same app logic with simulated session identities and isolated in-memory PostgreSQL. The existing deployment workflow is the paired up/down SQL workflow in [supabase/sql/README.md](supabase/sql/README.md). Manual SQL Editor applications may leave the CLI history empty. Review both the catalog and the team’s deployment record. [Supabase migration tracking](https://supabase.com/docs/guides/deployment/database-migrations#how-migration-tracking-works)

## Migration and dependencies

- [Forward migration](supabase/sql/migrations/0035_event_planning.up.sql)
- [Rollback migration](supabase/sql/migrations/0035_event_planning.down.sql)
- [Read-only verification after 0035](supabase/sql/verification/0035_verify_PROD_safe_readonly.sql)
- [Isolated TEST security verification](supabase/sql/verification/0035_verify_TEST_db_only.sql)

0035 uses PostgreSQL core `gen_random_uuid()` and creates no extension or trigger. It requires the existing `public` and `auth` schemas, `auth.users(id uuid primary key)`, `auth.uid()`, `anon` and `authenticated`, and `public.is_approved()`. Approval depends on `public.profiles(id, is_approved)`. The app also requires caller-scoped `get_my_profile()`. The postcheck additionally expects the foundation table `programming_sessions` with RLS on and zero policies. Apply the forward SQL as the Dashboard’s privileged database role only after review. The application operates as the user’s authenticated role.

| Table | Purpose and important columns | Keys and ownership | RLS, indexes and deletion | Required before Gemini |
|---|---|---|---|---|
| `planning_events` | Title, status, date, venue, budget and other facts, `current_stage`, `plan`, `field_sources`, `decisions`, `open_questions`, `proposals`, `summary`, `next_step`, `version`, `last_activity_at` | UUID PK `id`. `owner_id` FK to `auth.users.id`. | Approved owner SELECT. Unique `(owner_id, create_client_id)` and owner/activity index. Identity deletion cascades. Event deletion cascades to messages/tasks and clears ledger references. | Yes, also required for guided |
| `planning_messages` | `role` user/assistant/guide, `content`, `status`, `seq`, `created_at`, `client_id` | UUID PK `id`. `event_id` FK to event. Parent owns the messages. | Approved parent owner SELECT. Unique `(event_id, client_id)`, index on event and descending sequence. Parent deletion cascades, ledger message FKs become null. | Yes, also required for guided |
| `planning_tasks` | Title, stage, status, source, due date, position and completion | UUID PK `id`. `event_id` FK to event. Parent owns the tasks. | Approved parent owner SELECT. Unique `(event_id, client_id)`, index on event, position and creation time. Parent deletion cascades. | Yes, also required for guided |
| `planning_user_settings` | Consent version and consent timestamp | `user_id` is UUID PK and FK to `auth.users.id`. | Approved user SELECT on their own row. PK index. Identity deletion cascades. | Yes for AI consent. The migration creates it alongside guided tables. |
| `planning_ai_turns` | Content-free attempt ledger for quotas, duplicate detection, interrupted replies and once-only memory apply. Tracks status, timestamps, IDs and short errors. | UUID PK `id`. `user_id` FK to `auth.users.id`. Nullable event and user/assistant message FKs. | RLS with zero policies and no direct client grants. Indexes on user/time, user message/time and event/status. Identity deletion cascades. Deleting events or messages clears references. Later claims prune detached rows older than three days. Linked rows are retained for deduplication. | Yes for AI requests. Guided planning does not claim AI turns. |

## Security and data safety

The forward file is transactional and additive on a clean baseline. It enables RLS and adds four SELECT policies to the five new tables. It does not target existing tables, users, profiles, policies, auth triggers or approval workflows. The six new helper routines are internal. Functions use `CREATE OR REPLACE`, so an existing same-signature routine would be a collision and must be reviewed before applying. The preflight reports prefixed objects, including indexes and sequences that could collide.

All eleven public RPCs revoke execution from `PUBLIC` and `anon`, grant it to `authenticated`, and pin `search_path = ''` for privileged routines:

| RPC | Scope and verification |
|---|---|
| `planning_create_event` | Approved caller owns the draft. Required client UUID, bounded fields and unique create key. |
| `planning_update_event` | Approved parent owner under a row lock. Expected-version check, whitelisted patch and database constraints. |
| `planning_save_guided_answer` | Approved parent owner under the same lock. Optional expected version, constrained patch, bounded messages and unique client IDs. The app also validates the question and answer type. |
| `planning_set_status` | Approved owner, allowed statuses and archive/restore handling. |
| `planning_delete_event` | Approved owner plus explicit delete confirmation. Permanently cascades to event messages and tasks. |
| `planning_upsert_task` | Approved event owner, event-scoped lookup, allowed stage/status and bounded data. |
| `planning_delete_task` | Resolves the task’s parent and re-checks approved event ownership. |
| `planning_set_ai_consent` | Approved caller’s settings row, constrained version and revoke/grant state. |
| `planning_claim_ai_turn` | Approved owner, active event, consent timestamp, user-scoped advisory lock and event lock. Checks quota and prior turns before recording work. |
| `planning_finish_ai_turn` | Approved owner of the turn and parent event; validated terminal status. An interrupted response may be replaced for the same user message without creating a second assistant message. |
| `planning_apply_ai_update` | Approved owner of a recently completed turn, one apply per turn, event version check. Keeps manual facts and confirmed decisions and bounds suggested tasks. |

**AI activation blocker.** The ledger has no direct client grants, but authenticated users can call the three AI-turn RPCs on their own data, including supplying bounded quota arguments or invoking finish/apply without the provider. That can consume their own quota, create their own apparent assistant records, or bypass the route’s exact consent-version gate. It does not grant cross-user access or a Gemini key. Before enabling AI, move privileged turn control behind a server-trusted boundary, set quota and consent policy there, and verify that direct authenticated calls are refused. There is also no shared project-wide Gemini budget in 0035. Per-user accounting is serialized across server instances. Pending turns age out after three minutes on a later claim, and failed or cancelled turns are eligible for recovery. No new AI migration was applied or prepared in this guided-persistence phase.

**Data loss.** Archive is reversible and still counts toward the creation cap. Event deletion removes its plan, messages and tasks. Deleting an Auth user cascades through their planning data. The down migration drops all five planning tables and their dependent objects, including every saved plan. Use an application rollback or keep AI disabled for feature containment. Treat a schema rollback with live data as a separate recovery operation that requires a verified backup, export, and recovery rehearsal. The TEST verification changes synthetic approval/consent and deletes its fixtures. Use only fresh disposable TEST accounts, never real partner accounts.

## Environment settings

Use TEST values only after the preflight and TEST schema checks have been reviewed. The workflow uses the same API URL and publishable key on server and browser. Supabase provides the publishable key in the project Connect dialog or API Keys settings. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

| Name | Purpose | Required or optional | Exposure | Source | Needed now |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project endpoint for Auth and Data API | Required for real connection | Browser-safe | TEST project Connect dialog | After TEST approval |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable project access for authenticated sessions and RLS | Required for real connection | Browser-safe | TEST project Connect dialog or API Keys | After TEST approval |
| `NEXT_PUBLIC_SITE_URL` | Site origin for canonical links and redirect fallback | Optional for planning persistence | Browser-safe | The chosen development origin | Only if needed for local redirect/link verification |
| `SUPABASE_SECRET_KEY` | Privileged key documented in the environment template | Unused by normal event persistence | Server-only | TEST project API Keys, if a separately approved admin procedure needs it | No |
| `PLANNING_AI_ENABLED` | Server AI feature flag | Optional | Server-only | Application settings | Leave unset or disabled |
| `GEMINI_API_KEY` | Future provider credential | Optional in this phase | Server-only | Future separately approved configuration | No |

Port **3001** remains the isolated mock preview. Port **3000** is the actual Next.js app. Its current launcher uses a loopback placeholder. When TEST is approved, start the real app separately from the preview with the designated TEST project configuration. Keep these processes distinct. Routes to test include `/login`, `/dashboard`, `/my-events`, `/my-events/new`, `/my-events/[eventId]` and `/my-events/[eventId]/plan`.

## Dashboard runbook

| Step | What to do and file | Expected result | Stop and report if |
|---|---|---|---|
| 1. Identify the project | In the company Dashboard, compare the project name and reference against the hosting configuration and the local `docs/SUPABASE-VERCEL-SETUP.md` record. | You can identify production with certainty. | The org, reference, or deployment mapping is ambiguous. |
| 2. Verify TEST | Find the documented test project. Compare references and confirm no production workloads or copies of real partner data are in scope. | A separate environment is available for disposable fixtures. | You cannot prove isolation. Keep working locally in the meantime. |
| 3. Open SQL Editor | Open a new query in the identified project. Read the project selector immediately before running it. | Editor is on the intended project. | The editor tab references a different project. |
| 4. Run preflight | Paste only `DARB-01-PREFLIGHT-READONLY.sql`. It is suitable for catalog review on either known project. | Nine rows with check names, statuses and details. | Any SQL error. Send back only the preflight output. |
| 5. Review preflight | Share the nine rows. Compare CLI history, actual footprint and human deployment notes. | Required dependencies pass. A missing ledger is documented rather than inferred to mean missing schema. | Any STOP, existing planning objects, conflicting history, or unexpected dependencies. Wait for review before any migration even when rows look clean. |
| 6. Verify recovery | After review, check existing backup availability, restore point, authorization and restore procedure for the target. For later production, rehearse restoring into an isolated destination or use the organization’s approved recovery process. | A known recovery point and authorized operator; understands DB restore scope. | Recovery is unclear, depends on an unapproved purchase, or would overwrite production for a rehearsal. |
| 7. Apply to TEST | Only after authorization, paste the complete reviewed `0035_event_planning.up.sql` into the isolated TEST SQL Editor. Record the file revision, target and time. | Transaction commits and the five tables exist. | Any exception, collision or partial footprint. Preserve the error and avoid blind reruns. |
| 8. Verify schema | Run `0035_verify_PROD_safe_readonly.sql` after applying in TEST. | All nine `ok` values true. | Any false value, wrong RPC signature, or unexpected grants. |
| 9. Prove security | Prepare two approved and one pending disposable TEST account following existing company procedures. Replace only the three UUID placeholders in a local copy of `0035_verify_TEST_db_only.sql`. | 48 passes and zero leftover seed rows. | Project isolation is uncertain, fixture accounts are shared or real, or any test fails. The test changes approval/consent and cleans up its own fixtures. |
| 10. Connect Next.js | In a separately authorized setup, configure only the two TEST Supabase variables for port 3000. Keep AI disabled and use the existing Auth redirect conventions if needed. | TEST login works, pending sees the notice, approved sees planning. Port 3001 continues to use mocks. | Production hostname/reference, wrong redirect origin, wrong key type, or unexpected sign-in behavior. |
| 11. Prove persistence | Follow `DARB-MEMORY-TEST-PLAN.md`. Use unique test labels, a second browser/device, and the same approved TEST account. | Two events retain independent content after reload and re-authentication, with all writes confirmed by the TEST data path. | Missing history, apparent saves with absent data, or cross-event/cross-user results. |
| 12. Prepare future production review | Assemble both preflights, exact reviewed SQL revision, TEST results, recovery owner and procedure, and the production read-only postcheck. Plan rollout ordering between schema and app, and leave Gemini disabled. | Owner accepts the checklist separately before any production action. | Differences from TEST, unresolved failures, missing recovery, or uncertainty over the target. |

If TEST is unavailable, the existing in-memory PostgreSQL fixture can exercise SQL/RLS and the browser can exercise the app with synthetic sessions. An already-installed local Supabase CLI and container runtime can provide the real Auth and PostgREST locally on a fresh disposable stack. Confirm isolation and permission before starting such a stack. A paid service is unnecessary for these checks. [Supabase local development](https://supabase.com/docs/guides/local-development) · [Supabase backup and recovery](https://supabase.com/docs/guides/platform/backups)
