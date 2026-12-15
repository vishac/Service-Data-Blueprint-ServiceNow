# Run and test locally

## Run (offline, no ServiceNow)

```bash
bun install            # or: npm install
npm run lint           # tsc --noEmit
npm run build          # vite build + esbuild server -> dist/
# Start from the repo root (the server serves ./dist relative to the working directory)
DOTENV_CONFIG_PATH=/dev/null DEMO_LOGIN=true NODE_ENV=production PORT=3000 node dist/server.cjs
```

Open http://localhost:3000 and sign in as `admin@ci-compass.local`; the 2FA screen shows an
"(Autofill)" code because `DEMO_LOGIN=true`.

- `DOTENV_CONFIG_PATH=/dev/null` keeps the server from loading `.env`. With PDI credentials in
  `.env`, the server auto-connects to that ServiceNow instance on startup.
- `npm run dev` (tsx + Vite middleware) works too; `make dev` and `make offline` set `DEMO_LOGIN=true`.

### Demo login (`DEMO_LOGIN`)

Demo login lists the seeded accounts (one per role) and shows a live code to anyone who types an
email: an authentication bypass kept for testing until Entra is live. Rules (details and the
go-live checklist in docs/ENTRA-ID.md):

| Condition | Demo login |
|---|---|
| `APP_ENV=production`, unset on App Service, or unknown | **off**, whatever `DEMO_LOGIN` says |
| `DEMO_LOGIN=false` (or `0`/`off`) | off |
| `APP_ENV` development / test / staging, `DEMO_LOGIN` unset or `true` | **on** (default), with banner + audit |
| `APP_ENV` unset locally, `NODE_ENV` not `production` | on (default) |
| `APP_ENV` unset locally, `NODE_ENV=production` | off unless `DEMO_LOGIN=true` |

With neither Entra nor demo login, the server has no sign-in at all (`authMode: "disabled"`).

### Sessions

Sessions slide: 8 hours from the last activity, renewed by `POST /api/v1/auth/session/extend`,
with an absolute cap (`SESSION_ABSOLUTE_MAX_HOURS`, default 12, `0` = none). `tests/session.test.ts`
mocks the clock: idle expiry at 8:00, renewal at 7 h valid to 15 h (cap raised to 48 for that case), renewals capped at 12 h by default, no cap
with `0`, `401 SESSION_EXPIRED` from the API. The API tests check extend and that logout ends every
token of the sign-in.

### Entra ID tests

`tests/entraOidc.test.ts` mints RS256 ID tokens with a throwaway key and mocks the token endpoint,
so it needs no tenant. It covers: valid token, expired, wrong audience, wrong issuer (other tenant,
v1 endpoint, `common`), wrong signature, unknown key, tampered payload, `alg: none` / HS256,
nonce mismatch, wrong `tid`, missing `oid`, missing role, highest role wins, group mapping,
groups overage, unsafe config, PKCE verifier/challenge match, login CSRF (callback without the
browser cookie, forged state, forged cookie), one-shot session handoff, suspended local account
and the managed-identity client assertion. `tests/api.integration.test.ts` also runs the whole
sign-in against the production build with a local HTTPS stand-in for Microsoft's token and key
endpoints (`tests/helpers/mockEntra.ts`), on both the JSON and PostgreSQL backends: user
provisioned and saved, role change on re-sign-in, no-role refusal. The live tenant test plan is in docs/ENTRA-ID.md
section 5.

## Tests

```bash
npm test               # build + unit + API integration tests
npm run test:unit      # pure functions, no server
npm run test:api       # boots dist/server.cjs in a temp dir with no .env, on a random port
npm run test:pg        # PostgreSQL: row-level security, cross-tenant attempts, import, restart
```

### PostgreSQL tests

They need a PostgreSQL 16 login that can create databases and roles, in `TEST_PG_ADMIN_URL`.
Each test gets a fresh database with the real migrations and the app connects as a login that is
only a member of `ci_compass_app`, as in production. Without `TEST_PG_ADMIN_URL` they are
skipped and the API tests use the JSON file backend. With it, the API tests run on PostgreSQL too.

```bash
make db-up && make test-pg     # local docker; sets TEST_PG_ADMIN_URL for you
```

CI runs them against a PostgreSQL service container on every push and PR.

What they prove:

- no tenant scope returns no customer rows; a scope returns only its own tenant, in every table
- inserting, updating, deleting or moving rows into another tenant is refused by the database
- a story cannot reference another customer's project, even with both customers in scope
- per-user scope: admin all, members only their customers, suspended users none
- the app role cannot alter the audit log, create tables, or switch row-level security off
- two requests editing the same record get a conflict, not a silent overwrite
- over HTTP: customer lists, exceptions, scenarios, workspaces and stories of other customers are
  invisible and cannot be changed; records survive a server restart without re-seeding
- the JSON import: dry run writes nothing, a second run changes nothing, orphans are skipped
- production without a database, or with an unmigrated one, refuses to start
- migrations go up, all the way down (`.down.sql`) and up again, inside a custom `PG_SCHEMA`
- export from one schema and import into another gives identical records
- the app runs in a custom schema and the `readiness` check passes there (and fails without `SESSION_SECRET`)

The API tests check:

- anonymous calls to the CMDB, PDI, simulation, AI and WebSocket endpoints are refused;
- viewers cannot write;
- demo login is off in production by default;
- project, sprint and customer input is validated;
- unknown `/api` paths return a JSON 404.

## Known issues not fixed here

See the PR description for the full list. The main ones:

1. **No real sign-in.** Entra ID SSO is not implemented. Sign-in still depends on TOTP enrolment
   alone: an account that was approved but has never enrolled receives its TOTP secret from
   whoever first types its email.
2. **Table scan stops early.** `sys_db_object` is read with `sysparm_limit=150` (`server.ts`), so on
   a real instance any table past the first 150 is reported as missing. Raising the limit also
   multiplies the per-table sync calls and it cannot be tested against a live instance from here.
3. **Unmeasured values shown as 0.** `pdiMapper.ts` sets `cpuUsage`, `latencyMs` and `errorRate` to
   0, so the UI shows "0%" as if it had been measured.
4. **Login does not survive a refresh.** The session token is kept only in memory, so refreshing
   the page signs you out. This was a deliberate choice, made for XSS safety.
