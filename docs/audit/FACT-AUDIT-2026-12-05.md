# Factual accuracy audit, 2026-12-05

Scope: every ServiceNow, CSDM, statistic, compliance and capability claim the app shows or writes, in `src/`, `server.ts` and `public/assets/aistudio/*.md`. Baseline: the project research doc (`public/assets/aistudio/CMDB_and_CSDM_4_5_Brutal_Topics...md`, its own references re-used) plus fresh checks of ServiceNow docs and Community posts listed at the end.

Verdicts: **Correct** (matches a source), **Wrong** (a source contradicts it), **Invented** (no source exists; made-up figure, name or capability), **Unverified** (plausible but not confirmed; needs a check on a live instance).

Confidence tags: [Certain] verified against a source quoted below; [Likely] strong inference; [Guessing] gap filled without a source.

## A. Security issue found during the audit (not a content claim)

| # | Finding | Evidence | Action |
|---|---|---|---|
| S1 | `.env` holding `SERVICENOW_INSTANCE_URL`, `SERVICENOW_USERNAME`, `SERVICENOW_PASSWORD`, `SERVICENOW_CLIENT_ID` and `SERVICENOW_CLIENT_SECRET` is committed to the repo, although `.gitignore` lists `.env*`. | `git ls-files` lists `.env`. Values not printed here. [Certain] | **Not changed in this PR.** Rotate the PDI password and OAuth secret, then remove the file from tracking (`git rm --cached .env`) in a separate commit. Note that once that commit is pulled, the tracked `.env` is deleted from every clone, so back it up first. The repo is private, which limits but does not remove the exposure. |

## B. Wrong ServiceNow table names (fixed in this PR)

The app queries these tables live, so a wrong name always returns "not found" and the app then reports the feature as missing or unlicensed on a client instance. That is a false finding shown to clients.

| # | Claim in app | Verdict | Source (exact quote / extract) | Fix |
|---|---|---|---|---|
| T1 | `sn_sbom_core` is the SBOM table | Wrong [Certain] | ServiceNow docs, "Components installed with Software Bill of Materials applications", Data Model for SBOM tables: `sn_sbom_doc`, `sn_sbom_component`, `sn_sbom_comp_relationship`, ... No `sn_sbom_core` table. "SBOM Core" is an application name. | Renamed to `sn_sbom_doc` everywhere |
| T2 | `dm_ai_system_digital_asset` is the AI System digital asset table | Wrong [Certain] | Community blog "Understanding the AI inventory data model": Digital Asset tables `alm_ai_system_digital_asset`, `alm_ai_model_digital_asset`, `alm_ai_prompt_digital_asset`, `alm_ai_dataset_digital_asset`. | Renamed to `alm_ai_system_digital_asset`; catalog kind changed from `ci` to `asset` (it is an `alm_` asset table, not a CI) |
| T3 | `sn_gf_target` (Strategic Targets) | Wrong [Certain] | Docs, "Components installed with Goal Framework": `sn_gf_goal`, `sn_gf_core_goal`, `sn_gf_goal_target`, ... No `sn_gf_target`. | Renamed to `sn_gf_goal_target` |
| T4 | `sn_gf_goal_base` is the parent of goals | Wrong [Certain] | Same page; no `sn_gf_goal_base`. Closest base table is `sn_gf_core_goal`. | Renamed to `sn_gf_core_goal` |
| T5 | `cmdb_ci_operational_process` (Operational Process service instance) | Wrong [Certain] | Community, "Service instances introduced with CMDB CI Class Model v1.64.0": Operational Process Instance is `cmdb_ci_operational_process_service_instance`. Confirmed by docs "Service Delivery domain in the CSDM model". | Renamed |
| T6 | Data / Network / Facility Service Instance shown only as `cmdb_ci_service_auto (specialized subclasses)` | Incomplete [Certain] | Docs, Service Delivery domain: extensions of `cmdb_ci_service_auto` are `cmdb_ci_data_service_instance`, `cmdb_ci_network_service_instance`, `cmdb_ci_operational_process_service_instance`, `cmdb_ci_connection_service_instance`, `cmdb_ci_facility_service_instance`. | Hierarchy row now lists the five real tables |
| T7 | Service Instance row lists only discovered + calculated | Incomplete [Certain] | Same doc lists tag-based `cmdb_ci_service_by_tags` and query-based `cmdb_ci_query_based_service` as service instance types. | Added both to the row's text |

