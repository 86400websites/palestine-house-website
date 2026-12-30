# Security Checklist — Palestine House

> A reusable, pre-flight security checklist for every website on this system. Companion to [`TECH-ARCHITECTURE.md`](./TECH-ARCHITECTURE.md) (§13 security), [`SUPABASE-VERCEL-SETUP.md`](./SUPABASE-VERCEL-SETUP.md), [`WORKFLOW.md`](./WORKFLOW.md), and the agent rules in [`CLAUDE.md`](../CLAUDE.md) / [`AGENTS.md`](../AGENTS.md). Replace `[PLACEHOLDER]` values per project.

## Purpose

A single place to verify that a change — and the site as a whole — doesn't leak secrets, expose data, break auth, or ship an exploitable endpoint. Run the relevant sections **before every merge** and the full list **before launch** and **after each production deploy**. Items marked 🔴 are blocking — never merge with one unresolved.

> Scope note: only code that ships in a production build is in scope. Verify each claim against the repo; don't assume.

---

## 1. Secrets checklist

- [ ] 🔴 No secret, API key, token, password, or connection string is hardcoded anywhere in the repo
- [ ] 🔴 No secret carries a `NEXT_PUBLIC_*` prefix (that prefix ships to the browser)
- [ ] Secrets are referenced by **env-var name** only — never by value, even in comments, docs, PRs, or screenshots
- [ ] Server-only secrets are read only in Server Components, Route Handlers, Server Actions, or `instrumentation.ts`
- [ ] CI runs a secret scanner (e.g. gitleaks) and fails the build on a committed secret
- [ ] 🔴 Any leaked key is **rotated immediately** — never attempt to scrub git history as the fix

## 2. `.env.local` checklist

- [ ] 🔴 `.env.local` is listed in `.gitignore`
- [ ] 🔴 `.env.local` is **not** staged or committed (`git status` shows it untracked/ignored)
- [ ] Only `.env.example` (names + safe placeholders, no real values) is committed
- [ ] The diff under review contains no `.env.local` contents and no real keys
- [ ] Real values live only in `.env.local` (local) and Vercel env vars (deployed)

## 3. Supabase key safety

