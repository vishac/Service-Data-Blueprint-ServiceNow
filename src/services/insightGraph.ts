/**
 * Read-only helpers shared by the scenario runner and the executive dashboard.
 * Everything here works on data the app has already loaded. Nothing writes anywhere.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  PdiConfig,
  PdiOperationalData,
  ServiceNowChange,
  ServiceNowIncident,
} from '../types/csdm';

export const SERVICE_CATEGORIES = new Set(['business_service', 'business_service_offering']);
export const APP_CATEGORIES = new Set([
  'business_application',
  'application_service',
  'technical_service',
  'technical_service_offering',
]);

/** Same scope rule as computeCsdmKpis: live PDI CIs when connected, otherwise everything loaded. */
export function scopeCis(cis: ConfigurationItem[], pdiConfig?: PdiConfig): ConfigurationItem[] {
  const sn = cis.filter((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi');
  return pdiConfig?.connected && sn.length > 0 ? sn : cis;
}

export function isOpenState(state: string | undefined): boolean {
  const s = String(state || '').toLowerCase();
  return !s.includes('closed') && !s.includes('resolved') && !s.includes('cancel') && !s.includes('complete');
}

export const openIncidents = (d?: PdiOperationalData): ServiceNowIncident[] =>
  (d?.incidents ?? []).filter((i) => isOpenState(i.state));
export const openChanges = (d?: PdiOperationalData): ServiceNowChange[] =>
  (d?.changes ?? []).filter((c) => isOpenState(c.state));

export const isHighRiskChange = (c: ServiceNowChange) => /high|very high|critical/i.test(c.risk || '');

const DEMO_PATTERN = /(^|[\s_:\-[(])(demo|test|atf|sample|dummy|example)([\s_:\-\])\d]|$)/i;
/** Heuristic only: names that look like demo or test records (e.g. "DEMO_Active directory", "ATF:TEST2"). */
export const looksLikeDemo = (name: string | undefined) => DEMO_PATTERN.test(String(name || ''));

export const hasText = (v: string | undefined | null) => Boolean(v && String(v).trim() !== '' && v !== 'Unassigned');

export interface Adjacency {
  /** sourceId -> targets ("depends on" direction in cmdb_rel_ci as the app maps it). */
  down: Map<string, string[]>;
  /** targetId -> sources (who depends on this CI). */
  up: Map<string, string[]>;
}

export function buildAdjacency(relationships: CiRelationship[]): Adjacency {
  const down = new Map<string, string[]>();
  const up = new Map<string, string[]>();
  for (const r of relationships) {
    if (!down.has(r.sourceId)) down.set(r.sourceId, []);
    down.get(r.sourceId)!.push(r.targetId);
    if (!up.has(r.targetId)) up.set(r.targetId, []);
    up.get(r.targetId)!.push(r.sourceId);
  }
  return { down, up };
}

/** Breadth-first walk, excluding the root. maxNodes bounds the cost on very large graphs. */
export function walk(rootId: string, edges: Map<string, string[]>, maxNodes = 5000): Set<string> {
  const seen = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0 && seen.size < maxNodes) {
    const cur = queue.shift()!;
    for (const next of edges.get(cur) ?? []) {
      if (next === rootId || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

export interface SampleCoverage {
  table: string;
  label: string;
  loaded: number;
  total: number;
}

/**
 * The PDI scan caps rows per table (server.ts maxRows: 200 for most ITSM tables, 2500 for
 * cmdb_rel_ci). When ServiceNow reports more rows than were loaded, every count built on that
 * table is a sample. This lists those tables so the UI can say so.
 */
export function sampledTables(
  pdiConfig: PdiConfig | undefined,
  operationalData: PdiOperationalData | undefined,
  relationships: CiRelationship[],
): SampleCoverage[] {
  if (!pdiConfig?.connected) return [];
  const byName = new Map((pdiConfig.ingestedTables ?? []).map((t) => [t.name, t]));
  const checks: [string, string, number][] = [
    ['incident', 'Incidents', operationalData?.incidents?.length ?? 0],
    ['change_request', 'Changes', operationalData?.changes?.length ?? 0],
    ['problem', 'Problems', operationalData?.problems?.length ?? 0],
    ['cmdb_rel_ci', 'CI relationships', relationships.length],
    ['em_alert', 'Alerts', operationalData?.alerts?.length ?? 0],
  ];
  const out: SampleCoverage[] = [];
  for (const [table, label, loaded] of checks) {
    const total = byName.get(table)?.recordCount ?? 0;
    if (total > loaded) out.push({ table, label, loaded, total });
  }
  return out;
}

export const pct = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