Confirmed correct (no change): `cmdb_m2m_business_process_ci` (Community thread "The out of the box table cmdb_m2m_business_process_ci has write permission of nobody"); `sn_align_core_planning_item` (docs, Alignment Planner components: "Planning Item: `sn_align_core_planning_item`"); `cmdb_ci_query_based_service`, `cmdb_ci_service_technical`, `service_offering`, `cmdb_ci_service_discovered`, `cmdb_ci_service_auto` (Service Delivery domain doc); `cmdb_ci_sdlc_component` (Build & Integration doc); `sn_getwell_metric`, `sn_getwell_csdm_score` (Community "CMDB and CSDM Data Foundations dashboard associated components"); `cmdb_ci_appl_ai_application` extends `cmdb_ci_appl` (Community "AI Application and AI Function classes": "This is an extension from cmdb_ci_appl."); `cmdb_ci_function_ai` exists (same thread).

## C. Table facts settled on the owner's PDI (2026-12-05)

Owner ran a read-only `sys_db_object` list view on the PDI and shared a screenshot (Name, Extends table, Application). Results:

| # | Table | PDI result | Verdict on app's claim | Fix |
|---|---|---|---|---|
| C1 | `sn_align_core_product_idea` | Exists, label "Product idea", extends Planning Item, application "Portfolio Planning Core" | App was **correct**; my earlier "likely wrong" was wrong | none |
| C2 | `cmdb_ci_function_ai` | Exists, extends **Virtual Machine Object** (`cmdb_ci_vm_object`), application "Data Foundation Model" | App's parent `cmdb_ci_appl` was **wrong** | Hierarchy parent set to `cmdb_ci_vm_object` |
| C3 | `cmdb_ci_storage_volume` | Exists, extends **Configuration Item** (`cmdb_ci`) | App's parent `cmdb_ci_logical_datacenter` was **wrong** | Parent set to `cmdb_ci` |
| C4 | `cmdb_ci_storage_device` | Exists, extends **Configuration Item** (`cmdb_ci`) | App's parent `cmdb_ci_hardware` was **wrong** | Parent set to `cmdb_ci` (shared row) |
| C5 | `cmdb_dup_task` | Not present | Not a ServiceNow table; real one is `reconcile_duplicate_task` (exists, label "Remediate Duplicate Task", extends Task) | Code already checks both; the dead name is harmless and left for the testing thread |
| C6 | Corrected names from section B | `alm_ai_system_digital_asset` (extends AI Digital Asset), `cmdb_ci_operational_process_service_instance` (extends Service Instance), `sn_gf_core_goal`, `sn_gf_goal_target`, `sn_sbom_doc` (no parent; application "Data Model for SBOM") all exist | Section B fixes **confirmed** | none |

Still not checked: the parent of `sn_gf_goal` (not in the query). The hierarchy row shows `sn_gf_core_goal` as its parent [Likely].

## D. Invented statistics, figures and status claims

| # | Claim (location) | Verdict | Fix |
|---|---|---|---|
| D1 | "currently cause 38% longer P1 MTTR ... reduces change-induced incidents by 40%" (seed charter, `src/server/database.ts`) | Invented [Certain]: no source, attached to a fictional customer | Reworded as a hypothesis to measure, tagged "[Fictional sample charter]" |
| D2 | "caused 42 minutes of lost Peak Retail Checkout availability ... sub-5-minute triage" (seed charter) | Invented [Certain] | Same treatment |
| D3 | Other two seed business cases | Fictional narratives without numbers | Tagged "[Fictional sample charter]" |
| D4 | Crawl/Walk/Run/Fly percentage targets (25%/60%/85%/95% etc.) under the heading "ServiceNow CSDM Implementation Roadmap" (`decisionIntelligence.ts`, Maturity dashboard) | Invented as ServiceNow targets [Certain]: docs "Implementing the CSDM framework in stages" list Foundation, Crawl, Walk, Run, Fly and give no percentage targets | KPI table now states these are the app's own thresholds and that ServiceNow publishes no percentages. Also note: the app omits the **Foundation** stage that ServiceNow defines (not changed; UI thread). |
| D5 | "Zero-hallucination governance evaluation" (Decision Intelligence view) | Unsupported guarantee [Certain]: the evaluator is an external LLM call; the guarantee is only a system-prompt instruction (AI gateway prompt) | Reworded to "grounded ... LLM output, needs human review" |
| D6 | Login page: "built for ... Azure Database for PostgreSQL 16, secured by Microsoft Entra ID SSO" | Wrong [Certain]: `package.json` has no PostgreSQL driver; `src/server/database.ts` persists to a JSON file (`fs.writeFileSync(tmpFile, JSON.stringify(...))`); no Entra token validation code exists (no MSAL / `login.microsoftonline` references) | Reworded to describe the JSON store, the PostgreSQL DDL export and Entra as planned |
| D7 | Standards list: ISO/IEC 27001 & 22301 and NIST AI RMF "Enforced" | Overstated [Certain]: an app cannot enforce an ISO standard; no certification exists | Status changed to "Aligned (not certified)" |
| D8 | "NIST AI RMF / Anti-AI Abdication" | "Anti-AI Abdication" is not a NIST term [Likely] | Renamed "NIST AI RMF (Govern function)" |
| D9 | A2 "Live Shadow IRE Payload Evaluator ... evaluates payloads directly against live PDI CIs" | Overstated [Certain]: `/api/v1/pdi/ire-evaluate` in `server.ts` re-implements identifier-entry matching in Node and then queries `cmdb_ci`; it never calls the ServiceNow IRE engine, ignores lookup rules, priority order and reconciliation | Detail text now says it approximates matching and does not call IRE. The UI label "Live Shadow IRE Evaluator" is unchanged (UI thread). |
| D10 | Provisioner writes "Verified software bill of materials" records into the PDI | Wrong [Certain]: generated sample data | Text changed to "Sample (synthetic)" |
| D11 | CPU %, latency and error-rate shown per CI | Misleading [Certain]: `pdiMapper.ts` hard-sets `cpuUsage: 0`, `latencyMs: 0`, `errorRate: 0`; ServiceNow CMDB holds no such telemetry, so the UI shows "0%" as if measured | **Not changed** (UI thread): show "n/a, no telemetry source" instead of 0% |

