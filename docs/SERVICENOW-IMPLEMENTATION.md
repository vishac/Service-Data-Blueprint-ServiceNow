# CI Compass — ServiceNow Implementation Guide

This guide explains how to deploy, configure and operate the **CI Compass** native scoped application (`x_1900530_ci_compa`) directly inside ServiceNow.

---

## 1. Architecture & Compatibility

CI Compass runs natively inside ServiceNow as a Fluent scoped application with zero external Docker containers and zero external PostgreSQL dependencies for single-instance deployment.

- **Application Name & Scope**: `CI Compass` (`x_1900530_ci_compa`, scope ID `8fe9b2db53055f944249f301a0490ea3`, version `1.0.0`)
- **Supported ServiceNow Releases (N-2)**: Yokohama (N-2), Zurich (N-1) and Brazil (Current)
- **Database Engine Compatibility**:
  - **RaptorDB**: Uses `GlideAggregate` exact counts, strict integer/string casting and `sys_id` keyset cursor pagination.
  - **MariaDB / MySQL (Legacy)**: Processes CMDB records in bounded `250`-row keyset batches (`orderBy('sys_id')`, `setLimit(250)`) to avoid offset scans and semaphore/table locks.
- **UI & Workspace Integration**:
  - Inherits each user's ServiceNow Horizon/Polaris profile colors and fonts automatically (`--now-*` CSS tokens).
  - Avoids duplicating out-of-box CMDB Workspace lists and links directly to `/now/cmdb/home` alongside `x_1900530_ci_compa_blueprint`, `x_1900530_ci_compa_audit_run` and **My Actionable CIs**.

---

## 2. Installed Artifacts Inventory

### Roles
| Role | Intended Persona | Capabilities |
| :--- | :--- | :--- |
| `x_1900530_ci_compa.blueprint_admin` | Platform & CMDB Administrators | Administer blueprints, toggle Assessment Mode locks and configure optional AI connection aliases |
| `x_1900530_ci_compa.cmdb_architect` | EA, CSDM & Configuration Managers | Create Service Data Blueprints, run exact `GlideAggregate` audits and review ROI telemetry |
| `x_1900530_ci_compa.data_steward` | CI Owners & Support Group Leads | View **My Actionable CIs**, preview IRE fixes and resolve assigned tasks |

### Tables & Custom Table Licensing Footprint
| Table Name | Parent / Inheritance | Label | Purpose |
| :--- | :--- | :--- | :--- |
| `x_1900530_ci_compa_blueprint` | Extends `sys_metadata` | CI Compass Data Blueprint | Stores CSDM stage, framework family, target CMDB table, encoded condition, rule JSON and last compliance score |
| `x_1900530_ci_compa_audit_run` | Standalone custom table | CI Compass Blueprint Audit Run | Stores immutable audit snapshots (`exact_universe_count`, `evaluated_count`, `compliance_pct`, `blast_radius_score`, `db_profile` and ROI telemetry) |
| `x_1900530_ci_compa_audit_task` | Standalone custom table | CI Compass Data Quality Task | Stores owner-routed remediation tasks (**My Actionable CIs**) with plain-English fix guidance and impact scores |

#### Custom Table Licensing & Entitlement Check
- **Current Table Count**: `3` scoped tables (`x_1900530_ci_compa_blueprint` extending `sys_metadata`, plus two standalone custom tables `x_1900530_ci_compa_audit_run` and `x_1900530_ci_compa_audit_task`).
- **No `task` Inheritance Trigger**: Neither standalone table extends `task`, avoiding *Direct Task Inherited Table* classification that can require App Engine Enterprise entitlements.
- **How to Verify on Your Instance**: Open `ua_custom_table_inventory.list` (billable custom tables) and `ua_exempted_table_inventory.list` (exempt tables) after installing in Sub-Prod to verify entitlement usage against your specific ServiceNow contract.
- **Deferred Reduction Options**: Three schema-reduction paths (zero custom tables via `sys_properties` JSON + exempt Remote Tables / CMDB Data Manager, zero custom tables via `cert_follow_on_task`, or consolidation to one custom table) are tracked in **Admin > Product Backlog** under the `ServiceNow Licensing` theme pending final decision.

### Script Includes (`package_private`)
| Script Include | API Name | Responsibility |
| :--- | :--- | :--- |
| `CicAuditEngine` | `x_1900530_ci_compa.CicAuditEngine` | Runs exact `GlideAggregate` counts, keyset-paginated CMDB audits, active-owner checks and task generation |
| `CicRoiCalculator` | `x_1900530_ci_compa.CicRoiCalculator` | Computes measured MTTR delta (`incident`), emergency change rate (`change_request`) and unused license savings (`alm_license`) |
| `CicIreRemediator` | `x_1900530_ci_compa.CicIreRemediator` | Validates fixes via `sn_cmdb.IdentificationEngine.identifyCI` (dry-run) and writes allowlisted governance fields via `createOrUpdateCI` |
| `CicAiAdapter` | `x_1900530_ci_compa.CicAiAdapter` | Summarizes audit runs using deterministic logic by default, or optional Now Assist / outbound `sys_alias` REST |

