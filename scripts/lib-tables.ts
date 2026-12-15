// Collects every ServiceNow table name the app *claims* exists, straight from the
// data modules (not by regex), so the fact-check gate sees exactly what the UI shows.
import { SERVICENOW_SCAN_CATALOG, CSDM5_INDICATOR_TABLES } from '../src/data/csdmCatalogs.ts';
import { CSDM_5_HIERARCHY_SPEC } from '../src/data/csdmHierarchyData.ts';

export type TableClaim = { name: string; sources: string[] };

export function collectTableClaims(): Map<string, TableClaim> {
  const claims = new Map<string, TableClaim>();
  const add = (name: string, source: string) => {
    const n = name.trim();
    if (!n) return;
    const c = claims.get(n) ?? { name: n, sources: [] };
    if (!c.sources.includes(source)) c.sources.push(source);
    claims.set(n, c);
  };
  for (const t of SERVICENOW_SCAN_CATALOG) add(t.name, 'csdmCatalogs.SERVICENOW_SCAN_CATALOG');
  for (const t of CSDM5_INDICATOR_TABLES) add(t, 'csdmCatalogs.CSDM5_INDICATOR_TABLES');
  for (const row of CSDM_5_HIERARCHY_SPEC) for (const t of row.tableNames) add(t, 'csdmHierarchyData.CSDM_5_HIERARCHY_SPEC');
  return claims;
}
