#!/usr/bin/env bash
# Boots the production build OFFLINE (no .env, no ServiceNow or AI secrets, so nothing
# leaves the machine) and checks the core endpoints. Requires `npm run build` first.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${SMOKE_PORT:-3199}"
LOG="$(mktemp)"
[ -f dist/server.cjs ] || { echo "dist/server.cjs missing: run 'make build' first"; exit 1; }

# Storage: embedded PostgreSQL 16 (PGlite, offline in a scratch directory). Production requires
# choosing it explicitly; external Azure PostgreSQL is covered by `make test-pg`.
PG_SCRATCH="$(mktemp -d)"
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production PORT="$PORT" DOTENV_CONFIG_PATH=/dev/null DATA_DIR="$PG_SCRATCH" STORAGE_BACKEND=pglite \
  node dist/server.cjs >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$LOG" "$PG_SCRATCH"' EXIT

for _ in $(seq 1 30); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done

fail=0
check() { # method path expected_status(es, "|"-separated) [body_substring]
  local body code
  body="$(curl -s -X "$1" -H 'content-type: application/json' -w '\n%{http_code}' "http://127.0.0.1:$PORT$2")"
  code="${body##*$'\n'}"; body="${body%$'\n'*}"
  if [[ "|$3|" != *"|$code|"* ]] || { [ -n "${4:-}" ] && [[ "$body" != *"$4"* ]]; }; then
    echo "FAIL $1 $2 -> $code (expected $3${4:+, body containing '$4'})"; fail=1
  else
    echo "ok   $1 $2 -> $code"
  fi
}

check GET  /api/health 200 '"status":"operational"'
check GET  /api/health/storage 200 '"backend":"pglite"'
check GET  / 200 '<div id="root"'
check GET  /api/v1/auth/config 200
# Data routes require a session (PR #4). A 200 here means the auth guard regressed.
check GET  /api/v1/csdm/domains 401
check GET  /api/v1/cmdb/cis 401
check GET  /api/v1/cmdb/relationships 401
check GET  /api/v1/governance/state 401
check GET  /api/v1/pdi/status 401
check GET  /api/v1/ai/decision-intelligence/payload 401
# Auth guard regression: these must stay closed without a session.
check GET  /api/v1/users 401
check GET  /api/v1/customers 401
check GET  /api/v1/database/export/data.sql 401
check GET  /api/v1/azure/config 401

if [ $fail -ne 0 ]; then echo "--- server log ---"; cat "$LOG"; exit 1; fi
echo "Smoke test passed."
