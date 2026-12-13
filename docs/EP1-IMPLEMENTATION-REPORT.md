# EP1 — Event Planning Assistant + My Events: implementation report

**Date:** 2026-12-12 · **Status:** built and tested in the authoring sandbox; **not deployed**, **no database changed**, **nothing pushed**. · **Owner authorisation:** explicit extension of the reference platform (this is the only place that gains saved per-user state).

---

## 1. Original architecture (as found)

- **Next.js 15.5 App Router**, React 19.3, TypeScript strict, Tailwind v4 (CSS-first) with scoped hand-written CSS for the platform (`.pw-root`), pnpm 10, Vercel. Supabase via `@supabase/ssr` (server and browser clients, middleware session refresh). zod 4, lucide-react, Framer Motion. Verified against `package.json`, `tsconfig.json` and `next.config.ts`.
- **Two shells, one gate.** A public marketing site, and the private **Community Platform** in `src/app/(platform)` (`/dashboard`, `/setup`, `/operate`, `/program`, `/support`, the guide readers, `/account`). The group layout requires a session; **every page re-checks approval** (`get_my_profile()` → `profiles.is_approved`), and pending or declined accounts see `PwPendingState`. `/admin/*` additionally checks `admins`.
- **Data access** goes through hardened `SECURITY DEFINER` RPCs that check `is_approved()` in the database (`get_platform_topics`, `get_element`, `get_resources` …). RLS is default-deny everywhere. Migrations are hand-applied `up`/`down` pairs with `TEST_db_only` and `PROD_safe_readonly` verification scripts. Production is on `0034`, and `0027`–`0034` are immutable.
- **Design system:** `src/styles/workspace-v2.css` tokens on `.pw-root` (olive `#315b49`/`#254b3c`, cream `#faf6ee`, copper `#b0713d`, charcoal), Spectral for display and Inter for body (next/font), radii of 10/15/18px and pills, breakpoints of 1080/760/620px, copper focus rings, and `prefers-reduced-motion` handling.
- **Product rule before EP1:** "a reference, not a course", with no saved per-user state beyond the account. Upstash rate limiting was documented but **not implemented** (deferred to S14).

## 2. New architecture

```
Browser (Client Components)                     Server (Vercel, Node runtime)                         Supabase (Postgres)
─────────────────────────────                    ────────────────────────────────                      ─────────────────────
/dashboard  ─ PeDashboardSection ──────────────▶ queries.ts (RLS reads on the user's session) ───────▶ planning_* tables
/my-events  ─ PeEventsList        ─ Server Actions (actions.ts: zod + session + approval) ────────────▶ planning_* RPCs (SECURITY DEFINER,
/my-events/new ─ PeStartComposer                                                                         auth.uid(), is_approved(), ownership)
/my-events/[id] ─ PeWorkspace
   ├ PeChat ──── POST /api/agent (NDJSON stream) ─▶ route.ts
   │                                                  1 config + regional eligibility (config.ts)
   │                                                  2 session (401) + approval (403)
   │                                                  3 strict body (zod, 16 KB, 2,000 chars)
   │                                                  4 consent at current version (428)
   │                                                  5 planning_claim_ai_turn ───────────────────────▶ ownership · busy · rate limit ·
   │                                                    (stores the user message exactly once)            duplicate guard · ledger
   │                                                  6 load event memory + 12 recent turns ──────────▶ RLS reads
   │                                                  7 system instruction + redacted context
   │                                                  8 ai/gemini.ts ── fetch SSE ──▶ Google Gemini API (streamGenerateContent?alt=sse)
   │  ◀── delta, delta, … ─────────────────────────── 9 StreamSplitter (reply ⟂ JSON update)
   │                                                 10 planning_finish_ai_turn (reply saved) ─────────▶
   │                                                 11 parseAiUpdate → mergeAiUpdate → planning_apply_ai_update (validated, once)
   │  ◀── done {event, tasks, memorySaved} ───────── 12 fresh read
   ├ PeGuided (no AI): set questions → saveGuidedAnswerAction → planning_save_guided_answer
   ├ PePlanView · PeTasksView · PeGlance · PeJourney
/my-events/[id]/plan ─ PePlanDocument (print / save as PDF)
```

