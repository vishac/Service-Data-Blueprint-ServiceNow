// Structural checks on the static reference data the UI presents. No network calls.
import { SERVICENOW_SCAN_CATALOG, CSDM5_INDICATOR_TABLES } from '../src/data/csdmCatalogs.ts';
import { CSDM_5_HIERARCHY_SPEC } from '../src/data/csdmHierarchyData.ts';
import { CSDM_DOMAINS_INFO } from '../src/data/mockCsdmData.ts';
import { MATURITY_BLUEPRINT } from '../src/data/cmdbGovernanceData.ts';

const errors: string[] = [];
const warnings: string[] = [];
const tableName = /^[a-z][a-z0-9_]*$/;

// Catalog: unique names, valid identifiers, required fields, versions consistent with domains.
const seen = new Map<string, number>();
SERVICENOW_SCAN_CATALOG.forEach((t, i) => {
  const at = `SERVICENOW_SCAN_CATALOG[${i}] ${t.name}`;
  seen.set(t.name, (seen.get(t.name) ?? 0) + 1);
  if (!tableName.test(t.name)) errors.push(`${at}: invalid table name`);
  if (!t.label?.trim()) errors.push(`${at}: empty label`);
  if (!t.csdmVersions?.length) errors.push(`${at}: no csdmVersions`);
  if (t.csdmVersions?.includes('csdm4') && !t.csdm4Domain) warnings.push(`${at}: csdm4 table without csdm4Domain`);
  if (t.csdmVersions?.includes('csdm5') && !t.csdm5Domain) warnings.push(`${at}: csdm5 table without csdm5Domain`);
});
for (const [n, c] of seen) if (c > 1) errors.push(`SERVICENOW_SCAN_CATALOG: "${n}" listed ${c} times`);

// Indicator tables must be in the catalog and tagged csdm5.
for (const t of CSDM5_INDICATOR_TABLES) {
  const e = SERVICENOW_SCAN_CATALOG.find((c) => c.name === t);
  if (!e) errors.push(`CSDM5_INDICATOR_TABLES: "${t}" is not in SERVICENOW_SCAN_CATALOG`);
  else if (!e.csdmVersions.includes('csdm5')) errors.push(`CSDM5_INDICATOR_TABLES: "${t}" is not tagged csdm5 in the catalog`);
}

// Hierarchy: valid levels, table names present in catalog.
CSDM_5_HIERARCHY_SPEC.forEach((r, i) => {
  const at = `CSDM_5_HIERARCHY_SPEC[${i}] ${r.entityName}`;
  if (!r.tableNames.length) errors.push(`${at}: no tableNames`);
  for (const t of r.tableNames) {
    if (!tableName.test(t)) errors.push(`${at}: invalid table name "${t}"`);
    if (!seen.has(t)) warnings.push(`${at}: "${t}" not in SERVICENOW_SCAN_CATALOG (the scan will never look for it)`);
  }
});

// Unique ids in other arrays.
const uniq = (label: string, arr: any[], key: string) => {
  const s = new Set<string>();
  arr.forEach((x) => { const k = x?.[key]; if (k == null) return; if (s.has(k)) errors.push(`${label}: duplicate ${key} "${k}"`); s.add(k); });
};
uniq('CSDM_DOMAINS_INFO', CSDM_DOMAINS_INFO as any[], 'id');
uniq('MATURITY_BLUEPRINT', MATURITY_BLUEPRINT as any[], 'id');

console.log(`Data validation: ${SERVICENOW_SCAN_CATALOG.length} catalog tables, ${CSDM_5_HIERARCHY_SPEC.length} hierarchy rows, ${errors.length} error(s), ${warnings.length} warning(s)`);
if (process.env.VERBOSE) warnings.forEach((w) => console.log(`  warn: ${w}`));
else if (warnings.length) console.log('  set VERBOSE=1 to list warnings');
errors.forEach((e) => console.error(`  FAIL: ${e}`));
process.exit(errors.length ? 1 : 0);
