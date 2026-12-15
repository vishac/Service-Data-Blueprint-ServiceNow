# CSDM/CMDB app: one entry point for setup, run, checks and CI.
# `make help` lists targets. Nothing here deploys or contacts ServiceNow unless named so.

.DEFAULT_GOAL := help
TSX := npx --no-install tsx

.PHONY: help setup dev offline build start typecheck lint secrets fact-check fact-check-strict \
        validate-data smoke check ci verify-tables clean \
        db-up db-down db-reset db-migrate db-status db-import db-export db-rollback readiness dev-pg test test-pg

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-18s\033[0m %s\n",$$1,$$2}'

setup: ## Install locked deps, create .env, enable pre-commit hook
	./scripts/setup.sh

dev: ## Dev server with hot reload on :3000 (loads .env; auto-connects to ServiceNow if SERVICENOW_* are set). Demo login on unless Entra is configured
	DEMO_LOGIN=$${DEMO_LOGIN:-true} npx --no-install tsx server.ts

offline: ## Dev server that ignores .env: no ServiceNow, no Gemini calls
	env -u SERVICENOW_INSTANCE_URL -u SERVICENOW_USERNAME -u SERVICENOW_PASSWORD -u SERVICENOW_CLIENT_ID \
	    -u SERVICENOW_CLIENT_SECRET -u GEMINI_API_KEY DOTENV_CONFIG_PATH=/dev/null DEMO_LOGIN=true npx --no-install tsx server.ts

build: ## Production build: dist/ (client) + dist/server.cjs
	npm run build

start: build ## Run the production build on :3000
	NODE_ENV=production node dist/server.cjs

typecheck: ## TypeScript type check
	npx --no-install tsc --noEmit

lint: typecheck ## Alias for typecheck (no ESLint configured yet)

secrets: ## Fail if secrets or .env files are tracked by git
	node scripts/check-secrets.mjs

fact-check: ## Every ServiceNow table the app shows must be in facts/servicenow-tables.json
	$(TSX) scripts/fact-check.ts

fact-check-strict: ## Same, but unverified tables also fail
	$(TSX) scripts/fact-check.ts --strict

validate-data: ## Structural checks on the static CSDM reference data
	$(TSX) scripts/validate-data.ts

smoke: ## Boot the production build offline and hit the core endpoints
	./scripts/smoke.sh

check: secrets typecheck fact-check validate-data ## Fast checks (no build)

ci: check build smoke ## Everything CI runs

verify-tables: ## MANUAL: read-only check of registry tables against your ServiceNow instance (needs SERVICENOW_* env)
	$(TSX) scripts/verify-tables-against-pdi.ts

# ---- PostgreSQL (local docker compose; see docs/RUNBOOK.md "Database") ----
# Throwaway local passwords from docker-compose.yml; never used outside your machine.
LOCAL_PG_APP_PW := localdev-app
LOCAL_PG_ADMIN_PW := localdev-admin
LOCAL_PG_APP := postgres://ci_compass_app_login:${LOCAL_PG_APP_PW}@127.0.0.1:55432/ci_compass?sslmode=disable
LOCAL_PG_ADMIN := postgres://ci_compass_admin:${LOCAL_PG_ADMIN_PW}@127.0.0.1:55432/ci_compass?sslmode=disable
LOCAL_PG_ADMIN_MAINT := postgres://ci_compass_admin:${LOCAL_PG_ADMIN_PW}@127.0.0.1:55432/postgres?sslmode=disable

db-up: ## Start local PostgreSQL 16 (docker compose) and wait until it is ready
	docker compose up -d --wait postgres

db-down: ## Stop local PostgreSQL (keeps its data)
	docker compose down

db-reset: ## Wipe the local PostgreSQL volume and start empty
	docker compose down --volumes
	docker compose up -d --wait postgres

db-migrate: ## Apply migrations (DB_MIGRATION_URL, default: local docker db)
	DB_MIGRATION_URL="$${DB_MIGRATION_URL:-$(LOCAL_PG_ADMIN)}" $(TSX) scripts/db-migrate.ts

db-status: ## List applied and pending migrations
	DB_MIGRATION_URL="$${DB_MIGRATION_URL:-$(LOCAL_PG_ADMIN)}" $(TSX) scripts/db-migrate.ts --status

db-import: ## Import the JSON store into PostgreSQL (repeatable). FILE=path DRY=1 for a dry run
	DB_MIGRATION_URL="$${DB_MIGRATION_URL:-$(LOCAL_PG_ADMIN)}" $(TSX) scripts/db-import-json.ts $(or $(FILE),data/enterprise_platform.db.json) $(if $(DRY),--dry-run,)

db-export: ## Export all records (every tenant) to JSON. OUT=file
	DB_MIGRATION_URL="$${DB_MIGRATION_URL:-$(LOCAL_PG_ADMIN)}" $(TSX) scripts/db-export-json.ts $(OUT)

db-rollback: ## Revert the newest migration (DROPS what it created). TO=version to revert down to; needs YES=1
	DB_MIGRATION_URL="$${DB_MIGRATION_URL:-$(LOCAL_PG_ADMIN)}" $(TSX) scripts/db-migrate.ts --down $(TO) $(if $(YES),--yes,)

readiness: ## Check this environment's settings and database before go-live (no secrets printed)
	$(TSX) scripts/readiness.ts

dev-pg: ## Dev server on the local docker PostgreSQL (offline: no ServiceNow, no Gemini)
	env -u SERVICENOW_INSTANCE_URL -u SERVICENOW_USERNAME -u SERVICENOW_PASSWORD -u SERVICENOW_CLIENT_ID \
	    -u SERVICENOW_CLIENT_SECRET -u GEMINI_API_KEY DOTENV_CONFIG_PATH=/dev/null \
	    DATABASE_URL="$(LOCAL_PG_APP)" DB_MIGRATION_URL="$(LOCAL_PG_ADMIN)" npx --no-install tsx server.ts

test: ## Build + unit + API tests (+ PostgreSQL tests when TEST_PG_ADMIN_URL is set)
	npm test

test-pg: build ## API + PostgreSQL tests on the local docker db (RLS, cross-tenant, import, restart)
	TEST_PG_ADMIN_URL="$${TEST_PG_ADMIN_URL:-$(LOCAL_PG_ADMIN_MAINT)}" npm run test:api
	TEST_PG_ADMIN_URL="$${TEST_PG_ADMIN_URL:-$(LOCAL_PG_ADMIN_MAINT)}" npm run test:pg

clean: ## Remove build output and local runtime state
	rm -rf dist data
