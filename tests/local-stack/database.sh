#!/usr/bin/env bash
# A throwaway PostgreSQL 16 with the repository's own migrations, for local
# tests only. Usage: tests/local-stack/database.sh [last-migration-number]
# DARB_LOCAL_SKIP="0047" leaves out more, to match a database that lacks them.
# Left out: 0028 to 0034, which move website content that exists only in the
# hosted databases and that Darb and the Program Library do not use, and 0045,
# which is experimental.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
DATA="${DARB_LOCAL_PGDATA:-/tmp/darb-local-pg}"
PORT="${DARB_LOCAL_PGPORT:-55432}"
LAST="${1:-9999}"
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
as_pg "$PGBIN/pg_ctl -D $DATA -m immediate stop" >/dev/null 2>&1 || true
rm -rf "$DATA"; mkdir -p "$DATA"; [ "$(id -u)" = 0 ] && chown postgres "$DATA"
as_pg "$PGBIN/initdb -D $DATA -U postgres -A trust -E UTF8 --locale=C.UTF-8" >/dev/null
as_pg "$PGBIN/pg_ctl -D $DATA -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w start" >/dev/null
export PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=postgres
psql -qX -c "create database darb" postgres
psql -qX -v ON_ERROR_STOP=1 -f "$ROOT/tests/local-stack/bootstrap.sql" darb
for file in "$ROOT"/supabase/sql/migrations/*.up.sql; do
  number="$(basename "$file" | cut -c1-4)"
  case "$number" in 0028|0029|003[0-4]|0045) continue ;; esac
  case " ${DARB_LOCAL_SKIP:-} " in *" $number "*) continue ;; esac
  [ "$((10#$number))" -gt "$((10#$LAST))" ] && continue
  psql -qX -v ON_ERROR_STOP=1 -f "$file" darb >/dev/null || { echo "FAILED $(basename "$file")" >&2; exit 1; }
done
echo "postgres://postgres@127.0.0.1:$PORT/darb"
