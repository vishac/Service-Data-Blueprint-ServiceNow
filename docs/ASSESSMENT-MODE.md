# Assessment mode and data sheet

Assessment mode is for a client assessment. It makes this workspace read-only towards ServiceNow. An admin can turn it on and off; turning it off needs a reason, is audit-logged and leaves writes off. The evidence pack only counts as complete when the mode was on for the whole scan.

## What assessment mode does

| | Normal workspace | Assessment mode |
|---|---|---|
| ServiceNow writes (IRE, Table API) | On by default, admin switch | **Off, locked**. `PUT writesEnabled: true` returns 409 `ASSESSMENT_MODE_LOCKED` |
| Provisioning (`/pdi/provision-execute`, `/pdi/provision-preview`) | Allowed with writes on; dry run always | **Refused, dry run included**: 423 `ASSESSMENT_MODE` |
| IRE tools (`/pdi/ire-evaluate`) | Allowed | **Refused**: 423 `ASSESSMENT_MODE` |
| Reading ServiceNow (connect, scan, sync) | Allowed | Allowed |

Enforcement is in three places, so a missing one still leaves the others:

1. `serviceNowWriteGate` refuses the routes in `ASSESSMENT_BLOCKED_ROUTES` before the handler runs. Case and trailing slashes don't get round it.
2. `createServiceNowWriter` re-reads the setting before every request and throws `ServiceNowAssessmentModeError`, dry run included. This stops a run that was already in progress.
3. `applyAssessmentMode` computes the effective setting on every read, so a stored `writesEnabled: true` cannot re-open writes.

A unit test fails if a route in `SERVICENOW_WRITE_ROUTES` is missing from `ASSESSMENT_BLOCKED_ROUTES`.

## Turning it on and off

- **On, per workspace.** Sign in as an admin. In the sidebar, open **ADMIN › Assessment mode** (`#/w/admin_assessment`). Choose **Turn on assessment mode**, then **Lock writes off**. Admins only: the menu entry and the page are hidden from other roles. Audited as `ASSESSMENT_MODE_ENABLED`.
- **How to check it is on.** On that page the badge reads **Assessment mode: writes locked OFF** and the box says "On since <time> UTC". The write switches are greyed out, Provision is disabled in the ServiceNow PDI screen and **ADMIN › Audit Logs** has the `ASSESSMENT_MODE_ENABLED` entry. **ADMIN › Azure & System Settings** shows the same state read-only.
- **On, for the whole deployment.** Set the app setting `CI_COMPASS_ASSESSMENT_MODE=true`. Use this for a deployment that only ever runs assessments, such as a partner's assessment instance. The app shows "set for the whole deployment" and nothing can clear the mode until the setting is removed.
- **Off, in the app (admins).** On **ADMIN › Assessment mode**, choose **Turn off assessment mode**, give a reason (at least 10 characters), then **Turn off (writes stay off)**. The server refuses it without a reason (400 `ASSESSMENT_OFF_REASON_REQUIRED`) and refuses it when the deployment setting is on (409 `ASSESSMENT_MODE_ENV_LOCKED`). Writes cannot be switched on in the same request. Audited as `ASSESSMENT_MODE_CLEARED`, with the reason. Owner decision of 5 Dec 2026.
- **Off, by an operator** (for example when no admin can sign in). Someone with access to the deployment runs:

  ```
  node dist/assessment-mode.cjs off --by "<name>" --reason "<why>"     # on the server
  npm run assessment-mode -- off --by "<name>" --reason "<why>"        # from the repo
  npm run assessment-mode -- status
  ```

  The reason goes into the audit log as `ASSESSMENT_MODE_CLEARED`. **ServiceNow writes stay off** after clearing, whichever way it was cleared. An admin has to switch them on again on purpose.

### Why a reversible switch is still evidence

Before 5 Dec 2026 the mode was one-way in the app. It is not any more, so the claim is no longer "nobody could switch it off". The claim is now: **the evidence pack proves the mode was on for the whole scan, or it says INCOMPLETE.**

