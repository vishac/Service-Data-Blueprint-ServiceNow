# ServiceNow writes: IRE path and admin control

## What the app writes to ServiceNow

Inventory of every request from this server to ServiceNow that is not a read (checked 2026-12-05):

| Route | What it writes | How |
|---|---|---|
| `POST /api/v1/pdi/provision-execute` | Sample CSDM services: CIs, CI relationships, plus non-CI records (companies, departments, locations, users, groups, models, SLAs, catalog items, CSDM 5 planning/SBOM/AI asset records, incidents, problems, changes, outages, alerts, de-duplication and certification tasks, knowledge, `svc_ci_assoc`) | CIs and relationships: IRE. Others: Table API |
| `POST /api/v1/pdi/oauth/*`, `/pdi/connect` | Nothing in ServiceNow data. They call `/oauth_token.do` to sign in | Not gated (authentication) |
| `POST /api/v1/governance/remediate-*` | Nothing in ServiceNow (local triage state only; responses say `appliedToServiceNow: false`) | Not gated |
| `PATCH /api/v1/cmdb/cis/:id`, `/pdi/ingest-offline` | Local in-memory CMDB copy only | Not gated |

`tests/serviceNowWrites.test.ts` scans `server.ts` and `src/server/` and fails if a POST/PATCH/PUT/DELETE request to ServiceNow appears anywhere except `src/server/serviceNowWriter.ts` (OAuth token exchange excepted). A new write path therefore has to go through the writer, which enforces the switch.

## The control

ADMIN → Assessment mode → **ServiceNow write control** (admins only). Azure & System Settings shows the state read-only.

| Setting | Default | Effect |
|---|---|---|
| Allow writes to ServiceNow | **On** | Off: the server refuses every write route with HTTP 423 `SERVICENOW_WRITES_DISABLED` and the writer refuses every write request, so a run already in progress stops at its next write. |
| Allow non-CMDB records (Table API) | On | IRE accepts only CI classes. Off = IRE-only writes; non-CI records are skipped and reported. |
| IRE data source | `ServiceNow` (or env `SERVICENOW_IRE_DATA_SOURCE`) | Sent as `sysparm_data_source`. Must be a choice value of `cmdb_ci.discovery_source` on the instance. |

- Read: any signed-in user (`GET /api/v1/admin/servicenow-write-settings`); the PDI connector shows the state next to the upload buttons.
- Change: only the `admin` role (`canManageServiceNowWrites`) via `PUT` with JSON body. Unknown keys and wrong types return 400.
- Every change is written to the audit log as `SERVICENOW_WRITE_SETTINGS_UPDATED` with before/after values.
- If the setting cannot be read, write routes fail closed (503).

Enforcement is in two places: `serviceNowWriteGate` (route level, after authentication and RBAC) and `createServiceNowWriter` (request level, re-reads the setting before every write).

## Assessment mode

A workspace in assessment mode refuses every write and every provisioning route, dry runs included and an admin cannot switch writes back on. See [ASSESSMENT-MODE.md](ASSESSMENT-MODE.md), which also has the data sheet for client security reviews.

## IRE write path

- CI classes listed in `IRE_CI_CLASSES` (`src/server/pdiProvisioner.ts`) are sent to `POST /api/now/identifyreconcile?sysparm_data_source=<setting>` as `{ items: [{ className, values }] }`. IRE decides insert or update with the instance's identification and reconciliation rules. `discovery_source` is dropped from values; the data source parameter sets it.
- Relationships are sent as IRE payloads with both CIs (same identifying values) and `relations: [{ parent: 0, child: 1, type: "Depends on::Used by" }]`. Relationship type names come from the instance's `cmdb_rel_type`.
- IRE errors (for example a class with no identifier rule) are reported per table in the result as skipped, with the IRE error code. Nothing falls back to the Table API.

## Dry run

`POST /api/v1/pdi/provision-execute` with `{ "dryRun": true }` (UI: **2a. Dry run**):

- CIs and relationships go to `/api/now/identifyreconcile/query`, which ServiceNow documents as determining the operation "without committing the operations in the database".
- Table API writes are counted and not sent. Reads still run, so existing records show as matches.
- Allowed while writes are off. No re-scan and no local state change.

## Storage

`ServiceNowWriteSettingsStore` (`src/server/serviceNowWriteSettings.ts`) is a two-method async interface (`get`, `update`). The default implementation uses the app's storage backend:

- PostgreSQL (`DATABASE_URL` set): table `servicenow_write_settings` (migration `002_servicenow_write_settings`), a global table like `users`, one row per app tenant id. Updates go through the request snapshot like every other record; reads query the table directly, so a running provisioning job sees a switch-off made after it started. No row means the default (writes on).
- JSON file (local development): collection `servicenow_write_settings` in `data/enterprise_platform.db.json`.

The app has one tenant id for this setting today; `resolveTenantId(req)` returns `default` and is the one place to change if the switch should become per customer.

## Live test checklist (not yet run against a real instance)

Run these on the PDI before relying on the IRE path:

1. Integration user has `itil` or `asset` (IRE API requirement) plus create rights on the non-CMDB tables.
2. `sys_choice` for `cmdb_ci.discovery_source` contains the configured data source, or set one that does.
3. Identification rules (`cmdb_identifier`) exist for every class in `IRE_CI_CLASSES`. Classes without one are skipped with an IRE error; check the result table.
4. Reconciliation rules: if another source has higher priority for these classes, IRE will not overwrite those attributes. Expected, but check the results.
5. Run **Dry run** first and compare counts with the preview.
6. Run the upload. In ServiceNow check `cmdb_ci` records' `discovery_source`, the IRE processing log for the run and `cmdb_rel_ci`.
7. Switch writes off during a run: the run should stop with HTTP 423 and the UI should say so.
8. Switch non-CMDB records off and run: only IRE requests should appear in the instance's transaction log.