### Scripted REST API & UI Endpoints
- **Workspace UI Page**: `/x_1900530_ci_compa_workspace.do` (Application Menu: **CI Compass**)
- **Scripted REST Base Path**: `/api/x_1900530_ci_compa/compass`
  - `GET /blueprints` — Lists active and configured blueprints
  - `POST /audit/run` — Executes `runBlueprintAudit(blueprint_id)`
  - `GET /tasks` — Returns open **My Actionable CIs** assigned to the signed-in user or their support groups
  - `POST /remediate/preview` — Executes non-destructive IRE validation (`identifyCI`)
  - `POST /remediate/apply` — Executes IRE remediation (`createOrUpdateCI`) only when Assessment Mode is unlocked
- **Scheduled Job**: `CI Compass Nightly Blueprint Audit` runs `runAllActiveBlueprints()` daily.

---

## 3. Prerequisites

1. **Administrator Access**: `admin` role on the target Sub-Prod / PDI instance for installation and System Property configuration.
2. **CMDB & IRE**: Core CMDB and Identification and Reconciliation Engine (`sn_cmdb.IdentificationEngine`) active on the instance.
3. **Optional Capabilities**:
   - Software Asset Management (`alm_license`) if measuring unused license savings in `CicRoiCalculator`.
   - ServiceNow Generative AI (`com.glide.cs.genai`) if enabling `now_assist` mode.
   - IntegrationHub Connection & Credential Alias (`sys_alias`) if enabling `outbound_rest` AI summaries.
4. **GitHub Enterprise Server (Option B only)**:
   - Network reachability from your Sub-Prod instance to GHES (configure a MID Server if GHES is behind a private firewall).
   - A GHES credential record (Personal Access Token or OAuth credential) stored in ServiceNow **Connections & Credentials > Credentials**.

---

## 4. Deployment Options

Choose either **Option A** (fastest zero-Git installation for QA and Production) or **Option B** (source-controlled Fluent development via GHES).

### Option A: Click-and-Install Retrieved Update Set XML (Recommended)

Use this path when you want a self-contained installation with zero Git credentials on the instance.

1. Open the **CI Compass** web console and navigate to **ServiceNow Plugin** (or call authenticated endpoint `GET /api/v1/servicenow-plugin/update-set.xml`).
2. Click **Download Update Set XML** to save `x_1900530_ci_compa_update_set.xml` locally.
3. Sign in to ServiceNow as `admin` and navigate to **System Update Sets > Retrieved Update Sets**.
4. Click **Import Update Set from XML** at the bottom of the list and upload `x_1900530_ci_compa_update_set.xml`.
5. Open the imported record named **CI Compass Service Data Blueprint Plugin v1.0.0 (Yokohama / Zurich / Brazil)**.
6. Click **Preview Update Set** and verify there are no preview errors.
7. Click **Commit Update Set** to install all roles, tables, properties, Script Includes, UI Page, REST APIs and default Service Data Blueprint templates.

### Option B: GitHub Enterprise Server (GHES) & ServiceNow Studio Source Control

Use this path to manage Fluent metadata (`servicenow-plugin/`) in source control and automate CI builds.

1. Push this repository to your organization GitHub Enterprise Server instance.
2. Verify CI automation in `.github/workflows/servicenow-fluent-ghes.yml`:
   - Triggers on pushes to `main` touching `servicenow-plugin/**` or via manual `workflow_dispatch`.
   - Runs `npm ci`, `npm run lint` (`tsc --noEmit`), `npm run build` (`now-sdk build`) and uploads `ci-compass-servicenow-fluent-package`.
3. In your Sub-Prod ServiceNow instance, open **System Applications > Studio**.
4. Click **Import From Source Control**.
5. Provide:
   - **URL**: Your GHES repository HTTPS URL
   - **Branch**: Target release branch (for example `main`)
   - **Directory**: `servicenow-plugin`
   - **Credential / MID Server**: Your configured GHES credential and internal MID Server if required
6. Complete the import to register `x_1900530_ci_compa` in Studio.
7. *(CLI alternative)* Developers with `@servicenow/sdk` configured locally can build and install directly from `servicenow-plugin/`:
   - `npm ci`
   - `npm run lint`
   - `npm run build`
   - `npm run deploy`
8. Promote from Sub-Prod to QA and Production using your standard ServiceNow Update Set or Application Repository workflow rather than linking Production directly to Git.

---

## 5. Post-Installation Configuration

### 5.1 Assign Application Roles
Navigate to **User Administration > Users** (or **Groups**) and assign:
- `x_1900530_ci_compa.blueprint_admin` to CMDB administrators
- `x_1900530_ci_compa.cmdb_architect` to CSDM / EA architects and configuration leads
- `x_1900530_ci_compa.data_steward` to CI owners and support group leads

