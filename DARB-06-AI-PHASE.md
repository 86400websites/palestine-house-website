# Darb | درب — AI phase (TEST only, zero spend)

Status 2026-12-13: 0035 is on TEST and proven (9/9 postcheck, 52/52 security). Guided planning works on the real app (port 3000). This phase adds the server-trusted boundary (0036) and then enables free Gemini **on TEST only**. Production is untouched.

## 0. No location checks

The app does not detect, classify or restrict users by country. Every approved partner can use the assistant once it is configured. If Google refuses a request, the partner sees a neutral "not available right now" message and guided planning continues.

## 1. Apply 0036 on TEST (SQL Editor, TEST selector)

| Order | Paste | Expected |
|---|---|---|
| 1 | `supabase/sql/migrations/0036_ai_trust_boundary.up.sql` | "Success. No rows returned" |
| 2 | `supabase/sql/verification/0036_verify_PROD_safe_readonly.sql` | 6 rows, all `ok = true` |
| 3 | Your local filled copy of `0036_verify_TEST_db_only.sql` | 21 rows, all `pass = true` (the last two: policy restored, 0 leftovers) |

Notes:
- After 0036 the old `0035_verify_TEST_db_only.sql` / DARB-05 can no longer run: the three client AI functions it calls are gone by design. The 0035 guided checks were proven before (52/52); 0036 does not touch the guided functions (row 6 of the postcheck proves they are still 8 and callable).
- Rollback (TEST): `0036_ai_trust_boundary.down.sql` restores 0035 exactly (harness: 48/48 and 9/9 again after rollback).
- Policy defaults: consent version `2026-12`, 6 per minute and 30 per day per user, **100 turns per day for the whole project**. Keep the project cap below the free requests-per-day shown for the model in AI Studio → Rate limit. Change it with one TEST-only statement, e.g. `update public.planning_ai_policy set project_daily_cap = 50 where id;`. `0` switches AI off project-wide.
- If you ever change `consent_version`, change `AI_CONSENT_VERSION` in `src/lib/planning/ai/config.ts` to match; everyone is then asked to consent again.

## 2. Free Gemini key

Follow `docs/EP1-GEMINI-SETUP.md` §1–2: a **separate, unbilled** AI Studio project, billing tier **Free**, never "Set up billing". Choose an explicit, pinned model (no `*-latest` alias), verify it is reachable and shows free-tier limits for that project.

## 3. `.env.local` for port 3000 (TEST values only; never share them)

```
NEXT_PUBLIC_SUPABASE_URL=https://sdszcralogcrujtyghig.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<TEST publishable key>
SUPABASE_SECRET_KEY=<TEST secret key — TEST project → API Keys; server-only>
PLANNING_AI_ENABLED=true
GEMINI_API_KEY=<key from the unbilled AI Studio project>
GEMINI_MODEL=<pinned model name, required>
```

Tripwire before `pnpm dev`: the URL must contain `sdszcralogcrujtyghig`, never `jwogtqizqujwhbvpoziu`. The secret key must be the **TEST** project's.

AI is offered only when all of these are present: enabled flag, Gemini key, server key, valid model. If any is missing, the app shows guided planning (honest wording, no AI claims).

## 4. What to test

1. Approved account: Darb's name and the consent dialog appear; accept → reply streams word by word.
2. Stop mid-reply → "Reply interrupted" + Retry; Retry replaces it (one reply, not two).
3. Facts in a message ("50 guests, budget 500 GBP, 14 March") appear in "at a glance" tagged *from chat*. A venue typed by hand stays; a different venue from chat becomes a "Please check" proposal.
4. Arabic message → Arabic reply, right-to-left.
5. Reload, sign out/in, private window → conversation and memory intact.
6. Second approved account on the first account's event URL → 404.
7. Lower the cap on TEST (`project_daily_cap = 1`), send two messages → the second shows the free-limit message, guided planning still works. Restore the cap.
8. Remove `PLANNING_AI_ENABLED` → app falls back to guided planning with no AI wording.

Record results as **Observed (TEST)**, separately from harness and code-inspection results.

## 5. Not in this phase

No production SQL, no billing, no paid model or provider, no deployment, no push. Production later needs: 0035 + 0036 applied in order (TEST results attached), the allow-list decision, the privacy wording (`docs/EP1-PRIVACY-NOTICE-PROPOSAL.md`), and a recovery plan.
