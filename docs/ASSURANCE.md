# CI Compass assurance

CI Compass is an independent assurance layer, read-only in all assessment paths, over a client's ServiceNow CMDB. It answers,
per business service: can an AI agent safely act on it, could we evidence it to a regulator and
who must fix each gap. Strategy and reasoning: the product-strategy doc (Dec 2026) in the project.

Everything here reads data the app has already loaded: assessment never writes to ServiceNow.

Write mode (owner decisions, 5 Dec 2026): ServiceNow writes stay ON by default for better UX, only in
provisioning, through IRE, behind an admin switch, audit-logged. For a client assessment, put the workspace
in **assessment mode** ([ASSESSMENT-MODE.md](ASSESSMENT-MODE.md)): writes and provisioning are locked off while
it is on. An admin can turn it off with a reason (audited), so an evidence pack is only "complete" when the
mode was on for the whole scan.

## Pages (sidebar > Assurance)

| Page | What it shows | Code |
| --- | --- | --- |
| Executive Assurance | Four headline answers, then the existing executive questions | `ExecutiveDashboard.tsx` |
| AI-Agent Readiness | Pass/fail per service for three agent use cases | `AssuranceViews.tsx` `AgentReadinessView` |
| Regulatory Evidence | DORA Art. 8 / register-style and NIS2 CIR 2024/2690 s.12 checks; server-built, hashed CSV/JSON evidence pack | `RegulatoryEvidenceView`, `src/server/evidencePack.ts` |
| Fix Work & Owners | One fix item per failed check, accountable owner from the CMDB, assign into a project | `FixWorkView` |
| Benchmarks & Trend | Score history per instance and an anonymised cross-instance benchmark | `BenchmarksView` |

The engine is `src/services/assurance.ts` (pure TypeScript, shared by server and UI).

## Rule set `ci-compass-assurance/2`

Checks per service or application: owner, support group, criticality set, mapped to infrastructure,
dependencies owned, updated within 90 days (agents), attested within 365 days (DORA "at least yearly"),
infrastructure discovered, ICT provider named (`vendor`, else `manufacturer`, on business applications).

`/2` changed the DORA yearly review. `/1` read `sys_updated_on`, which moves whenever discovery touches a
record, so it showed updates, not reviews. `/2` reads CI attestation (`attested_date`, `attestation_status`,
from CMDB Data Manager attestation policies) on the service and its infrastructure. Never attested, rejected
or older than 365 days fails. If the instance returned no attestation fields, the check is "not checkable".
Scores are only comparable within one rule set, so `/1` readings drop out of the benchmark.

Agent use cases: incident routing (owner, support group and at least 80% of loaded incidents naming a CI
or service), change risk (criticality, mapping, owned dependencies, fresh), service impact (mapping, fresh).
A use case is ready at 90% of services passing, partly ready from 60%.

All thresholds are CI Compass's stated judgment, not ServiceNow requirements or regulatory thresholds.
A check the data cannot answer is "not checkable", never a guess. Regulatory scope = criticality mission
or business critical until the client confirms its critical or important functions.

The pack does not cover contracts, provider LEIs, exit plans, risk assessments or testing.

## Evidence pack (`ci-compass-evidence/2`)

`GET /api/v1/assurance/evidence-pack?format=json|csv&framework=DORA|NIS2` (any signed-in user). Built on the
server from the data the server read, never in the browser.

- **Provenance per table**: the query path, read time, rows read, the Aggregate API count, row cap, errors.
- **Fail closed**: status `incomplete`, banner "INCOMPLETE - not for submission" and scores withheld when any
  CI or relationship table was capped, errored or could not be counted, when the data is not from a connected
  client instance, when criticality scope is unset, or when the workspace was not in assessment mode for the whole scan.
  Assessment mode (or `SCAN_FULL_READ=true`) makes the scan read every row up to `SCAN_MAX_ROWS`
  (default 100,000 per table). Outside it the scan keeps its fast sampling caps and the pack says so.
- **Integrity**: SHA-256 over the canonical JSON (keys sorted, `integrity` removed). Every issued pack is
  audit-logged as `EVIDENCE_PACK_EXPORTED` with its digest. Check a file with
  `POST /api/v1/assurance/evidence-pack/verify` or offline with `npm run verify-evidence -- <file.json>`
  (`node dist/verify-evidence-pack.cjs` on the server). The JSON is the record; the CSV is a readable copy
  carrying the JSON's digest.
- **Data minimisation**: functions (critical services and applications) carry their sys_id, results and the
  names of failing fields. Supporting CIs are counted in the check details, not listed.

Not yet: the input rows are not kept, so a pack cannot be recomputed from a stored snapshot. Re-running the
recorded queries on the instance at another time gives a different population. Field-level minimisation of
the table reads (`sysparm_fields`) is also still to do.

## Score records

After every scan, sync and offline import (and on "Save a reading now"), the server saves an
`AssuranceScoreRecord`: counts and percentages only, no CI names, ids or owners (tested).
Storage: JSON store, or PostgreSQL table `assurance_scores` (migration 004, insert + select only).
`GET /api/v1/assurance/scores` returns the loaded instance's history and a benchmark in which other
instances are "Peer 1", "Peer 2"; only live instances count and no percentile is shown below 5.
`POST /api/v1/assurance/scores` needs `canManageCmdbAndPdi`.

Before using a benchmark with clients, every contract must allow pooling of anonymised scores.

### Pooling consent (enforced by the app)

- Opt-in per client instance: no consent record means the instance is never pooled. An admin
  records consent on Benchmarks & Trend with the contract reference that allows it
  (`PUT /api/v1/assurance/consent`, role permission `canManageBenchmarkConsent`, audit-logged as
  `BENCHMARK_CONSENT_UPDATED`). Table `benchmark_consent`, migration 005.
- Withdrawing consent takes the instance out of every benchmark at once. Its own trend is kept.
- Give to get: an instance without consent sees no peers.
- Minimum cohort: below 5 consenting live instances no peer score and no percentile is shown.
- What is pooled: latest overall score and reading date per instance. No CI names, owners, ids
  or instance names. Reference, demo and offline-import data are never pooled.
- Nothing is exported from the pool: the score API returns your own history and the anonymised
  benchmark only.
- The contract clause itself is the user's to agree with each client; see the strategy doc for a
  plain-language starting point for their lawyer. This is not legal advice.

## What was cut or demoted (Dec 2026)

- Chaos simulator: removed from the UI (server routes kept, still admin-only).
- Architecture Review (AI) and Brutal AI Debrief: removed from navigation. The route sent a CMDB-derived
  payload to an external AI provider; it now refuses unless `EXTERNAL_AI_ALLOWED=true`.
- Project "Gap Analysis & AI Advisor" is now the AI-Agent Readiness Gate.
- Topology visualizer, CSDM maturity, pipeline board, risk heatmap, upcoming activities: moved to a
  collapsed "Consultant tools" group.
