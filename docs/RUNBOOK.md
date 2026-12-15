# Runbook: how to run, check and ship this app

Everything goes through `make`. Run `make help` for the full list.

## 1. First run (5 minutes)

```bash
make setup      # Node >= 20 check, locked install, creates .env from .env.example, enables pre-commit hook
make offline    # http://localhost:3000 with NO ServiceNow and NO external AI calls
```

`make offline` is the safe default. It ignores `.env`, so the app starts with an empty CMDB and the
static CSDM reference data only.

`make dev` loads `.env`. **If `SERVICENOW_*` values are set, the server auto-connects to that
instance on startup** (`attemptAutoConnectFromEnv` in `server.ts`). Use it only against an instance
you own.

## 2. Workflows

```mermaid
flowchart LR
  A[make setup] --> B{Need live data?}
  B -- no --> C[make offline]
  B -- yes --> D[fill SERVICENOW_* in .env] --> E[make dev] --> F[UI: Connect / Scan / Sync]
  C & F --> G[make check]
  G --> H[git commit<br/>pre-commit: secrets + fact-check]
  H --> I[PR -> CI workflow]
  I --> J[merge to main -> CI]
  J --> K[Actions -> Deploy manual<br/>approval on 'production']
```

| Workflow | Command | Talks to the network? |
|---|---|---|
| Install | `make setup` | npm/bun registry only |
| Run offline | `make offline` | No |
| Run with live instance | `make dev` | Your ServiceNow instance, external AI synthesis if key set |
| Fast checks | `make check` | No |
| Full CI locally | `make ci` | No |
| Production run | `make start` | Same as `make dev` |
| Local PostgreSQL | `make db-up`, then `make dev-pg` | No (docker on your machine) |
| Database tests | `make db-up && make test-pg` | No |
| Verify tables vs instance | `make verify-tables` | Read-only GETs to your instance |

## 3. Checks (what each gate catches)

| Gate | Fails when |
|---|---|
| `make secrets` | an `.env` file is tracked, or a key/password/token pattern is in a tracked file |
| `make typecheck` | TypeScript errors |
| `make fact-check` | the app shows a ServiceNow table that nobody has reviewed, or one marked `rejected`. See [FACT-CHECK.md](FACT-CHECK.md) |
| `make validate-data` | duplicate or malformed tables in the catalog, CSDM 5 indicator tables missing from it, bad hierarchy rows |
| `make smoke` | the production build fails to boot offline, a core endpoint breaks, or an auth-protected endpoint opens up |

## 4. CI/CD

- **`.github/workflows/ci.yml`**: every push to `main` and every PR. Read-only token, no secrets. Runs all
  gates, builds, boots offline, uploads `dist/`. The job summary lists every still-unverified table.
- **`.github/workflows/deploy.yml`**: **manual only** (Actions -> Deploy (manual) -> Run workflow).
  Target: **Azure App Service (Linux, Node 22)**. Re-runs every gate, builds, packages `dist/` with
  locked production `node_modules` (so App Service runs no build), deploys, then polls `/api/health`.
  `artifact-only` builds the zip without deploying. `strict_facts=true` blocks a deploy while any
  table claim is unverified.

### One-time Azure setup