One model request per partner message: the reply streams, and a validated JSON memory update follows a marker in the same response, so no background AI calls are made. The welcome back is built from saved memory, with no AI request.

## 3. Features implemented

**Dashboard (Phase 1).** A new section between the hero and the four journey cards. Its label is "AI event assistant" (or "Guided event planning" when AI isn't offered), with the heading "Think through your event.", the supporting copy, and **Start Planning** and **My Events**. Returning partners see a **Continue where you left off** card with title, stage, date, venue, real progress, last updated and **Continue Planning**. New partners see "Start with a simple idea" with starting-path chips, and no empty statistics.

**My Events (Phase 2).** Search (title, category, venue, place, description); filters (In progress · Ready · Completed · Archived · All, with counts); sort (recently updated or event date). Cards show status, title, category, date, location, attendance, stage, open tasks, real progress and last updated. Actions: Continue Planning, Rename, Edit details, Mark as completed, Back to planning, Archive, Restore, Delete (with an explicit confirmation checkbox). Also an empty state with your copy, and a loading state.

**Event creation (Phase 3).** `/my-events/new`: one free-text description (English or Arabic), six optional starting paths that only pre-fill the text, "Start without a description", a sensitive-information warning and an idempotent create. The event gets a provisional title ("Cultural evening · 12 Dec") until the partner or assistant names it.

**Workspace (Phase 4).** Desktop: journey (left, collapsible) · conversation (centre) · "Your event at a glance" (right, collapsible). Tablet: the glance content folds into Event Plan. Mobile: a top bar with back, title, stage and save state, plus **Chat · Event Plan · Tasks** tabs, with the composer kept above the keyboard (`100dvh`, sticky composer, 16px input to avoid iOS zoom). Also: streaming replies, Stop generating, Retry on failed or interrupted replies, contextual suggestion chips per stage, guide links, and "Saving… / Saved / Unable to save — Retry" shown only after the database confirms.

**Gemini integration (Phases 5–6).** Native `fetch` against the official REST SSE endpoint, with the key in the `x-goog-api-key` header (server only). Real streaming, cancellation, overall and first-token timeouts, and coded error mapping (auth, region, model unavailable, quota, rate limited, unavailable, timeout, network, blocked, bad response). The provider sits behind an interface (`ai/provider.ts`). AI is **off unless `PLANNING_AI_ENABLED=true` and a key are set**, the model is never changed automatically, and the regional block (UK, EEA, CH, plus related territories) fails closed. No new dependency.

**Personality (Phase 7).** A new server-side system instruction written for Palestine House, with none of Milo's brand or prompt. It covers all 25 behaviours, the seven stages, an instruction to treat memory and user text as data, and a strict output protocol. The fixed greeting is shown verbatim.

**Adaptive journey (Phase 8).** Seven stages with explored topics, guided questions, checklist starters and verified resources. Stages are never forced, and out-of-order facts are all captured in one turn (tested).

**Memory (Phase 9).** Three layers: the conversation, structured facts and plan with provenance, and a compact summary with next step. The model gets the server-side instruction, the redacted structured memory, confirmed and suggested decisions, open questions, the current stage and at most 12 recent turns (6,000 characters). User-confirmed facts are never overwritten; a conflicting value becomes a **proposal** with "Use this" or "Keep mine". Facts picked up from the chat are tagged "from chat" with a one-click **Confirm**. Optimistic concurrency uses `version`, re-merging automatically when the same field wasn't changed elsewhere.

**Database security (Phase 10).** See `docs/EP1-SUPABASE-SETUP.md` §3.

**Resources (Phase 11).** A curated stage → guide mapping over twelve verified routes, such as `/program/plan-an-event/guide`. A unit test checks every link against the `0030` seed and the route folders. Only titles and links are used; no guide content, template, storage path or signed URL is sent to the model.

**Plan and export (Phase 12).** An editable plan independent of the chat (details, budget, plan sections, decisions, open questions). Copy, download as `.txt`, and a branded print page at `/my-events/[id]/plan` with "Print or save as PDF" (print CSS hides the site chrome; verified with print media in Chrome). Missing items read "Not decided yet". The plan works with or without AI.

**Privacy (Phase 13).** A consent dialog before the first AI use (what is sent, what isn't, the unpaid-service caveat, what to avoid, 18+ and regions), a client-side sensitive-information warning, server-side redaction of emails, phones, cards, IBANs and passwords, and minimised context (no name, email, account id or event id). Deleting an event removes its messages and tasks. The privacy notice proposal is in `docs/EP1-PRIVACY-NOTICE-PROPOSAL.md` (not published).

## 4. Files

**Created (55):**
- `src/app/api/agent/route.ts`
- `src/app/(platform)/my-events/page.tsx` · `new/page.tsx` · `[eventId]/page.tsx` · `[eventId]/plan/page.tsx` · `loading.tsx`
- `src/lib/planning/` — `stages.ts`, `types.ts`, `progress.ts`, `memory.ts`, `updates.ts`, `redact.ts`, `guided.ts`, `format.ts`, `plan-text.ts`, `copy.ts`, `agent-client.ts`, `queries.ts`, `actions.ts`, `ai/provider.ts`, `ai/gemini.ts`, `ai/config.ts`, `ai/stream-split.ts`, `ai/system-instruction.ts`
- `src/components/planning/` — `pe-dashboard-section.tsx`, `pe-events-list.tsx`, `pe-start-composer.tsx`, `pe-workspace.tsx`, `pe-workspace-context.tsx`, `pe-journey.tsx`, `pe-chat.tsx`, `pe-guided.tsx`, `pe-glance.tsx`, `pe-plan-view.tsx`, `pe-tasks-view.tsx`, `pe-plan-document.tsx`, `pe-plan-print-actions.tsx`, `pe-primitives.tsx`
- `src/styles/planning.css`
- `supabase/sql/migrations/0035_event_planning.up.sql` · `.down.sql`
- `supabase/sql/verification/0035_verify_TEST_db_only.sql` · `0035_verify_PROD_safe_readonly.sql`
- `tests/unit/planning-memory.test.ts` · `planning-ai.test.ts` · `planning-guided.test.ts` · `planning-agent-client.test.ts` · `planning-fixtures.ts`
- `tests/e2e/event-planning.spec.ts` · `event-planning.journeys.spec.ts`
- `docs/EP1-IMPLEMENTATION-REPORT.md` · `EP1-SUPABASE-SETUP.md` · `EP1-GEMINI-SETUP.md` · `EP1-PRIVACY-NOTICE-PROPOSAL.md` · `EP1-HANDOVER.md`

**Modified (10), all minimal:**

| File | Change |
|---|---|
| `src/app/(platform)/dashboard/page.tsx` | +1 import, +1 line `<PeDashboardSection />` between hero and cards, comment updated |
| `src/components/layout/site-chrome.tsx` | `/my-events` added to `GATED_PREFIXES` (required, so the public header never renders on these pages) |
| `src/styles/globals.css` | `@import "./planning.css";` after the v2 layer |
| `package.json` | `"test:unit": "tsx --test tests/unit/*.test.ts"` (tsx was already a dev dependency; no new package) |
| `.github/workflows/ci.yml` | one "Unit tests" step after Lint (the job name, which branch protection depends on, is unchanged) |
| `.env.example` | EP1 variable **names** (no values) |
| `CLAUDE.md`, `AGENTS.md` | a short, marked EP1 exception to "no saved per-user state", so future agents and reviewers don't flag it |
| `docs/PROJECT-STATUS.md` | an EP1 row in "Right now" and a change-log entry |
| `supabase/sql/README.md` | `0035` migration and verification rows |

**Deleted:** none. Header, footer, navigation, public site, other pages and assets are untouched.

## 5. Database changes

Migration `0035_event_planning` (new tables only): `planning_events`, `planning_messages`, `planning_tasks`, `planning_user_settings`, `planning_ai_turns`; 4 SELECT policies; 11 client RPCs; 6 locked internal helpers; indexes on owner activity, message order, tasks, and turns by user, time and message. Details: `docs/EP1-SUPABASE-SETUP.md`.

## 6. New routes

| Route | Type | Gate |
|---|---|---|
| `/my-events` | page | session (layout + page) + approval (page) |
| `/my-events/new` | page | same |
| `/my-events/[eventId]` | page | same + ownership (404 otherwise; pending accounts see the notice, never a 404) |
| `/my-events/[eventId]/plan` | page (print) | same |
| `POST /api/agent` | Route Handler (Node, streaming, `maxDuration` 60) | config + region → session → approval → body → consent → ownership, rate limit and duplicates in the DB |

## 7. Security measures (summary)

The key is server-only (no `NEXT_PUBLIC_` variant, never logged or returned). No client-provided instructions, history or owner id are trusted, and context is loaded on the server under RLS. Ownership and approval are enforced in the DB and on the server (two gates). There's no service-role usage. Writes go through RPCs only, with whitelisted patch keys and SQL type and length checks. Not-found and not-owned look identical. Rate limiting is shared across instances in Postgres. Duplicates are prevented by client ids. Upstream errors are mapped to codes and raw bodies never leave the server. No `dangerouslySetInnerHTML`: assistant Markdown renders through a small safe React renderer. CSP is unchanged (the browser only talks to the same origin). Redaction and data minimisation apply before any AI call.

## 8. Tests executed and actual results

| Check | Where | Result |
|---|---|---|
| Unit tests (`tsx --test tests/unit/*.test.ts`, node:test) | sandbox | **60 / 60 pass** — memory merge rules, out-of-order facts, manual-fact protection, proposals, decisions, bounded context, redaction (EN and AR), welcome back, progress, guided validation, plan export, resource-route verification, Gemini adapter with a mocked fetch (streaming, SSE edge cases, 429 quota and rate, invalid key, 404 model, region, 503, network, abort, safety block, empty and mid-stream errors), eligibility (off by default, UK/EEA/CH, unknown country, allow-list), stream splitting at every chunk size, the browser stream reader (deltas, errors, drop, Stop) |
| `tsc --strict` on `src/lib/planning/**` + unit tests (real `@types/node`) | sandbox | **pass** |
| `tsc --strict` on all EP1 app files with **stand-in declarations** for next, react, @supabase/ssr and lucide (zod 4 API from `zod/v4`) | sandbox | **pass** for EP1 code. It found and I fixed one real typing bug (`session()` union narrowing). 7 remaining messages are stub artefacts in two untouched files (`supabase/server.ts`, `workspace/markdown.ts`) |
| Migration apply (`0001`, `0003`–`0005` + `0035`) | local PostgreSQL 16.15 + Supabase auth stub | **pass** |
| `0035_verify_TEST_db_only.sql` | same | **48 / 48 pass** (run 4×, incl. after down → up) |
| `0035_verify_PROD_safe_readonly.sql` | same | **9 / 9 ok** |
| Rollback `down` → `up` | same | **pass**: 0 planning objects after down, base tables intact |
| Concurrency: 4 simultaneous claims on one event | same | **1 ok, 3 busy** |
| Retry replaces an interrupted reply | same | **pass** (one assistant row, `complete`) |
| TS ↔ SQL contract (realistic model reply → real splitter, validator and merge → real RPC) | same | **pass** |
| Visual render of the real components (esbuild + Chrome, isolated mock data) | sandbox | **no runtime errors**. 404s are only the production images absent from the ZIP. 15 screenshots + a print-media PDF; print CSS hides header and footer (`display: none` confirmed) |
| Banned-copy rules from `verify-public-copy.ts` (grep over all EP1 files) | sandbox | **none found**. The checker itself couldn't run (`mammoth` not installed) |
| **`pnpm run typecheck`, `pnpm run lint`, `pnpm run build`** | — | **NOT RUN**: this sandbox has no package-registry access, so `pnpm install` is impossible. **These must pass in CI before merge.** |
| **Existing Playwright suite and the new e2e specs** | — | **NOT RUN**: they need a deployed Preview, robot accounts and the network. |
| A real Gemini request | — | **NOT RUN**: no key and no network, by design. Covered by mocked-fetch tests only. |

## 9. Known limitations

- Not built with real `next build`; framework prop types were only checked against stand-ins. Expect CI to be the first full compile. Most likely friction points, if any: lucide icon names (I used canonical names: `Ellipsis`, `CircleAlert`, `LoaderCircle`, `PanelLeftClose` …) and the `zod` v4 `.strict()` on the patch schema.
- `lint` not run, so `react-hooks/exhaustive-deps` may raise warnings (not errors) on a few effects.
- Location eligibility relies on Vercel's IP country header (approximate; VPN users may appear elsewhere). It fails closed when the header is missing. The consent dialog also states the restriction.
- The conversation view loads the most recent 80 messages; "load older" isn't implemented (older messages stay stored and still inform the summary).
- Tasks have no due-date editor in the UI yet (the schema and RPC support `due_date`).
- No "My Events" item was added to the locked header navigation (`CLAUDE.md`: header and footer are identical everywhere). Entry points are the dashboard section and the workspace back links. Adding a nav item is an owner decision.
- Retention: events persist until deleted (see the privacy proposal).

## 10. Missing assets

The ZIP's `public/` folder is empty (intentional, per the brief). **No asset reference was removed, replaced or added** in the source. The printable plan uses the existing `/assets/logo/ph-logo-lockup.png`. The preview harness (not part of the source) used crops of your own dashboard screenshot for the hero and logo, clearly labelled.

## 11. Remaining tasks (owner)

1. Create a branch (e.g. `claude/ep1-event-planning`) from `main`, add the changes, open a PR, and let CI run typecheck, lint, unit tests and build. Fix anything CI reports.
2. Apply `0035` on **TEST**, run both verification scripts (`docs/EP1-SUPABASE-SETUP.md`).
3. Test the Vercel Preview (desktop and 320px); run `pnpm run test:e2e` against it, including `event-planning*.spec.ts`.
4. Independent review (D-SYS-1). The schema and the agent route are the risky parts.
5. Decide on the privacy wording (`docs/EP1-PRIVACY-NOTICE-PROPOSAL.md`).
6. Optionally enable AI on Preview per `docs/EP1-GEMINI-SETUP.md`; verify the model and its free tier; then on Production.
7. Apply `0035` on **PRODUCTION**, run the read-only verification, merge.

## 12. Next development phase — step by step

1. **CI-green pass**: resolve any compile or lint findings from step 1 above, without changing behaviour.
2. **Load older messages**: add `planning_messages` pagination by `seq` (RLS already covers it) and a "Show earlier messages" button in `pe-chat.tsx`.
3. **Task due dates and reminders**: a date input in `pe-tasks-view.tsx` (`planning_upsert_task` already accepts `p_due_date`).
4. **Header entry point** (if approved): a "My Events" link in the platform nav or account menu.
5. **Observability**: count `planning_ai_turns` by `error_code` daily (no content) to watch quota and timeouts.
6. **Content review**: run the assistant on TEST with real planning scenarios in English and Arabic; tune `system-instruction.ts` wording only (the protocol must stay).
7. **Retention policy** once decided: a scheduled job or SQL to archive or delete long-inactive events.
