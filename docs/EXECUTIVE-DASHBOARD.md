# Executive Dashboard and runnable scenarios

Status: implemented on `feat/executive-dashboard-runnable-scenarios`. Read-only: nothing here calls or writes to ServiceNow.

## 1. What was wrong before

- **Scenarios were records, not analyses.** A scenario is a row with a title, description, target outcome, table chips,
  priority and a status drop-down (`src/types/enterprise.ts` `CustomerScenarioRecord`). The card only renders those
  fields and the drop-down PATCHes `status` (`CustomersProjectsView.tsx`, scenarios tab). No code ran a scenario.
  "Active" or "Validated" was a label a person picked, not a result.
- **The dashboard answered technical questions.** CMDB Completeness, Correctness, CSDM Alignment and Discovery Coverage
  (`src/services/csdmKpis.ts`) are hygiene ratios. They do not tell a CxO which service is at risk, who is accountable,
  or what to decide.
- **Some figures were misleading:**
  - The scan caps rows per table (`server.ts`, `maxRows`): 2,500 relationships, 200 rows for most ITSM tables, 800 per
    CI class. Orphan counts and incident counts are samples and the UI did not say so.
  - "MI" on the dashboard counts every P1 **and P2** incident (`pdiMapper.ts`, `isMajorIncident`), not just major
    incidents.

## 2. Runnable scenarios

A **Run** button on each scenario opens a result panel. The kind of analysis is worked out from the scenario title
(`src/services/scenarioRunner.ts`, `inferScenarioKind`):

| Kind | What it computes from loaded data |
| --- | --- |
| Outage impact (blast radius) | Business services, applications and infrastructure in the target's dependency path; open P1/P2 incidents, changes and problems in that path; subscribed users and locations |
| Change collision | Open changes on a CI that also has an open incident or problem; high-risk changes; changes with no CI |
| Ownership & audit evidence | CIs behind the service with no owner, support group, cost centre, criticality or discovery source |
| Single points of failure | Shared components with several dependents (existing `computeRealSpofsFromGraph`) |
| Data quality | Orphans, stale CIs, duplicate-name groups, open IRE de-dup tasks |
| Licence compliance | Over-allocated licence records |
| Not runnable | AI governance, SPM, alert storms, KB deflection, CSDM 4/5 debrief: says why and what data is missing |

Each run shows a verdict, a plain-language headline, metrics, evidence records (with **Inspect** to open the CI),
recommended actions and the **limits** of the result (not connected, sampled tables, no incident data, demo data).
If the scenario's primary service is not in the CMDB, the run asks for a target instead of guessing and says that
the missing service is itself a finding. Results are computed in the browser and not saved.

## 3. Executive view

The Executive Dashboard now opens on **Executive view**; **Operator detail** keeps the previous technical page.
Six questions, each with a figure, status, plain answer, source, assumption (if any), evidence records and a drill-down:

1. Which of our important services are at risk right now? (open P1/P2 or high-risk change in their dependency path)
2. If something breaks, can we say which services are hit? (services mapped down to infrastructure)
3. Does every service have someone accountable for it? (owner and support group)
4. Could we evidence our critical services to a regulator today? (DORA Art. 8 style evidence; scope is an assumption)
5. What is poor CMDB data costing us each year? (only from Value & ROI inputs; no inputs, no figure)
6. Are things getting better or worse? (P1/P2 incidents opened per month; CMDB quality has no history yet)

Above them: a **data-trust** banner (not connected, demo-style names, sampled tables) and up to five
**decisions needed**, each with an owner role and a link to the evidence.

## 4. What changes on a real client instance

- The PDI is dominated by demo records (names like `DEMO_...`, `ATF:TEST2`). The banner flags this; on a client
  instance it should disappear and the figures become meaningful.
- Row caps must be lifted or replaced by the Aggregate API for counts before figures go to a board.
- Criticality is usually sparse. Until the client names its critical or important functions, regulatory readiness
  stays "cannot answer".

## 5. Data needed

### Already available in ServiceNow (if the client populates it)

| Data | Table / field | Used for |
| --- | --- | --- |
| Business service catalogue | `cmdb_ci_service_business`, `service_offering` | Population for every question |
| Applications and app services | `cmdb_ci_business_app`, `cmdb_ci_service_auto` | Impact path, accountability |
| Dependencies | `cmdb_rel_ci` (full, not capped), `svc_ci_assoc` | Impact visibility, blast radius |
| Ownership | `owned_by`, `support_group`, `managed_by_group` | Accountability, regulatory evidence |
| Criticality | `busines_criticality` (ServiceNow's spelling) | Which services are "important" |
| Discovery provenance | `discovery_source`, `sys_object_source` | Evidence that assets are kept current |
| Incident history | `incident`: priority, `cmdb_ci`, `business_service`, `opened_at`, `resolved_at` | Risk now, trend |
| Change history | `change_request`: risk, `cmdb_ci`, `start_date`, `end_date` | Collisions, risk now |
| Problems / known errors | `problem` | Collisions |
| Outage records | `cmdb_ci_outage` | Downtime per service (not yet used) |
| Subscribers and locations | `service_subscribe_*`, `cmn_location` | Users affected |
| Cost centres | `cost_center`, `cmn_cost_center` | Cost attribution |
| Third parties | `core_company`, `contract_sla` | Supplier view (not yet used) |

### Needs client input

- The list of **critical or important functions** (DORA) or equivalent regulatory scope and which services support them.
- **Regulatory scope** by legal entity: DORA, NIS2, HIPAA, SOX and so on.
- **Risk appetite and impact tolerances**: maximum tolerable downtime per service, thresholds for "on track".
- **Cost per hour of downtime or revenue per service**, labour rate, clean-up hours, incident volumes (Value & ROI).
- **Named accountable executives** per service where `owned_by` is a technical owner.
- **Read-only service account** with rights to the tables above and approval to scan them in full.
- Any **historical KPI baseline** (for example health scorecard exports) to start a trend.

### Cannot be obtained from ServiceNow or this app

- Revenue or customer loss actually caused by poor CMDB data (needs finance attribution the client must own).
- Proof that CMDB records match reality: only a physical or discovery audit can show correctness.
- A regulator's view of adequacy; the app shows evidence gaps, not compliance.
- CMDB quality trend for the period before the app starts saving readings (unless the client has its own history).

## 6. Follow-ups not in this change

- Save an executive reading after each scan so CMDB quality has a real trend.
- Lift the row caps or use the Aggregate API for counts.
- Let the client upload its critical-function list instead of using criticality as a proxy.
- Store scenario run results with the scenario, if the team wants an audit trail.