- Every switch (on or off, by an admin or the operator script) is stored in `assessmentModeHistory` with time, who and reason and is also in the audit log.
- The pack records `writeControl.scanStartedAt` (the earliest read time of any CMDB or relationship table), `onForWholeScan` and `changesDuringScan`.
- The pack is **INCOMPLETE** if the current on-period started after the scan started, or if the mode was switched at any point after the scan started. To fix it, turn the mode on and rescan.
- A deployment lock (`CI_COMPASS_ASSESSMENT_MODE=true`) cannot be switched in the app, so it counts as on for the whole scan.

What a reviewer should still know: an admin who switches the mode off, writes and switches it back on **before** the next scan leaves a pack that is complete for that later scan. The history and audit log show the switch, but the pack only covers its own scan window.

Outside assessment mode, writes stay on by default (owner decision of 5 Dec 2026, confirmed again on the same day for non-assessment workspaces).

## Data sheet: what CI Compass reads, what leaves, what it writes

This sheet is for a client's security or third-party risk team. It describes the code on `main` at the time of writing. **Known gaps are listed, not hidden.**

### What it reads from the client's ServiceNow (HTTPS, REST, the integration user's rights)

| Endpoint | Purpose | Code |
|---|---|---|
| `GET /api/now/table/sys_properties` (build name/tag only) | Instance version | `server.ts` ~749 |
| `GET /api/now/table/sys_db_object` (CMDB-related table names, label, super class) | Table discovery | `server.ts` ~1616 |
| `GET /api/now/stats/<table>` | Row counts | `server.ts` ~991 |
| `GET /api/now/table/<CMDB table>` with `sysparm_display_value=all` | CI records for the checks | `server.ts` ~1102 |
| `GET /api/now/table/cmdb_rel_ci` | Relationships | `server.ts` (scan) |
| `GET /api/now/table/sys_user_group` (`sys_id`, `name`) | Support groups | `server.ts` ~865 |

Sign-in uses OAuth (`/oauth_token.do`) or basic auth. Credentials come from the operator's settings and are only sent to the configured instance host.

### Known gaps a reviewer should know about

- **Full CI rows are read.** The CMDB table read asks for every field of each row (no `sysparm_fields`) and holds the rows in the server's memory. The roadmap is to read only the fields the checks use, then aggregates only (see `docs/BACKLOG.md`).
- **Outside assessment mode, reads are capped, so results are a sample.** The caps are 400 or 800 CIs per class, 20 rows for tables outside the curated list and 2,500 relationships. In assessment mode (or with `SCAN_FULL_READ=true`) every row is read, up to `SCAN_MAX_ROWS` per table. Table discovery is paged. Each table's coverage is recorded and the evidence pack fails closed on any capped or partial read (see `docs/ASSURANCE.md`).

### What leaves the client instance and where it goes

- CI rows and relationships go to the CI Compass server and are held in its memory. The scan does not write them to storage. The exception is CI inspector edits a user saves (owner, criticality): those are stored per customer (`ci_overrides`, migration 003).
- Score records go to CI Compass storage (JSON file or PostgreSQL). Each holds counts and percentages per check, with no CI names (`assurance_scores`, migration 004).
- Cross-client benchmark: only for instances whose admin gave opt-in consent with a contract reference (migration 005). Fewer than 5 consenting instances means no peer figures.
- Exports (CSV/JSON evidence pack, PDF/XLSX portfolio) go only to the signed-in user who asks for them.
- External AI: off unless an operator sets `EXTERNAL_AI_ALLOWED=true`.

### What it writes to the client's ServiceNow

- **In assessment mode: nothing.** No IRE call (not even `/identifyreconcile/query`) and no Table API create, update or delete.
- Outside assessment mode: only provisioning writes sample CSDM records, through IRE, behind the admin switch. See `docs/SERVICENOW-WRITES.md`.

### Hosting and sub-processors

Not yet provisioned (target: Azure App Service + Azure Database for PostgreSQL, see `docs/RUNBOOK.md`). The region and sub-processor list must be filled in before the first regulated pilot. This sheet does not claim either.