1. Create the App Service: Linux, runtime Node 22 LTS.
2. App Service -> Configuration:
   - Startup command: `node dist/server.cjs`
   - App settings: `NODE_ENV=production`, `WEBSITES_PORT=3000`, `SCM_DO_BUILD_DURING_DEPLOYMENT=false`,
     plus the app's own secrets (`SERVICENOW_*`, `GEMINI_API_KEY`) as Key Vault references.
   - **Sign-in: Microsoft Entra ID.** Follow [ENTRA-ID.md](ENTRA-ID.md): app registration, app
     roles, assignment, consent, then `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `APP_URL`,
     `SESSION_SECRET` (Key Vault reference) and one client credential (user-assigned managed
     identity federated credential preferred, or `ENTRA_CLIENT_SECRET` as a Key Vault reference).
     The deploy workflow applies these when the environment defines `ENTRA_TENANT_ID` and checks
     `authMode` is `entra` afterwards. Demo roles are on by default on staging (the workflow sets
     `DEMO_LOGIN=true` there) and never on production (the workflow refuses it there; see
     ENTRA-ID.md section 6, go-live checklist).
   - Database settings: see section 7 below. Records live in PostgreSQL, so a redeploy no
     longer resets them. Without database settings the app refuses to start in production.
     (`DATA_DIR` only matters with `STORAGE_BACKEND=json`: point it at an Azure Files mount.)
   - `APP_ENV`: `staging` for the test App Service, `production` for go-live. The deploy workflow
     sets it from the chosen tier (Azure OIDC login). Unset on App Service means production, so
     with a publish-profile deploy add `APP_ENV=staging` once by hand on the test App Service,
     otherwise the demo roles do not show (the post-deploy check fails and says so).
3. GitHub -> Settings -> Environments -> `staging` and `production` (same variables, own values;
   staging shows the demo roles by default; add `DEMO_LOGIN=false` on `staging` to hide them;
   never set `DEMO_LOGIN` on `production`):
   - **Required reviewers**: you (every deploy then waits for your approval).
   - Variable `AZURE_WEBAPP_NAME`.
   - Login, pick one:
     - **OIDC (preferred, no stored password)**: secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
       `AZURE_SUBSCRIPTION_ID` from an Entra app registration with a federated credential for
       this repo's `production` environment and the Website Contributor role on the App Service.
     - **Publish profile**: secret `AZURE_WEBAPP_PUBLISH_PROFILE` (downloaded from the App Service).
       The Entra app-settings step needs OIDC login; with a publish profile set them by hand.
   - Entra variables (identifiers and Key Vault URIs, no secret values): `AZURE_RESOURCE_GROUP`,
     `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `APP_URL`, `SESSION_SECRET_KV_URI` and
     `ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID` or `ENTRA_CLIENT_SECRET_KV_URI`; optional `ENTRA_ROLE_MAP`.

## 5. Data refresh

Live CMDB data is not stored in the repo. It is pulled into server memory from the UI
(PDI panel: Connect, Scan, Sync) and is still global to the server (one ServiceNow connection,
not per customer). Enterprise records (users, customers, projects, stories, exceptions, audit
log) are stored in PostgreSQL (section 7). Without a database configured, local development falls
back to `data/enterprise_platform.db.json` (git-ignored; `make clean` deletes it).

## 6. Secrets

- Never commit `.env`. The secret gate and the pre-commit hook block it.
- `.env` was committed in `e8ee2e7` and removed from tracking on this branch. It is still in git
  history, so **rotate those ServiceNow credentials**.

## 7. Database (PostgreSQL)

### How it works

- **Engine**: PostgreSQL 16. Locally `docker-compose.yml`; in production Azure Database for
  PostgreSQL Flexible Server.
- **Schema**: `db/migrations/NNN_*.sql`, forward-only, applied in order and recorded in
  `schema_migrations` with a checksum. Never edit an applied file: add a new one. The app refuses
  to start if the database is behind the newest migration in its build.
- **Tenants**: a tenant is a customer. Every customer-owned table has `tenant_id` and
  row-level security only returns rows whose tenant is in the transaction's scope. No scope = no
  rows. Child records reference their project by `(tenant_id, project_id)`, so a story can never
  point at another customer's project.
- **Who sees what**: admins see every customer. Everyone else sees customers they created and
  customers of projects they manage, created or are a member of (`app_tenants_for_user()`).
  Inside a customer, the existing project checks still apply.
- **Data access layer**: each API request loads the caller's scoped snapshot, the route code
  runs on it and only changed rows are written back in one transaction before the response is
  sent. A write into a tenant outside the scope is refused (HTTP 403); two requests editing the
  same record get HTTP 409 instead of overwriting each other.
- **Roles**: `ci_compass_owner` owns the schema (used by migrations and the import).
  `ci_compass_app` is what the running app uses: DML only, subject to row-level security,
  audit log insert-only. The app's login is granted `ci_compass_app` and nothing else.
- **Limits** (stage 1): every request loads the caller's customers' records, which is fine for
  hundreds to low thousands of records per customer. Hot routes should move to targeted queries
  before data grows past that. Users, access requests, Azure settings and governance review
  decisions are global tables. TOTP secrets sit in `users.doc` (encrypted at rest by Azure, not
  by the app): that is the auth area's to change.

