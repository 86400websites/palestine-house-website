#!/usr/bin/env bash
# Starts the local test stack around a BUILT copy of the app:
#   tests/local-stack/start.sh [app folder] [last migration number] [app port]
# Needs PostgreSQL 16, openssl and a PostgREST 12 binary (POSTGREST=/path).
# Nothing here reaches a hosted project: redirect.cjs refuses outside addresses.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="${1:-$HERE/../..}"; LAST="${2:-9999}"; PORT="${3:-3100}"
RUN="${DARB_LOCAL_RUN:-/tmp/darb-local-run}"; mkdir -p "$RUN"
source "$HERE/env.sh"
unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy
for f in "$RUN"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; done; sleep 1
"$HERE/database.sh" "$LAST"
[ -f "$RUN/cert.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout "$RUN/key.pem" -out "$RUN/cert.pem" -subj "/CN=darb-local" \
  -addext "subjectAltName=DNS:sdszcralogcrujtyghig.supabase.co,DNS:generativelanguage.googleapis.com" 2>/dev/null
cat > "$RUN/postgrest.conf" <<CONF
db-uri = "postgres://authenticator:local-only@127.0.0.1:${DARB_LOCAL_PGPORT:-55432}/darb"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "local-only-jwt-secret-with-at-least-32-characters"
server-host = "127.0.0.1"
server-port = 3301
CONF
"${POSTGREST:?set POSTGREST to the postgrest binary}" "$RUN/postgrest.conf" >"$RUN/postgrest.log" 2>&1 & echo $! >"$RUN/postgrest.pid"
node "$HERE/services.mjs" "$RUN" >"$RUN/services.log" 2>&1 & echo $! >"$RUN/services.pid"
cd "$APP"
NODE_EXTRA_CA_CERTS="$RUN/cert.pem" NODE_OPTIONS="--require=$HERE/redirect.cjs" \
  node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$PORT" >"$RUN/app.log" 2>&1 & echo $! >"$RUN/app.pid"
for _ in $(seq 60); do curl -s --noproxy 127.0.0.1 -o /dev/null "http://127.0.0.1:$PORT/darb-beta" && { echo "ready on http://127.0.0.1:$PORT"; exit 0; }; sleep 0.5; done
echo "app did not start"; tail "$RUN/app.log"; exit 1