### 5.2 Configure System Properties
Navigate to `sys_properties.list` and filter by `x_1900530_ci_compa`:

| Property | Default | Allowed Values | Purpose |
| :--- | :--- | :--- | :--- |
| `x_1900530_ci_compa.assessment_mode` | `true` | `true`, `false` | Safety lock blocking all CMDB writes until an admin unlocks remediation |
| `x_1900530_ci_compa.db_engine` | `auto` | `auto`, `raptordb`, `mariadb` | Auto-detects `glide.db.rdbms` or locks a specific database batch profile |
| `x_1900530_ci_compa.ai_mode` | `deterministic` | `deterministic`, `now_assist`, `outbound_rest` | Selects on-platform deterministic analytics or optional generative integration |
| `x_1900530_ci_compa.ai_connection_alias` | *(empty)* | `sys_alias` name | Connection alias used strictly when `ai_mode` is `outbound_rest` |

---

## 6. Phased Rollout & Verification

### Phase 1: Read-Only Assessment (`assessment_mode = true`)
Keep `x_1900530_ci_compa.assessment_mode` set to `true` during initial onboarding:

1. Open **CI Compass** from the Application Navigator (or navigate directly to `/x_1900530_ci_compa_workspace.do`).
2. Confirm preloaded **Service Data Blueprint** definitions load in the **Blueprints & Audits** tab.
3. Click **Run Exact Audit** on a blueprint such as Foundation Ownership or Critical Business Services.
4. Confirm the audit banner and `x_1900530_ci_compa_audit_run` record show:
   - Exact universe count matching `GlideAggregate` (`exact_universe_count`)
   - Evaluated count equal to universe count (`evaluated_count`)
   - Compliance percentage, blast radius score and detected `db_profile` (`raptordb` or `mariadb`)
   - Measured MTTR/ROI figures (or `insufficient_data` when `incident`, `change_request` or `alm_license` lacks historical rows)
5. Switch to **My Actionable CIs** and click **IRE Dry-Run** on a generated task.
6. Confirm the response reports `assessment_mode_locked: true` alongside `IdentificationEngine.identifyCI` validation results with zero `cmdb_ci` writes.

### Phase 2: Controlled IRE Remediation (`assessment_mode = false`)
Enable writes only after configuration leads and service owners sign off on Sub-Prod audit outputs:

1. Obtain internal change approval to transition out of Assessment Mode.
2. Update `x_1900530_ci_compa.assessment_mode` to `false` in `sys_properties`.
3. Validate a remediation via `POST /api/x_1900530_ci_compa/compass/remediate/apply` on a non-production CI first.
4. Verify:
   - Only allowlisted governance fields (`owned_by`, `support_group`, `managed_by_group`, `environment`, `cost_center`, `busines_criticality`, `life_cycle_stage`, `life_cycle_stage_status`) are accepted by `CicIreRemediator`.
   - All updates route through `sn_cmdb.IdentificationEngine.createOrUpdateCI('CI Compass', ...)`.
   - The linked `x_1900530_ci_compa_audit_task` transitions cleanly to `resolved`.
5. Confirm the **CI Compass Nightly Blueprint Audit** scheduled job is active under **System Definition > Scheduled Jobs**.

---

## 7. Security Controls & Troubleshooting

### Built-In Guardrails
- **Zero Client-Side Secrets**: All optional outbound REST integrations must use `sys_alias` (`x_1900530_ci_compa.ai_connection_alias`).
- **Table & Field Allowlists**: `CicAuditEngine` restricts `GlideAggregate` and `GlideRecord` scans to CMDB tables (`cmdb_ci*` and `cmdb_rel_ci`), while `CicIreRemediator` restricts writes to eight governance attributes via IRE.
- **No Unapproved Autonomous Changes**: Both `CicIreRemediator` and `CicAiAdapter` enforce human ownership and IRE validation before any CI write occurs.
- **Record ACLs**: Read and write access on `x_1900530_ci_compa_blueprint` and `x_1900530_ci_compa_audit_task` is gated strictly by the three `x_1900530_ci_compa.*` roles.

### Common Issues
- **`HTTP 401` or `HTTP 403` when opening the workspace**: Verify the user has at least one `x_1900530_ci_compa.*` role and session CSRF (`g_ck`) is active.
- **`insufficient_data` displayed for ROI or MTTR**: Verify resolved `incident` records include `calendar_duration` and `cmdb_ci`, or `change_request` records exist. CI Compass never fabricates fallback metrics.
- **Remediation blocked with Assessment Mode error**: `x_1900530_ci_compa.assessment_mode` is still `true`; flip it to `false` only after stakeholder sign-off.
- **Empty workspace UI after Studio source control import**: Run `npm run build` (`now-sdk build`) inside `servicenow-plugin/` so the compiled client bundle is included before installing or publishing.
