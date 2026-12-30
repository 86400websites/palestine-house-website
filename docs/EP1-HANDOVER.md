# EP1 — Handover (for continuing in a new session)

## Completed work
- The full feature is implemented: the dashboard section, My Events, new-event composer, event workspace (chat, guided steps, plan, tasks, glance, journey), the printable plan with copy, `.txt` and PDF via print, and `/api/agent` with Gemini streaming.
- Migration `0035_event_planning` (+ down, + TEST and PROD verification) is written and proven on a local PostgreSQL 16 with a Supabase auth stub: 48/48 security checks, 9/9 read-only checks, rollback, concurrency, retry, and the TS ↔ SQL contract.
- 60 unit tests (node:test via tsx); 2 Playwright specs (read-only access grid + one serial write journey) written in the repo's conventions.
- Docs: `docs/EP1-IMPLEMENTATION-REPORT.md`, `EP1-SUPABASE-SETUP.md`, `EP1-GEMINI-SETUP.md`, `EP1-PRIVACY-NOTICE-PROPOSAL.md`; EP1 notes in `CLAUDE.md`, `AGENTS.md`, `docs/PROJECT-STATUS.md`, `supabase/sql/README.md`.

## Current status
- **Not run:** `pnpm install` / `typecheck` / `lint` / `build`, the Playwright suite, and any real Gemini call (no registry access or network in the authoring sandbox).
- **Not applied:** migration `0035` (TEST and PROD untouched). **Not deployed, not pushed.**
- AI is **off by default** (`PLANNING_AI_ENABLED` unset), so the feature runs as guided planning until enabled.

## Remaining tasks
See the implementation report §11 (owner steps) and §12 (next development phase). The first thing to do in a new session: run `pnpm install --frozen-lockfile && pnpm run typecheck && pnpm run lint && pnpm run test:unit && pnpm run build`, and fix anything reported.

## Important architectural decisions
1. **Writes only through RPCs; reads through owner + `is_approved()` RLS.** Child tables prove ownership through the parent event. Not-found equals not-owned (`42501`).
2. **Memory lives on `planning_events`** (consolidated rather than a 4th table), so one `version` guards facts, plan and memory together.
3. **Provenance per fact** (`field_sources`: `manual` / `guided` / `conversation`). The AI never overwrites `manual`; conflicts become proposals. This is enforced in TS (`memory.ts`) **and** SQL (`planning_apply_ai_update`).
4. **One model call per message.** The reply streams; a JSON update follows `<<<PH_PLAN_UPDATE>>>` and is held back from the screen by `StreamSplitter`, validated by `updates.ts` and applied once per turn.
5. **The rate limit, duplicate guard and retry ledger live in Postgres** (`planning_ai_turns`, content-free). No Upstash dependency, and it works across Vercel instances.
6. **Free-tier compliance:** off by default; no location checks (available to every approved partner); consent dialog with the unpaid-service caveat; redaction before sending; no paid fallback, no automatic model change.
7. **Provider boundary:** `src/lib/planning/ai/provider.ts`. Swapping provider means a new adapter next to `gemini.ts`.
8. **No `server-only` import in `ai/system-instruction.ts`**, so unit tests can import it. Only the route imports it; the client-facing greeting lives in `copy.ts`. Keep it that way, and never import `system-instruction.ts` from a client component.
9. **Header and footer untouched** (locked by `CLAUDE.md`). Entry is via the dashboard section.

## Exact continuation instructions
1. Unzip `Palestine-House-AI-Updated.zip` (or merge `Palestine-House-AI-Changes-Only.zip` into your clone using `CHANGES-MANIFEST.md`).
2. `git checkout -b claude/ep1-event-planning` from the latest `main`; copy the files in; `git status` (confirm no `.env*` is staged).
3. `pnpm install --frozen-lockfile` → `pnpm run typecheck` → `pnpm run lint` → `pnpm run test:unit` → `pnpm run build`. Darb browser journeys against a throwaway local database: `tests/local-stack/README.md`.
4. Commit, push the task branch, open the PR; wait for CI and the Vercel Preview.
5. Apply `supabase/sql/migrations/0035_event_planning.up.sql` to **TEST**, then run `verification/0035_verify_PROD_safe_readonly.sql` and `0035_verify_TEST_db_only.sql` (with three TEST user ids).
6. Test the Preview; `PLAYWRIGHT_BASE_URL=<preview> pnpm run test:e2e`.
7. Optional: enable AI on Preview (`docs/EP1-GEMINI-SETUP.md`).
8. Independent review → apply `0035` to PROD → read-only verify → merge (owner).

If a new Claude session continues this work, give it this file, `docs/EP1-IMPLEMENTATION-REPORT.md` and `CLAUDE.md`, and ask it to start at step 3.
