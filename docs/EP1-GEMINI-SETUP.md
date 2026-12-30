# EP1 — Gemini setup for the Event Planning Assistant (free tier only)

> **Live AI is OFF until you switch it on.** Without any of the settings below, every approved partner gets **guided planning**: set questions, saved progress, checklists, the plan and its exports, all clearly labelled as not AI. Nothing here needs a credit card, and nothing in the code can enable billing, choose a paid model or fall back to another provider.

## 0. Read this first: the free tier and the UK, EEA and Switzerland

Google's Gemini API Additional Terms (the version reviewed was effective 7 October 2025; check the current one at <https://ai.google.dev/gemini-api/terms>) say:

- **No location checks in the app.** The assistant is offered to every approved partner wherever they are; the app never reads or restricts by country. Compliance with Google's terms for the chosen tier is the operator's responsibility.
- **Unpaid-service content may be used to improve Google products and may be read by human reviewers.** Google asks you not to submit sensitive, confidential or personal information. The consent dialog tells partners this in plain words, and the server removes emails, phone numbers, card numbers, IBANs and passwords before anything is sent.
- **Services must not be used in apps directed at, or likely to be used by, people under 18.** The Community Platform is for approved adult partners, and the consent dialog states the 18+ requirement.
- **Activating Cloud Billing on the project turns all use into a "Paid Service"** for data-use purposes. Don't link billing to this project.

Re-check these terms before enabling, and whenever Google updates them. A model alias is not a promise of free availability.

## 1. Create a separate, unbilled project and key