### Settings

| Setting | Value |
|---|---|
| `STORAGE_BACKEND` | `postgres` (default when `DATABASE_URL` or `PGHOST` is set) |
| `PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER` | server, `5432`, `ci_compass`, the login |
| `PGSSLMODE` | `verify-full` on Azure |
| `PG_AUTH` | `entra` on Azure: no password, the app's managed identity gets a token |
| `PG_ENTRA_CLIENT_ID` | only for a user-assigned managed identity |
| `DATABASE_URL` | alternative to the `PG*` settings. If it holds a password, make it a Key Vault reference |
| `DB_MIGRATE_ON_START` | `false` in production (migrate as the admin, below); default `true` |
| `DB_MIGRATION_URL` | optional separate login for migrations |
| `SEED_DEMO_DATA` | `false` in production (default); `true` seeds the fictional demo records into an empty database |
| `PG_APP_ROLE` | role the app runs as, default `ci_compass_app` |
| `PG_SCHEMA` | schema for all tables, default `public`. Lets test and staging share one server |
| `PG_SSL_CA_FILE` / `PGSSLROOTCERT` / `PG_SSL_CA` | CA certificate for a server whose certificate is not from a public CA (on-premises, some clouds). `PG_SSL_CA` is the PEM inline |
| `PG_POOL_MAX` | connections per app instance, default 10. Keep instances x pool under the server's limit |
| `PG_CONNECT_TIMEOUT_MS` / `PG_IDLE_TIMEOUT_MS` | default 10000 / 30000 |
| `PG_STATEMENT_TIMEOUT_MS` | longest a single query may run, default 30000 (0 = no limit) |
| `CI_COMPASS_ASSESSMENT_MODE` | `true` locks every workspace in assessment mode (no ServiceNow writes, full reads). See docs/ASSESSMENT-MODE.md |
| `SCAN_FULL_READ` | `true` reads every row of each table outside assessment mode too (default: sampling caps) |
| `SCAN_MAX_ROWS` | memory ceiling per table for a full read, default 100000. Hitting it makes the evidence pack INCOMPLETE |

Secrets never go in code or in the repo. On App Service, a secret setting is a Key Vault
reference such as `@Microsoft.KeyVault(VaultName=<vault>;SecretName=<secret>)` and the app's
managed identity needs the **Key Vault Secrets User** role on the vault. With `PG_AUTH=entra`
there is no database password to store at all.

### Local

```bash
make db-up        # PostgreSQL 16 on 127.0.0.1:55432 (throwaway local passwords)
make dev-pg       # dev server on it; migrates and seeds the demo records on first start
make test-pg      # API + database tests, incl. cross-tenant attempts
make db-status    # applied / pending migrations
make db-reset     # wipe the local database
```

### Azure, one time

1. Create **Azure Database for PostgreSQL Flexible Server**, version 16, with
   **Microsoft Entra authentication** enabled (keep password auth for the bootstrap admin),
   private access in a VNet and turn on **VNet integration** on the App Service so it can reach it.
2. Create the database: `CREATE DATABASE ci_compass;` (as the server admin).
3. App Service -> Identity: turn on the system-assigned managed identity.
4. As the Entra admin, on the `postgres` database, create a role for that identity (its name is
   the App Service name):
   `select * from pgaadauth_create_principal('<app-service-name>', false, false);`
5. Run the migrations as the server admin from somewhere that can reach the server (App Service
   SSH console after the first deploy, or a VM / Cloud Shell in the VNet). The password is typed
   for this one command and is not stored:
   ```bash
   DB_MIGRATION_URL='postgres://<admin>:<password>@<server>.postgres.database.azure.com:5432/ci_compass?sslmode=verify-full' \
     node dist/db-migrate.cjs
   ```
6. Give the app its role, as the server admin, in `ci_compass`:
   `GRANT ci_compass_app TO "<app-service-name>";`
7. App settings: `STORAGE_BACKEND=postgres`, `PGHOST=<server>.postgres.database.azure.com`,
   `PGDATABASE=ci_compass`, `PGUSER=<app-service-name>`, `PGSSLMODE=verify-full`,
   `PG_AUTH=entra`, `DB_MIGRATE_ON_START=false`, `SEED_DEMO_DATA=false`.
