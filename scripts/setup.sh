#!/usr/bin/env bash
# One-command local setup: checks the toolchain, installs locked dependencies,
# creates .env from .env.example if missing. Makes no external ServiceNow or AI calls.
set -euo pipefail
cd "$(dirname "$0")/.."

need_node=20
have_node="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$have_node" -lt "$need_node" ]; then
  echo "Node.js >= $need_node is required (found: $(node -v 2>/dev/null || echo none)). See .nvmrc."; exit 1
fi

if command -v bun >/dev/null 2>&1; then
  echo "Installing dependencies with bun (bun.lock)..."; bun install --frozen-lockfile
else
  echo "bun not found; installing with npm (lockfile bun.lock is not used by npm)."; npm install --no-audit --no-fund
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example. Fill in only what you need:"
  echo "  - nothing, to run offline with the built-in reference data"
  echo "  - SERVICENOW_* to connect a ServiceNow instance"
  echo "  - GEMINI_API_KEY for the Decision Intelligence report"
fi
git config core.hooksPath .githooks 2>/dev/null && echo "Enabled pre-commit checks (.githooks)."
echo "Setup done. Next: 'make dev' (or 'make offline' to run with no secrets)."