1. Sign in to **Google AI Studio** (<https://aistudio.google.com>) with a Google account used only for Palestine House.
2. Open **Get API key** → **Create API key** → **Create API key in new project**. Name the project something like `palestine-house-planning-free`. Keep it separate from any other project, including your Milo project.
3. On AI Studio's **Projects** / **API keys** page, the project's billing tier must read **Free**. **Do not click "Set up billing".**
4. Copy the key once and store it in your password manager. Never paste it into chat, code, an issue or a commit.

## 2. Verify the preferred model and its free-tier eligibility

Set `GEMINI_MODEL` to an explicit, pinned model name (the app refuses `*-latest` aliases). Pick it from the models list in AI Studio, confirm it shows free-tier limits for your project, and verify it before enabling the assistant (replace `MODEL` below):

```bash
# Model exists and is reachable with this key (read-only call):
curl -s "https://generativelanguage.googleapis.com/v1beta/models/MODEL" \
  -H "x-goog-api-key: $GEMINI_API_KEY"
# Expect JSON with "name": "models/MODEL" and
# "supportedGenerationMethods" including "streamGenerateContent".

# One tiny streamed request, using your free quota:
curl -sN "https://generativelanguage.googleapis.com/v1beta/models/MODEL:streamGenerateContent?alt=sse" \
  -H "x-goog-api-key: $GEMINI_API_KEY" -H "Content-Type: application/json" \
  -d '{"contents":[{"role":"user","parts":[{"text":"Reply with the single word: ready"}]}],"generationConfig":{"maxOutputTokens":20}}'
```

Then confirm it's **free-tier eligible** for your project:

- AI Studio → **Rate limit** (<https://aistudio.google.com/rate-limit>): the model you call must appear with free-tier limits for this project.
- The pricing page (<https://ai.google.dev/gemini-api/docs/pricing>) must show the model the alias currently points to with a **free tier**.

If either check fails, leave `PLANNING_AI_ENABLED` unset. The code never switches models on its own; changing `GEMINI_MODEL` is a decision you make and re-verify the same way.

Notes:
- Limits apply **per project**, not per key, and daily quotas reset at midnight Pacific time.
- The adapter sends only `maxOutputTokens`. Recent Gemini releases deprecate sampling parameters such as `temperature`, so none are sent.

## 3. Environment variables (server-only; names only)

| Name | Required | Default | Meaning |
|---|---|---|---|
| `PLANNING_AI_ENABLED` | yes, to enable | unset = **off** | Must be exactly `true`. Set it only after sections 0–2. |
| `GEMINI_API_KEY` | yes, to enable | — | **Server-only secret.** There is no `NEXT_PUBLIC_` variant and there must never be one. |
| `GEMINI_MODEL` | **yes** | none | Explicit pinned model name; `*-latest` aliases are refused. Never changed automatically. |
| `GEMINI_MAX_OUTPUT_TOKENS` | no | `4096` | Range 256–8192. A final plan with its update needs the room; a reply cut short loses part of the update. |
| `PLANNING_AI_PER_MINUTE` | no | `6` | Per-partner limit, enforced in Postgres (max 20). |
| `PLANNING_AI_PER_DAY` | no | `60` | Per-partner limit (max 500). Keep the total under your project's free daily quota. |
| `PLANNING_AI_TIMEOUT_MS` / `PLANNING_AI_FIRST_TOKEN_TIMEOUT_MS` | no | `55000` / `20000` | Request and first-token timeouts. |

## 4. Local setup

```bash
cp .env.example .env.local      # if you haven't already
# then in .env.local (never committed):
PLANNING_AI_ENABLED=true
GEMINI_API_KEY=<your-key-here>
GEMINI_MODEL=MODEL
pnpm install --frozen-lockfile
pnpm run dev
```

If Google itself refuses a request (for example `FAILED_PRECONDITION`), the app shows the neutral "assistant isn't available right now" message and guided planning continues.

## 5. Vercel configuration

Project → Settings → Environment Variables:

1. Add `GEMINI_API_KEY` as a **Sensitive** variable, for **Preview** first. Production comes later.
2. Add `PLANNING_AI_ENABLED=true` for **Preview** only. Test on the Preview.
3. When you're satisfied, add both for **Production** and redeploy.
4. To switch AI off instantly, remove `PLANNING_AI_ENABLED` (or set it to anything but `true`) and redeploy. Guided planning keeps working.

The route sets `maxDuration = 60` (allowed on Vercel's Hobby plan), and the default timeouts stay under it. The CSP needs no change, because the browser only talks to `/api/agent` on your own origin.

## 6. Testing streaming

1. Sign in as an approved partner (or locally, as in §4).
2. Go to `/dashboard` → **Start Planning** → type a sentence → **Start planning**.
3. Accept the consent dialog. The reply should appear word by word.
4. Press **Stop** mid-reply. The partial text is kept and marked "Reply interrupted", with **Retry**. Retry replaces it rather than adding a second copy.
5. Send a message containing a fake email address, such as `test@example.org`. A warning appears, and the server sends `[email removed]` to Google.

## 7. Testing memory

1. Write: "Around 50 guests, budget £500, at the community hall on 13 March." The right panel should fill **Expected attendance**, **Budget** and **Location**, marked "from chat".
2. Open **Event Plan** and change the venue yourself. Then tell the assistant a different venue. Your value stays, and a **Please check** proposal appears with "Use this" and "Keep mine".
3. Reload the page, or open it on another device. The conversation, plan and tasks are all there, with a **Welcome back** summary built from the saved plan. No extra AI request is made for it.
4. Create a second event and check that nothing from the first appears in it.

## 8. Quota exhaustion and errors

| Situation | What the partner sees | What to do |
|---|---|---|
| Free daily quota used up (HTTP 429, quota) | "The assistant has reached its free usage limit for now…" Guided planning still works. | Wait for the daily reset, or lower `PLANNING_AI_PER_DAY`. **Do not enable billing.** |
| Per-minute limit (HTTP 429) | "The assistant is busy right now…" with Retry. | Nothing; it clears. |
| Partner over their own app limit | "You're sending messages quickly…" or "You've reached today's assistant limit…" | Adjust `PLANNING_AI_PER_MINUTE` / `PER_DAY` if needed. |
| Invalid key, unknown model, missing config | "The assistant isn't available right now. Guided planning still works…" | Fix the key or model (§2). Server logs show only a code such as `[agent] turn_failed reason=auth`. |
| Timeout, network failure, dropped stream | "…took too long" or "couldn't reach the assistant", with Retry. Partial text is kept as interrupted. | Nothing, unless it persists. |
| Safety block | "The assistant couldn't respond to that…" | Partner rephrases. |

Provider error bodies are never shown to partners or logged. The key is never logged.

## 9. Changing provider later

The experience talks only to `src/lib/planning/ai/provider.ts` (an interface that yields text chunks and throws coded errors). A different provider means writing one adapter next to `gemini.ts` and wiring it in `src/app/api/agent/route.ts`. The prompt protocol, memory, database and UI stay the same. Any provider with a cost must be an explicit owner decision; nothing in this code adds one automatically.