8. GitHub `production` environment: add variable `AZURE_RESOURCE_GROUP` so the deploy checks the
   database settings exist before deploying.

### Any other PostgreSQL

Nothing in the data layer is Azure-specific. Any PostgreSQL 14 or newer works (tested on 16):
on-premises, a VM, AWS RDS / Aurora, Cloud SQL, or docker. Use a password login
(`DATABASE_URL`, `PGPASSWORD`, or a secret store reference) instead of `PG_AUTH=entra` and
`PG_SSL_CA_FILE` if the server's certificate is not from a public CA. The roles and grants are
the same as steps 5 and 6 above, with a normal login: `CREATE ROLE <login> LOGIN PASSWORD '...' IN ROLE ci_compass_app;`

### Each release with a new migration

Run step 5 again **before** deploying (migrations are additive, so the old version keeps
running). The deploy's health check fails if `/api/health/storage` does not show the schema the
build expects.

### Move the old JSON records into PostgreSQL

The JSON store on App Service is `/home/site/wwwroot/data/enterprise_platform.db.json` and each
deploy replaced it, so it may hold only what was entered since the last deploy. Copy it off
first (Kudu or SSH), then import:

```bash
DB_MIGRATION_URL='postgres://<admin>:<password>@<server>...:5432/ci_compass?sslmode=verify-full' \
  node dist/db-import-json.cjs /path/to/enterprise_platform.db.json --dry-run   # check, writes nothing
DB_MIGRATION_URL='...' node dist/db-import-json.cjs /path/to/enterprise_platform.db.json
```

The import is repeatable: matched by id, new rows inserted, changed rows updated, identical rows
left alone, nothing deleted, audit entries only added. Records that cannot be placed in a
customer (for example a story whose project is gone) are skipped and listed. One transaction:
any error writes nothing. Locally: `make db-import FILE=... DRY=1`.

### Backups

Flexible Server takes automatic backups (7 days by default; set 35 for production) with
point-in-time restore. Restore goes to a new server: point `PGHOST` at it.

## 8. Migration readiness (moving between environments)

The infrastructure is not final yet, so everything that depends on it is a setting, not code.
Moving the app means: provision, set the settings, migrate, move the data, check, switch.

### What depends on the infrastructure

| Element | Where it lives now | To move it |
|---|---|---|
| Records (users, customers, projects, stories, audit) | PostgreSQL, settings in section 7 | export/import or pg_dump/pg_restore (below) |
| Schema | `db/migrations`, versioned, with `.down.sql` reversals | `db-migrate` on the new server |
| Secrets (DB password, `SESSION_SECRET`, ServiceNow, AI Provider, Entra) | environment variables only | set them on the new host, ideally as secret-store references (Key Vault, AWS Secrets Manager, etc.) |
| Sessions | signed tokens, key = `SESSION_SECRET` | **set `SESSION_SECRET`** (32+ random characters) everywhere; without it every restart signs everyone out and two instances reject each other's sessions |
| MFA challenges, sign-out list, ServiceNow connection, CMDB snapshot | process memory | nothing to move, but **run one instance** (or sticky sessions) until they move to a shared store |
| Files | none: the app writes no files once PostgreSQL is used | nothing |
| Front end | built into `dist/`, served by the app | nothing |

### Environment profiles

| Profile | Storage | Sign-in | Key settings |
|---|---|---|---|
| Laptop | docker PostgreSQL (`make db-up`, `make dev-pg`) or the JSON file | demo login | defaults |
| **Test, before the infrastructure is ready** | any reachable PostgreSQL, or the JSON file if none | **demo login on by default** for testers | `NODE_ENV=production`, `APP_ENV=staging` (or `test`), `SEED_DEMO_DATA=true`, `SESSION_SECRET`; with no database: `STORAGE_BACKEND=json` (records are lost when the app folder is replaced) |
| Production | PostgreSQL (section 7) | Entra ID | `APP_ENV=production`, `DEMO_LOGIN` unset, `SEED_DEMO_DATA=false`, `DB_MIGRATE_ON_START=false` |

