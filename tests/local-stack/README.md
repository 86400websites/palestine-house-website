# Darb on a throwaway local stack

Runs the real built app against a local PostgreSQL, a real PostgREST and a
stand-in for Gemini. Nothing leaves the machine: `redirect.cjs` sends the TEST
Supabase and Gemini addresses to 127.0.0.1 and refuses every other address.
The values in `env.sh` are made up. No live Gemini request is made.

Needs: PostgreSQL 16 programs, a PostgREST binary (`POSTGREST=/path/to/postgrest`),
and, if Playwright has no browser of its own, `CHROMIUM=/path/to/chrome`.

```
source tests/local-stack/env.sh && pnpm build     # build with the made-up values
bash tests/local-stack/start.sh                   # database, services and app on :3100
node tests/local-stack/food-nights.mjs            # the reviewed scenario, recorded replies
node tests/local-stack/screens.mjs                # ten window sizes (after food-nights)
node tests/local-stack/arabic-exhibition.mjs      # a second scenario, in Arabic
node tests/local-stack/workspace.mjs              # saving, conflicts, lost connection
node tests/local-stack/security.mjs               # access checks
```

`DARB_LOCAL_SKIP=0047` with a last migration of 48 gives a database like TEST today.
`node tests/integration/darb-local-db.mjs` checks the migrations and their rollback.
The assistant allows 20 messages a minute, so leave a minute between repeated runs.
