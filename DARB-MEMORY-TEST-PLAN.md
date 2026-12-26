# Darb | درب — Persistent event memory test plan

## Where the data lives

Creating an event resolves the user from their session and calls `planning_create_event` with a client-generated idempotency key. Guided creation can follow it with a guided-answer write. The workspace reads its event row, its messages and its tasks under that session’s RLS. A route change loads a fresh bundle keyed by event ID. The workspace keeps transient input state, and the saved event data comes from the database.

| Information | Location |
|---|---|
| Event details and current stage | Typed columns on `planning_events`, including `current_stage` |
| Structured event memory | Same `planning_events` row. `plan`, `field_sources`, `summary` and `next_step`. One `version` protects the event and its memory. |
| Confirmed decisions | `planning_events.decisions` entries with `status = 'confirmed'` |
| Pending AI suggestions | Conflicting facts in `planning_events.proposals`, suggested decisions in `decisions`, suggested tasks in `planning_tasks` |
| Open questions | `planning_events.open_questions` |
| Conversation history | `planning_messages`, ordered by `seq` within each event. The UI currently loads the most recent 80 messages and tracks whether earlier messages exist. All persisted rows remain in PostgreSQL. |
| Upcoming tasks | `planning_tasks` for that event with `status = 'todo'` |
| Progress | Computed by `computeProgress` from saved facts, plan sections and accepted tasks. A provisional title and unaccepted task suggestions do not count. |
| Last active event | Latest `last_activity_at` among the caller’s non-archived events. No separate browser setting or last-event table. |
| AI consent | `planning_user_settings.ai_consent_version` and `ai_consent_at` per user |
| Rate limiting and duplicate response state | `planning_ai_turns` per user/event, using timestamps and message references with no conversation content |

For a future real AI request, the server validates the session, ownership, approval, consent version and eligibility. It retrieves only that event, reads a 40-message candidate window, selects at most 12 messages within a 6,000-character history budget, and adds the compact structured context. Supported sensitive patterns are redacted. A reply and proposed patch are handled separately. The merge preserves manual facts and confirmed decisions, and a conflicting extracted fact becomes a proposal to accept or decline. The SQL apply function rechecks approval, ownership, version and manual/confirmed protections. See the AI trust-boundary blocker in [DARB-SUPABASE-INTEGRATION.md](DARB-SUPABASE-INTEGRATION.md).

## Verification status

| Requirement | Confirmed locally | Remaining proof |
|---|---|---|
| 1. Multiple events | Create, rename, archive and restore paths use approved caller RPCs. Local browser and SQL fixtures exercise multiple events. | Create two events through real TEST Auth. |
| 2–3. Separate history and structured memory | Queries filter by event ID and ownership. Fields and messages use separate event rows and parent FKs. Local SQL and browser checks cover foreign-account and event isolation. | Confirm distinct data for the same real account across devices. |
| 4. Refresh restores information | Browser reload against the isolated preview re-reads stored rows. | Confirm the real app reloads the same TEST rows. |
| 5–6. Sign-out/sign-in and another device | Reads resolve stable Supabase Auth user IDs from the current session. The fixture simulates a session, and the local DB is in-memory. | Real TEST authentication in a fresh browser or second device, followed by re-authentication. |
| 7. Switching events | Routes load different bundles and key their workspace provider by event ID. Local browser checks use distinct English and Arabic events. | Repeat with unique real TEST markers. |
| 8–9. Manual fixes and conflict confirmation | Memory unit tests and local SQL check that manual facts/confirmed decisions survive AI patch attempts. The interface accepts or declines proposals via normal edits. | Verify actual extraction and proposals with live Gemini only in a later authorized phase. |
| 10. Progress from saved data | Unit tests cover progress, provisional titles and unaccepted tasks. Browser/DB fixtures persist edits and tasks. | Reload and compare percentages across TEST sessions. |
| 11. Failed saves | Version or RPC failures return error states. A failed guided refresh gives a refresh-only retry; guided creation now reports a failed second write. | Simulate a lost connection or concurrent change using only TEST, and verify the recovery UI. |
| 12. Interrupted replies | Local SQL and browser mocks cover client IDs, replacement, deduplication and the Stop/Retry path. | Provider disconnects and retries against a hosted test stack in the later AI phase. |
| 13. Guided without Gemini | Local browser journey exercises guided questions, saved plan changes and event management. | Real TEST, with AI disabled throughout. |
| 14. Database-backed data | Real server actions and SQL persist to PostgreSQL. Transient form input remains local. | Confirm rows through the TEST Dashboard after the app uses the real Data API. |
| 15. Bounded retrieval | Memory unit tests cover message count, budget and redaction. The real agent route builds compact event-specific context. | Live provider verification of context and exact responses in a later phase. |

## Real TEST walkthrough after preflight and migration review

1. In the actual app on port 3000, sign in as disposable approved user A in the verified TEST project. Keep the preview on port 3001 separate. The planner button should say **Event Planner** and the event workspace should offer guided questions.
2. Create two events with distinct synthetic labels and facts, such as a workshop for 24 guests and a screening for 51. Save a guided answer, a task, a plan section and a confirmed decision in each. Edit a venue manually.
3. Reload both events. Switch back and forth. Verify that facts, stage, tasks, progress and history stay associated with the proper event. Record the two event IDs from TEST URLs only.
4. Sign out and sign back in as A. In a private window or second device with a configured TEST app, sign in as A again. Confirm the same event IDs and values without relying on the original browser storage.
5. Use the TEST Dashboard Table Editor with approved access and filter to your two test event IDs. Compare the synthetic values in `planning_events` and the linked rows in `planning_messages` and `planning_tasks`. Dashboard viewing proves storage; the signed-in client checks prove RLS.
6. Sign in as approved B and try A’s event URL. It should show the same not-found outcome as an unknown event ID. A pending fixture should see the approval notice and have no planning rows via the Data API. Use the isolated security script for negative write checks.
7. Open the same event twice as A. Save a detail in one tab and try a conflicting edit in the other. Verify the latter prompts you to review current data. Simulate a temporary connection failure in TEST and check that a failed request does not show as saved.
8. Archive one disposable event and restore it. Confirm it retains its prior data. Leave the records for review or archive them under your normal TEST practices.

Stop if a project reference is uncertain, an event leaks across users, an older tab silently overwrites a manual change, or the application reports a save without the expected TEST rows. Capture only synthetic data and redacted errors for review.

## Local validation boundary

The existing PGlite runner creates a fresh in-memory PostgreSQL database with synthetic roles and identities for every verification. Use `node verify-database.mjs --skip-rollback` in the preview directory. The SQL matrix changes and cleans up its own fixtures. The current run skips the destructive down migration. The existing fixture cannot verify hosted Auth tokens, email redirects, the PostgREST gateway, or an actual provider response. No hosted test should run on a company production database.