Demo login stays available for testing: it is **on by default** when `APP_ENV` is
`development`, `test` or `staging` and never on when `APP_ENV` is `production` (also the default
on App Service with no `APP_ENV`). Turn it off with `DEMO_LOGIN=false` (or move the environment to
`APP_ENV=production`) before it holds real data or real ServiceNow credentials, because anyone who
can reach the app can then sign in as a demo user.

### Check an environment: `readiness`

```bash
node dist/readiness.cjs      # on the target host (App Service SSH console, VM); or: make readiness
```

It connects the way the app does and reports, without printing secrets:
- storage backend, database reachable, TLS
- schema current
- app login is not superuser or BYPASSRLS and runs as `ci_compass_app`
- row-level security on all 14 customer tables
- no customer rows visible without a tenant scope
- `SESSION_SECRET`, demo login, seeding, Entra and ServiceNow settings

It exits 1 on any error. Run it before switching traffic.

### Move the data to a new server

Pick one:

1. **Portable JSON** (any PostgreSQL to any PostgreSQL, also into a different schema):
   ```bash
   # old server
   DB_MIGRATION_URL='<old admin url>' node dist/db-export-json.cjs /secure/path/export.json
   # new server
   DB_MIGRATION_URL='<new admin url>' node dist/db-migrate.cjs
   DB_MIGRATION_URL='<new admin url>' node dist/db-import-json.cjs /secure/path/export.json --dry-run
   DB_MIGRATION_URL='<new admin url>' node dist/db-import-json.cjs /secure/path/export.json
   ```
   The export holds every tenant's records, including users' 2FA secrets. It is written with
   owner-only file permissions. Treat it like a backup and delete it after the move. The
   import is repeatable, so a second run before the switch only brings over what changed.
2. **pg_dump / pg_restore** (whole schema, same or newer PostgreSQL major version). Tested
   with PostgreSQL 16:
   ```bash
   S="${PG_SCHEMA:-public}"
   pg_dump --format=custom --no-owner --schema="$S" --dbname='<old admin url>' --file=ci_compass.dump
   # New server, as the admin, in the new database. The roles are server-wide and must exist first:
   psql '<new admin url>' <<SQL
   DO \$\$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_compass_owner') THEN CREATE ROLE ci_compass_owner NOLOGIN; END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_compass_app') THEN CREATE ROLE ci_compass_app NOLOGIN; END IF;
   END \$\$;
   GRANT ci_compass_owner TO CURRENT_USER;
   CREATE SCHEMA IF NOT EXISTS "$S";
   GRANT CREATE, USAGE ON SCHEMA "$S" TO ci_compass_owner;
   GRANT USAGE ON SCHEMA "$S" TO ci_compass_app;
   SQL
   pg_restore --no-owner --role=ci_compass_owner --dbname='<new admin url>' ci_compass.dump
   ```
   For a schema other than public, `pg_restore` reports one ignorable error: `CREATE SCHEMA` fails because it
   already exists. Then grant the app login its role (section 7, step 6) and run `readiness`.

Cut-over order:
1. Freeze writes: stop the old app, or tell users.
2. Run a final export/import, or a final dump/restore.
3. Point the settings at the new server.
4. Run `readiness`.
5. Start the app.
6. Keep the old database read-only until you are satisfied.

### Backup and restore

- **Azure Flexible Server**: automatic backups and point-in-time restore. Set retention to 35
  days for production. A restore creates a new server: point `PGHOST` at it and run `readiness`.
- **Any PostgreSQL**: schedule `pg_dump --format=custom` (above) to encrypted storage, plus a
  weekly `db-export-json` copy as an engine-independent fallback. **Test a restore** into a
  scratch database at least once per quarter. A backup that was never restored is a hope, not
  a backup.

### Undo a migration

```bash
DB_MIGRATION_URL='<admin url>' node dist/db-migrate.cjs --status          # see what is applied
DB_MIGRATION_URL='<admin url>' node dist/db-migrate.cjs --down --yes      # revert the newest one
DB_MIGRATION_URL='<admin url>' node dist/db-migrate.cjs --down 001_init --yes   # revert everything after 001_init
```

A revert runs the migration's `.down.sql` and can drop tables and data, so take a backup first.
It refuses to start if any version it would revert has no `.down.sql`. Every new migration must
ship with its `.down.sql`, or say in its header why it cannot be reverted. Then deploy the
matching older build: the app refuses to start on a schema older than it needs.

