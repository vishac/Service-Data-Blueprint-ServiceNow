# Fact-check gate

Goal: the app shows no ServiceNow table, relationship or claim that nobody has checked.

## What it reads

`scripts/lib-tables.ts` imports the data modules directly (no regex) and collects every table name in:
`SERVICENOW_SCAN_CATALOG`, `CSDM5_INDICATOR_TABLES` (src/data/csdmCatalogs.ts) and
`CSDM_5_HIERARCHY_SPEC` (src/data/csdmHierarchyData.ts).

## Registry: `facts/servicenow-tables.json`

```json
"cmdb_ci_sdlc_component": { "status": "verified", "source": "https://www.servicenow.com/docs/... or sys_db_object on devNNNN, 2026-12-05" }
```

| status | meaning | gate |
|---|---|---|
| `verified` | checked against ServiceNow docs or a live instance. `source` is required | pass |
| `unverified` | nobody has checked it yet | warning (`make fact-check-strict` fails) |
| `rejected` | confirmed not to exist / wrong | **fails while the app still shows it** |
| *(missing)* | new table added to the code without review | **fails** |

All 126 current tables start as `unverified`: nothing was marked verified without a source.

## Ways to verify

1. **Docs**: set `verified` with the ServiceNow docs URL as `source`.
2. **Your instance** (read-only): `make verify-tables` prints FOUND / ABSENT per table from
   `sys_db_object`; `npx tsx scripts/verify-tables-against-pdi.ts --apply` records FOUND tables as
   verified. ABSENT tables are only annotated, because a PDI without a plugin (for example
   Goal Framework or SBOM) does not prove the table is invented. A human sets `rejected`.

## Forbidden claims: `facts/forbidden-claims.json`

Phrases known to be false. Any match in `src/` or `server.ts` fails the gate. Each entry needs a source:

```json
[{ "pattern": "regex", "reason": "why it is wrong", "source": "URL or doc" }]
```

It ships empty on purpose: entries go in only with a source.

## Adding a new table to the app

1. Add it to the catalog in code.
2. `npx tsx scripts/fact-check.ts --write-missing` adds it as `unverified`.
3. Verify it (above) and commit the registry change with the code.