- [ ] Frontend uses **only** `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- [ ] The publishable key (`sb_publishable_...`) is the only Supabase key in client code
- [ ] The secret key (`sb_secret_...`) and any legacy `service_role` key never appear in client code or `NEXT_PUBLIC_*` vars
- [ ] JWT secret, database password, and direct DB connection string never appear in the repo

## 4. `service_role` / secret-key warning

- [ ] 🔴 No normal application path (user reads/writes) relies on the secret/`service_role` key — those run under the user's session + RLS, or a `SECURITY DEFINER` RPC
- [ ] The secret key is used **only** in explicitly trusted server contexts (admin op, cron, webhook)
- [ ] Any new secret-key path **refreshes the threat model** and adds an explicit authorization check before release
- [ ] Remember: the secret key **bypasses RLS** — treat its use as a privilege boundary, not a convenience
- [ ] **Two exceptions, and nothing else may use it. The first (owner decision D-PL1-c, 2026-12-21):** `src/lib/program-library/privileged.ts` (ESLint restricts the import to `file-access.ts`, `admin-actions.ts` and `data.ts`). Only after the caller's own session has said yes, it (a) names and signs one 60-second, version-pinned URL for a Program Library file the caller may have, (b) seals an approved admin's upload, then accepts it only after the server has checked the sealed bytes, and (c) **proposed 2026-12-29, awaiting the owner's decision:** reads the contact details of visible library entries for that same signed-in member (`contactsForCaller`, migration `0050`), so the member listing itself no longer returns them. No export takes a user id from its caller. **The second (owner decision D-PL1F-a, 2026-12-24):** `src/lib/resend/notify-admins.ts` reads the approved admins' email addresses with it, to send them a copy of a new application or contact message, because the visitor's own session rightly cannot. It asks who is an approved admin again as its last read before sending, takes no recipient or id from its caller, returns nothing, logs no address, and emails nobody outside Production. A diff that reads `SUPABASE_SECRET_KEY` anywhere else, lets a user id reach `privileged.ts` from outside or uses it there before the session check, or lets an address out of `notify-admins.ts`, is a finding. Check: `git grep SUPABASE_SECRET_KEY -- src` lists only those two files, and a build's `.next/static` holds no `sb_secret_`

> Using the Supabase MCP to inspect or change the database? Follow [`SUPABASE-MCP-SAFETY.md`](./SUPABASE-MCP-SAFETY.md) — `supabase-test` is read/write, `supabase-prod-readonly` is read-only, and neither connection ever uses the secret key.

## 5. Row Level Security (RLS) checklist

- [ ] 🔴 RLS is enabled on **every** user-reachable table, **default-deny**, before any user data lands
- [ ] Policies grant the minimum needed (owner-scoped reads/writes), not blanket access
- [ ] Controlled or cross-user operations go through a `SECURITY DEFINER` RPC the user is granted `execute` on — not broad table policies
- [ ] 🔴 Each `SECURITY DEFINER` function is hardened: pinned `search_path`, fully-qualified objects, `auth.uid()` authorization (not trusting arguments), narrow returns, and `revoke execute from public` then grant to the intended role only
- [ ] Public-facing projections (e.g. a certificate/verification endpoint) return only non-sensitive fields — **no PII leakage** (no raw emails, etc.)
- [ ] Schema changes ship the SQL **and** the RLS policies together in the PR (applied by hand via the Supabase SQL Editor, in order)
- [ ] Non-production (Preview/Dev) uses a **separate Supabase project** (or isolated branch/schema) — Preview testing never touches the production database

## 6. Auth / session checklist

- [ ] Session cookies are set/refreshed via `middleware.ts` + the server SSR client — not client-only code
- [ ] 🔴 Every protected route verifies the session **server-side** and redirects unauthenticated visitors to the login route (file location is not access control)
- [ ] 🔴 Auth redirect targets are validated **same-origin** (no open redirect via `?next=` or similar); any origin derived from `x-forwarded-host` / `host` is validated against an allow-list before use (no host-header poisoning)
- [ ] Signup/password-reset email links resolve to the **request origin**; Preview never redirects users to Production (see [`SUPABASE-VERCEL-SETUP.md`](./SUPABASE-VERCEL-SETUP.md))
- [ ] Supabase email templates (confirm signup, magic link, invite, reset) use `{{ .RedirectTo }}` / `{{ .ConfirmationURL }}`, not a hardcoded `{{ .SiteURL }}`
- [ ] Supabase redirect allow-list covers only local + Preview wildcard + Production — no broad wildcards
- [ ] Auth pages set `robots: { index: false, follow: false }`

## 7. Client / server boundary checklist

- [ ] Server Components are the default; `"use client"` only where interactivity requires it
- [ ] 🔴 No secret is passed from a Server Component into a Client Component as a prop
- [ ] Anything reaching the client is assumed public — only `NEXT_PUBLIC_*` and non-sensitive data cross the boundary
- [ ] Heavy data fetching and provider SDK calls that use secrets stay on the server

## 8. API route (Route Handler) checklist

- [ ] 🔴 Request bodies are **zod-validated** before use; params, headers, and cookies are treated as untrusted
- [ ] Provider secrets are used only server-side within the handler
- [ ] Public write endpoints are **rate-limited** (e.g. Upstash sliding window) and return `429` with `Retry-After`
- [ ] Public forms verify **CAPTCHA** (e.g. Turnstile) server-side when configured
- [ ] Error responses don't leak stack traces, credentials, internal URLs, or raw upstream error bodies
- [ ] Each integration endpoint no-ops cleanly when its env vars are absent in local/Preview — but in **Production**, live forms **fail closed** and rate-limit / CAPTCHA are configured (never silently drop submissions or run unprotected)

## 9. Form / input validation checklist

- [ ] All inputs validated server-side with zod (don't trust the client, even if the client also validates)
- [ ] No `dangerouslySetInnerHTML` / `innerHTML` fed by user-controlled or query-string data
- [ ] Rendered user content stays as plain React text/attributes (no raw HTML injection)
- [ ] File uploads (if any) are type/size-restricted and never executed
- [ ] PII is minimized in logs; Sentry scrubs request bodies; analytics masks sensitive fields

## 10. Security headers checklist

- [ ] `next.config.ts` ships: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, `Permissions-Policy` (camera/mic/geolocation off unless needed)
- [ ] A **Content-Security-Policy** with an explicit allow-list for only the third-party origins this site actually loads (fonts, media, embeds, analytics) — kept tight
- [ ] External `target="_blank"` links use `rel="noopener noreferrer"`
- [ ] HTTPS only (Vercel handles TLS); no mixed content

## 11. GitHub PR security checklist

- [ ] PR is one focused change; the diff contains no secrets or `.env.local`
- [ ] New/changed env vars are listed by **name only** (with public vs server-only noted)
- [ ] Schema/SQL changes include up + `.down.sql` and RLS policies in the PR, are backwards-compatible, and were applied/tested on a non-production Supabase project first
- [ ] CI is green (install, typecheck, lint, build, secret scan)
- [ ] GitHub secret scanning + Dependabot alerts are enabled on the repo
- [ ] No Git hooks or CI checks skipped (`--no-verify`) without an explicit, recorded reason

## 12. Vercel Preview security checklist

- [ ] The change is tested on the Preview URL, not just locally
- [ ] If auth is involved: signup/reset email links resolve to the **Preview** origin, not Production
- [ ] Preview `NEXT_PUBLIC_SITE_URL` is not set to the Production URL
- [ ] Feature integrations behave (or no-op safely) with the env vars set for Preview
- [ ] No secret is observable in client bundles / network responses on Preview

## 13. Production deployment security checklist

- [ ] Production env vars are complete; server-only secrets are present and correctly non-`NEXT_PUBLIC_`
- [ ] Rate limiter and CAPTCHA env vars are set so they're **actually enforced** in Production
- [ ] Supabase Site URL + redirect allow-list are correct for the live domain
- [ ] Transactional sending domain (if used) is verified (SPF/DKIM/DMARC)
- [ ] Live auth flows tested: login, signup, forgot/update password, protected route
- [ ] Security headers + CSP verified on the live response (e.g. via browser devtools / a header checker)
- [ ] No `noindex` left on production pages by accident

## 14. Dependency safety checklist

- [ ] No unnecessary dependencies added; new ones are justified and well-maintained
- [ ] Locked stack layers (framework, package manager, styling, hosting) unchanged unless explicitly requested
- [ ] `pnpm-lock.yaml` committed and in sync; no `package-lock.json` / `yarn.lock` introduced
- [ ] Dependabot alerts triaged; known-vulnerable packages updated or mitigated
- [ ] No install/postinstall scripts from untrusted packages running with elevated access

---

## 15. Palestine House blocking invariants (project-specific)

These mirror §6 of the sitemap/architecture doc. 🔴 All are blocking — never merge a PR that violates one.

- [ ] 🔴 **Approval enforcement:** **every** platform RPC — read *and* write — checks `profiles.is_approved` **server-side**, and every gated page checks approval again before it renders. **State this as a blanket rule, never as a list of function names.** An enumeration silently becomes an allowlist: PP5's first draft of this bullet named the four read RPCs and thereby dropped the `submit_support_request` write and the `get_resource_download` signed-URL issuer out of scope, which an independent review caught (2026-08-14). The reads (`get_platform_sections`, `get_platform_topics`, `get_element`, `get_resources`), the write (`submit_support_request`) and the download issuer (`get_resource_download`) are **examples of the rule**; a new RPC is covered the day it is written. The **only** exception is an owner-scoped account/profile RPC — see the next bullet. An unapproved (pending) session can resolve only its own profile/approval status — never a guide body, an Overview, a topic summary, a template row, or anything in the dormant tables named below. **The global search index inherits this** rather than restating it: it is built from those same gated reads, so a pending or anonymous caller gets an empty index (D-PP-j), and it carries no resource ids, storage paths or bucket names.
- [ ] 🔴 **`/account` is the one deliberate exception** — session-gated, no approval check, because a pending partner must be able to set their name and password while they wait. It reads and writes only the caller's own `profiles` row, through `set_my_account` (0018), which is scoped to `auth.uid()` and can never set `is_approved`. Any *other* gated route missing an approval check is a defect, not a second exception.
- [ ] 🔴 **Apply = sign-up:** the `/apply` route is the only account-creation door. It creates a pending account + application record in one submit; there is no separate public signup, and approval is granted only via `/admin/approvals` (server-checked `admins` table).
- [ ] 🔴 **Reference content never public:** any public projection/teaser exposes titles and one-line summaries only, via anon-safe reads — never gated bodies, Overview documents, templates or other files. (The Experience live strip + the public `/live` listing were retired in LH1, 2026-07-10 — session data has no public surface at all, and PP5 deleted the members-only one too.)
- [ ] 🔴 **Templates & booklets:** the **83** templates and practical tools (Word documents, the PNG logo, the SVG layouts), with the 22 Overviews and the 22 Simple Guide files — **127** learner files — live in a **private** Storage bucket; downloads only via **server-issued signed URLs** to authenticated, approved users. (The two public booklet PDFs — *The House Promise*, *Operating Model & Governance* — are the only public files, served as public lead magnets.) **Stage 4 addition (D-PP-f, 2026-08-12):** the template rows are the live per-topic **templates grid**, selected by `element_id` + `doc_key IS NULL` + `code IS NOT NULL` + `code <> 'OV'` (CR1: an Overview is an ordinary private row with the reserved code `OV`, and would otherwise be listed and counted as a template). Any query or RPC that builds the grid **must also require `is_public = false` AND `storage_bucket = 'resources'`** — the three-column predicate alone would admit a future public upload into a partner-only surface (found by review, 2026-08-12). **The bucket half is now also enforced in the database** by `0029`'s `resources_private_bucket_shape` CHECK (`is_public OR storage_bucket = 'resources'`), so **D-PP-i is discharged** — the app-level predicate is defence in depth, not the only guard *(constraint verified on production 2026-08-21)*.
  - ✅ **CLOSED by PP6a's `0029` (D-PP-i), 2026-08-14 — and closed harder than it was owed.** The debt was to enforce the guard *in the RPC*. `0029` enforces it as **table CHECK constraints** instead, which hold against every future writer — a later RPC, a manual fix in the SQL Editor, an ingest script — not just callers who happen to use the right function. Four constraints, each verified against all 299 live rows (0 violations) before being added: **`resources_private_bucket_shape`** `check (is_public or storage_bucket = 'resources')` — every private file is in the private bucket; **`resources_private_needs_element`** `check (is_public or element_id is not null)` — every private file belongs to a focus area, which also closes the orphan-template case created by `resources_element_id_fkey ... ON DELETE SET NULL`; **`resources_guide_needs_element`** `check (doc_key is null or element_id is not null)` — the orphan-guide hole, which the partial unique index `resources_element_doc_key_ux (element_id, doc_key) WHERE doc_key IS NOT NULL` never covered, because without `NULLS NOT DISTINCT` it does not constrain rows with a NULL `element_id`; **`resources_private_needs_code`** `check (is_public or code is not null or doc_key is not null)` — every private file is badged, so it cannot silently drop out of the grid. ⚠️ **The bucket guard is deliberately CONDITIONAL, not blanket:** a flat `storage_bucket = 'resources'` CHECK would have **aborted `0029` at apply time**, because the two public booklet PDFs legitimately live in the `booklets` bucket. Proven on TEST by direct `INSERT` attacks that bypass every RPC — all four rejected with `check_violation`. `admin_register_resource_file` additionally does not *accept* `is_public` or `storage_bucket` as parameters at all: both are forced, so no caller can publish a template or point one at another bucket even by mistake.
  - 🔴 **Draft is a boundary at the BYTE layer too, not just the row layer** (added at the PP6a exit gate, 2026-08-14). Filtering the four read RPCs is not sufficient on its own: **the Storage API honours `storage.objects` policies directly**, and `0017` granted approved partners SELECT on *every* object in the private bucket with no link to `published`. A partner holding their own access token could therefore have listed the bucket and minted a signed URL for an unreleased focus area's files without any RPC being involved — Draft would have been real for rows and an illusion for bytes, exactly the failure `0029`'s own header claims to close. `0029` narrows `resources_bucket_select_approved` to `bucket_id = 'resources' AND is_approved() AND is_published_object(name)`. ⚠️ **`is_published_object()` must be `SECURITY DEFINER`** — a policy expression is evaluated as the *invoking* role, and `public.resources` is RLS default-deny, so an inline join matches nothing and denies **every** download instead. Both directions are regression-tested in `0029_verify_TEST_db_only.sql` §7b: Live must still be readable, Draft must not, an admin must keep unconditional read (or replace/delete break), anon gets nothing, and the two public booklets are untouched because they live in the separate public `booklets` bucket.
- [ ] 🔴 **Public writes** (`/apply`, contact, lead-magnet, newsletter): zod-validated, rate-limited (Upstash), Turnstile-verified, and **fail closed in Production**.
- [ ] 🔴 **Dormant tables are still governed tables.** PP5 deleted the Academy, the Live hub and the checklist UI. `academy_modules`, `checklist_items` and `checklist_progress` no longer exist: `0030` emptied them and `0033` dropped them, along with `member_programming_sessions()`, the other retired RPCs and the four `programming_sessions` policies (production, 2026-08-17). Two tables remain. **`programming_sessions`**: RLS on, zero policies, zero rows, so default-deny to everyone *(verified on production 2026-08-21)*. **`support_requests`**: unreached since CR1 deleted the Ask HQ form, RLS on, no client policy, and rows may exist, because Ask HQ stored every request from S6 on. Its two RPCs survive with no caller and their gates intact: `submit_support_request` (approved-only) and `admin_list_support_requests()` (`is_admin()`-gated). **Unreachable from the UI is not the same as unprotected**: do not relax a gate on one of these because "nothing calls it", do not add a caller, a policy or a row without a decision that says why, and do not treat `support_requests` as droppable without looking at its rows first. CSP allow-list stays extended **only** for the one chosen embed origin (YouTube), which PP6's CMS puts back to work.
- [ ] 🔴 **Admin routes** (`/admin/*`) verify the `admins` table server-side on every request — `is_approved` alone is not admin.
- [ ] 🔴 **A GATE IS A THROW, NOT AN AWAIT — and a parent layout is not a gate for its child** (added at PP8 8-k, 2026-08-20, after two independent reviews returned BLOCKING on the same defect). Next renders a page segment **in parallel with its layout**, so the segment's flight data can already be in the streamed response when the layout's `redirect()`/`notFound()` resolves. **Every gated page must run its own server-side check and short-circuit BEFORE it constructs any JSX** — before `await searchParams`, before any data read, as the first statement of the component. ⚠️ **Awaiting something is not a gate.** PP8 recorded the opposite ("awaiting `isAdmin()` makes the render depend on a server round-trip, which is what actually stops the segment streaming ahead of the gate") and it is **false**: `/admin/content/files` awaited `searchParams` **and two gated Supabase RPCs** — real network round trips — and still flushed its own heading and intro to an anonymous caller, as did `/admin/approvals`, `/pages`, `/admins` and `/focus-areas`. Only `notFound()`/`redirect()` **throwing before the JSX exists** closes it. The gated RPCs still fail closed, so what leaks is **structure, never data** — but the structure of an HQ tool is not public. This bullet exists because the previous wording ("verify … on every request") is satisfied by a layout alone, which is exactly the reading that produced the defect.

---

## What to check before merge (quick gate)

1. 🔴 No secrets / no `.env.local` in the diff (§1, §2)
2. 🔴 Correct Supabase key usage + secret-key discipline (§3, §4)
3. 🔴 RLS default-deny on any new/affected table (§5)
4. 🔴 Protected routes have server-side auth checks; redirects validated same-origin (§6)
5. 🔴 No secret crosses the server→client boundary (§7)
6. 🔴 Route Handlers zod-validate input; public writes rate-limited (§8)
7. 🔴 Palestine House invariants intact (§15)
8. CI green + Preview tested (§11, §12)

## What to check after production deployment

1. Live auth flows work and email links resolve to Production (§13)
2. Security headers + CSP present on the live response (§10, §13)
3. Rate limiting + CAPTCHA actually enforced (§13)
4. No secret observable in the production client bundle or network tab
5. Error tracking shows no secret/PII leakage in captured events
6. No accidental `noindex`; sitemap/robots/canonical use `https://[PRODUCTION_DOMAIN]`

## Emergency rollback security notes

- If a **secret was exposed** (committed, logged, or shipped to the client): **rotate the key first**, then remove it from code. Rotation is the fix — git history scrubbing is not, and the key must be assumed compromised the moment it was exposed.
- To restore a safe production state fast: **Vercel → Deployments → previous good deployment → Promote to Production**, then still fix `main` on GitHub (revert the bad PR) so the next deploy doesn't reintroduce the issue.
- **A Vercel rollback restores code, not the database.** If the bad deploy included a schema/RLS change, decide explicitly whether to keep it (only if backwards-compatible) or apply its `.down.sql`; never assume the promote reverted the schema.
- After any rollback caused by a security issue: confirm rotated keys are updated in Vercel (all environments) and `.env.local`, redeploy, and re-run §13.
- Never force-push or rewrite `main` history to "hide" a leak — it doesn't remove the key from forks/caches and breaks history. Rotate instead.
- Record what happened and what was rotated so the threat model and this checklist stay accurate.