## E. Domain vocabulary

| # | Claim | Verdict | Fix |
|---|---|---|---|
| V1 | Glossary: CSDM 5.0 domains include "Sell/Consume and AI Digital Assets" | Wrong [Certain]: docs "CSDM data domains" list Foundation, Ideation & Strategy, Design & Planning, Build & Integration, Service Delivery, Service Consumption, Manage Portfolio. No AI domain. | Corrected |
| V2 | Standards list: CSDM 5.0 coverage "Foundation, Design, Manage Technical Services, Sell/Consume" | Wrong [Certain]: those are CSDM 4 names | Corrected to CSDM 5 names |
| V3 | "ITIL 5" | Correct but informal [Certain]: itsm.tools: "Officially, the framework is called 'ITIL (Version 5).'" | Renamed |
| V4 | Release families Tokyo → Utah → Vancouver → Washington DC → Xanadu → Yokohama → Zurich → Australia → Brazil | Correct [Certain]: ServiceNow docs host "delta-australia-brazil" release notes | none |
| V5 | Life cycle sync stops after Xanadu (`postXanadu` true for Yokohama onward) | Correct [Certain]: CSDM 5 white paper: "no ongoing synchronization will occur after the Xanadu family release" | none |
| V6 | Service Instances have no UI, not in Event Impact Analysis | Correct [Certain]: white paper: "there is NO USER INTERFACE for the creation and management of Service Instances"; "New service instances are not part of Event Impact Analysis" | none |
| V7 | BA to App Service: Consumes::Consumed by in product, Uses::Used by in paper only | Correct [Certain]: ServiceNow employee: "at the CSDM whitepaper level but not yet in the product". Note: the current docs (Service Delivery domain) still say "Business application Consumes::Consumed by Service instance". | none |
| V8 | 3Cs = Completeness, Correctness, Compliance | Correct [Certain]: docs "Overview of CMDB Health": "three Key Performance Indicators (KPIs)" ... "correctness, compliance and completeness" | none |
| V9 | Duplicates resolved by a steward in Duplicate CI Remediator; app never auto-merges | Correct [Certain]: docs "De-duplication tasks": the "Duplicate CI Remediator" is "a wizard-style tool". Consistent with Now Assist for CMDB already shipping the "Manage duplicate CIs" skill; the app does not claim to rebuild it. | none |
| V10 | `busines_criticality` field name | Correct (ServiceNow's own out-of-the-box spelling) [Likely] | none |

## F. Other items for the owner (not changed here)

1. **Fictional customers and people look real.** Seed customers (Global Financial Services Corp, Apex Healthcare Systems, NordGrid Energy Infrastructure, Vanguard Omnichannel Retail Group, Atlas Manufacturing & Global Logistics) and sponsors (for example "David Sterling (Chief Information Officer, GFS)") are invented, with no "sample" label in the UI. "Vanguard" is a real company name. The provisioner also writes "Vanguard Omnichannel Retail Group" as a `core_company` into the PDI. Recommendation: rename them to clearly fictional names and show a "Sample data" badge. Not renamed here because the PDI provisioner matches on these names, so renaming creates duplicate records on an already-seeded PDI. [Certain] that they are invented.
2. **Branding (fixed on owner request, 2026-12-05).** The "Vivicta" name, logo and wordmark were removed from every visible place (logo component, sidebar, login page, page title and meta tags) and replaced by a neutral "CMDB Governance" wordmark. Internal CSS class and token names (`vivicta-*`) and the green palette remain and are left to the redesign PR. The "Vanguard" sample customer is renamed "Northwind" (a standard fictional sample name).
3. **Table discovery truncation.** `server.ts` reads `sys_db_object` with `sysparm_limit=150` over prefixes `cmdb_ci`, `alm_`, `sn_sbom`, etc. A PDI has far more than 150 matching tables, so tables beyond row 150 are reported missing even when they exist. That produces false "unlicensed / missing" findings. Passed to the testing thread. [Likely]
4. **Stale 90-day threshold.** The app uses >90 days as "stale". ServiceNow makes staleness configurable per class ("stale CI rules" in CI Class Manager); 90 days is the app's choice, not a ServiceNow default. The UI text does not claim otherwise. [Certain]

## Sources

- ServiceNow docs, Components installed with Software Bill of Materials applications: https://www.servicenow.com/docs/r/zwMwt0JEh8FTHmrqXNjCAw/TTDlgEgwnkXR70t3TpC3GA
- Community blog, Understanding the AI inventory data model: https://www.servicenow.com/community/cmdb-blog/understanding-the-ai-inventory-data-model-in-servicenow-product/ba-p/3546771
- ServiceNow docs, Components installed with Goal Framework: https://www.servicenow.com/docs/r/yokohama/it-business-management/goal-framework/components-installed-with-goal-framework.html
- ServiceNow docs, Components installed with Alignment Planner Workspace: https://www.servicenow.com/docs/r/zurich/it-business-management/scenario-planning-in-spw/components-installed-with-alignment-planner-workspace.html
- Community, Service instances introduced with CMDB CI Class Model v1.64.0: https://www.servicenow.com/community/common-service-data-model-forum/service-instances-introduced-with-cmdb-ci-class-model-v1-64-0/m-p/3103677
- ServiceNow docs, Service Delivery domain in the CSDM model: https://www.servicenow.com/docs/r/zS6yb8e~gR8BPjeviYdV9g/t6w6O0jNKpKNIBSyO0AISg
- ServiceNow docs, Build & Integration domain: https://www.servicenow.com/docs/r/zS6yb8e~gR8BPjeviYdV9g/YCqfpX~MtvYIe3TI5PRIWA
- ServiceNow docs, CSDM data domains: https://www.servicenow.com/docs/r/q4dSP2Icgr1SFv5wanVXvQ/tV1dNd3E6ku~WzP0Ufqv3w
- ServiceNow docs, Implementing the CSDM framework in stages: https://www.servicenow.com/docs/r/xanadu/servicenow-platform/common-service-data-model-csdm/csdm-implementation-stages.html
- ServiceNow docs, Overview of CMDB Health: https://www.servicenow.com/docs/r/zurich/servicenow-platform/configuration-management-database-cmdb/overview-cmdb-health.html
- ServiceNow docs, De-duplication tasks: https://www.servicenow.com/docs/r/servicenow-platform/configuration-management-database-cmdb/de-duplication-tasks.html
- Community, CMDB and CSDM Data Foundations dashboard associated components: https://www.servicenow.com/community/cmdb-articles/cmdb-and-csdm-data-foundations-dashboard-associated-components/ta-p/3331197
- Community, AI Application and AI Function classes: https://www.servicenow.com/community/cmdb-forum/ai-application-and-ai-function-classes/m-p/3429524
- Community, cmdb_m2m_business_process_ci write permission: https://www.servicenow.com/community/common-service-data-model-forum/the-out-of-the-box-table-cmdb-m2m-business-process-ci-has-write/m-p/2951421
- ServiceNow docs, Brazil release notes (delta Australia to Brazil): https://www.servicenow.com/docs/r/delta-australia-brazil/brazil-australia-servicenowsdk-release-notes.html
- itsm.tools, ITIL (Version 5) explained: https://itsm.tools/itil-version-5-explained/
- CSDM 5 white paper and Community sources: see the References section of `public/assets/aistudio/CMDB_and_CSDM_4_5_Brutal_Topics__Unresolvables__and_AI_Opportunities_59783ab4.md`

## Limitations

- The PDI check in section C was run by the owner in their browser; this sandbox's network policy blocks the PDI host.
- I could not read the Claude Doc version of the research doc from here; I used the copy committed in `public/assets/aistudio/`.
- ~39k lines were scanned by pattern (numbers, percentages, table names, compliance and capability words) plus a read of the narrative-heavy views. Generated narrative text inside long template strings may still hold claims I did not catch.
