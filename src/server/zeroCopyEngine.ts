import {
  CsdmVersion,
  PdiIngestedTable,
  PdiModeBenchmarkMetrics,
  PdiScanSummary,
  ServiceNowAlert,
  ServiceNowChange,
  ServiceNowIncident,
  ServiceNowKnowledgeArticle,
  TableReachabilityStatus,
  ZeroCopyBlastRadiusNode,
  ZeroCopyBlastRadiusResult,
  ZeroCopyKpiSnapshot,
  ZeroCopySnapshotResponse,
  ZeroCopyTaskCategory,
  ZeroCopyTaskItem,
} from '../types/csdm';
import { CustomerTableExceptionRecord } from '../types/enterprise';
import {
  detectCsdmFrameworkFromTables,
  getCatalogForVersion,
  SERVICENOW_SCAN_CATALOG,
  TableCatalogEntry,
} from '../data/csdmCatalogs';
import {
  classifyTableDefaults,
  inferModuleForTable,
  mapServiceNowAlert,
  mapServiceNowChange,
  mapServiceNowIncident,
  mapServiceNowKnowledgeArticle,
  ServiceNowRawRecord,
  snDisplay,
  snValue,
} from '../services/pdiMapper';
import { looksLikeEmailOrPhone, scrubPiiText } from '../services/piiMasking';
import { tokenizeUserCorrelationId } from './piiGuard';
import { combineSnQueries, type CompiledScopeFilter } from './scopeFilter';

export interface ZeroCopyFetchMetrics {
  apiCallsCount: number;
  rowsTransferred: number;
  bytesTransferred: number;
}

export type MeteredSnFetcher = {
  getJson: (url: string, timeoutMs?: number, isAggregateStats?: boolean) => Promise<any>;
  getStatsCount: (table: string, encodedQuery?: string) => Promise<number>;
  getStatsCountStrict: (table: string, encodedQuery?: string) => Promise<number>;
  getMetrics: () => ZeroCopyFetchMetrics;
};

const VALID_ZERO_COPY_CATEGORIES = new Set<ZeroCopyTaskCategory>([
  'all',
  'dedup',
  'cert',
  'incidents',
  'unowned',
  'stale',
  'incomplete',
]);

export function normalizeCiSysId(rawId: string): string | null {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/^sn-/i, '')
    .toLowerCase();
  if (/^[a-f0-9]{32}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function validateZeroCopyCategory(raw: unknown): ZeroCopyTaskCategory {
  const s = String(raw || 'all').trim().toLowerCase() as ZeroCopyTaskCategory;
  return VALID_ZERO_COPY_CATEGORIES.has(s) ? s : 'all';
}

export function clampZeroCopyLimit(raw: unknown, defaultLimit = 25, maxLimit = 50): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return defaultLimit;
  return Math.min(maxLimit, Math.max(1, Math.floor(n)));
}

export function clampZeroCopyOffset(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(10000, Math.floor(n));
}

export function sanitizeSearchTerm(raw: unknown): string {
  return String(raw || '')
    .replace(/[\^=\r\n\t<>;"'`\\]/g, ' ')
    .trim()
    .slice(0, 80);
}

export function getStaleCutoffTimestamp(days = 90, nowMs = Date.now()): string {
  return new Date(nowMs - days * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
}

async function runBatched<T, R>(items: T[], batchSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const res = await Promise.all(chunk.map(fn));
    out.push(...res);
  }
  return out;
}

export function createMeteredSnClient(
  baseUrl: string,
  authHeader: string,
  fetchImpl: typeof fetch = fetch,
): MeteredSnClient {
  return new MeteredSnClient(baseUrl, authHeader, fetchImpl);
}

export class MeteredSnClient implements MeteredSnFetcher {
  private apiCallsCount = 0;
  private rowsTransferred = 0;
  private bytesTransferred = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly authHeader: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getJson(url: string, timeoutMs = 12000, isAggregateStats = false): Promise<any> {
    this.apiCallsCount += 1;
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: this.authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    this.bytesTransferred += Buffer.byteLength(text, 'utf8');

    if (response.status === 401 || response.status === 403) {
      throw Object.assign(
        new Error(`Authentication failed (HTTP ${response.status}). Verify ServiceNow permissions or credentials.`),
        { statusCode: response.status },
      );
    }

    if (
      text.toLowerCase().includes('hibernating') ||
      text.toLowerCase().includes('waking up instance') ||
      response.status === 503
    ) {
      throw Object.assign(
        new Error('ServiceNow PDI instance is currently hibernating. Wake it on developer.servicenow.com and retry.'),
        { statusCode: 503 },
      );
    }

    if (!response.ok) {
      throw Object.assign(
        new Error(`ServiceNow API returned HTTP ${response.status}: ${text.slice(0, 180)}`),
        { statusCode: response.status },
      );
    }

    if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
      throw Object.assign(
        new Error('Received HTML instead of JSON from ServiceNow. Instance may require SSO or be hibernating.'),
        { statusCode: 502 },
      );
    }

    const parsed = JSON.parse(text);
    if (!isAggregateStats && Array.isArray(parsed?.result)) {
      this.rowsTransferred += parsed.result.length;
    }
    return parsed;
  }

  async getStatsCountStrict(table: string, encodedQuery?: string): Promise<number> {
    const q = encodedQuery ? `&sysparm_query=${encodeURIComponent(encodedQuery)}` : '';
    const json = await this.getJson(
      `${this.baseUrl}/api/now/stats/${encodeURIComponent(table)}?sysparm_count=true${q}`,
      10000,
      true,
    );
    const val = Number(json?.result?.stats?.count ?? 0);
    return Number.isFinite(val) ? val : 0;
  }

  async getStatsCount(table: string, encodedQuery?: string): Promise<number> {
    try {
      return await this.getStatsCountStrict(table, encodedQuery);
    } catch {
      return 0;
    }
  }

  getMetrics(): ZeroCopyFetchMetrics {
    return {
      apiCallsCount: this.apiCallsCount,
      rowsTransferred: this.rowsTransferred,
      bytesTransferred: this.bytesTransferred,
    };
  }
}

function classifyErrorReachability(err: any): {
  reachability: TableReachabilityStatus;
  httpStatus?: number;
  missingReason: string;
} {
  const code = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
  const msg = String(err?.message || '').toLowerCase();
  if (code === 403 || code === 401 || msg.includes('403') || msg.includes('not authorized')) {
    return {
      reachability: 'acl_restricted',
      httpStatus: code || 403,
      missingReason: 'ACL Restricted: ServiceNow role lacks read permission on this table.',
    };
  }
  if (
    code === 400 ||
    code === 404 ||
    msg.includes('invalid table') ||
    msg.includes('does not exist')
  ) {
    return {
      reachability: 'table_unavailable',
      httpStatus: code || 404,
      missingReason: `Table Unavailable (HTTP ${code || 404}): CSDM/Plugin table not installed on this PDI.`,
    };
  }
  return {
    reachability: 'error',
    httpStatus: code,
    missingReason: err?.message || 'Table query failed.',
  };
}

function mapTableRowsToTasks(
  category: Exclude<ZeroCopyTaskCategory, 'all'>,
  tableName: string,
  rows: ServiceNowRawRecord[],
): ZeroCopyTaskItem[] {
  const out: ZeroCopyTaskItem[] = [];
  for (const rec of rows) {
    const sysId = snValue(rec, 'sys_id');
    const updatedOn = snDisplay(rec, 'sys_updated_on') || undefined;
    if (category === 'dedup') {
      const num = snDisplay(rec, 'number') || (sysId ? `DUP-${sysId.slice(0, 7).toUpperCase()}` : '');
      const ciSysId = snValue(rec, 'cmdb_ci') || undefined;
      const rawShortDesc = scrubPiiText(snDisplay(rec, 'short_description'));
      const ciName = snDisplay(rec, 'cmdb_ci') || rawShortDesc || num;
      out.push({
        id: `zc-dedup-${sysId || num}`,
        category: 'dedup',
        sourceTable: tableName,
        recordNumber: num,
        ciSysId,
        ciName,
        ciClass: snDisplay(rec, 'cmdb_ci.sys_class_name') || snDisplay(rec, 'table') || 'cmdb_ci',
        severity: 'high',
        summary: rawShortDesc || 'Open IRE duplicate CI remediation task',
        recommendedAction: 'Merge in ServiceNow Duplicate CI Remediator',
        state: snDisplay(rec, 'state') || 'Open',
        updatedOn,
      });
    } else if (category === 'cert') {
      const num = snDisplay(rec, 'number') || (sysId ? `CERT-${sysId.slice(0, 7).toUpperCase()}` : '');
      const ciSysId = snValue(rec, 'cmdb_ci') || undefined;
      const rawShortDesc = scrubPiiText(snDisplay(rec, 'short_description'));
      out.push({
        id: `zc-cert-${sysId || num}`,
        category: 'cert',
        sourceTable: tableName,
        recordNumber: num,
        ciSysId,
        ciName: snDisplay(rec, 'cmdb_ci') || rawShortDesc || num,
        ciClass: snDisplay(rec, 'cmdb_ci.sys_class_name') || 'cmdb_ci',
        severity: 'medium',
        summary: rawShortDesc || 'CMDB Data Certification / Attestation task pending',
        recommendedAction: 'Certify CI attributes in ServiceNow',
        state: snDisplay(rec, 'state') || 'Open',
        updatedOn,
      });
    } else if (category === 'incidents') {
      const num = snDisplay(rec, 'number') || (sysId ? `INC-${sysId.slice(0, 7).toUpperCase()}` : '');
      const prio = snDisplay(rec, 'priority') || '3';
      const isHigh = prio.startsWith('1') || prio.startsWith('2');
      const ciSysId = snValue(rec, 'cmdb_ci') || undefined;
      const rawShortDesc = scrubPiiText(snDisplay(rec, 'short_description'));
      out.push({
        id: `zc-inc-${sysId || num}`,
        category: 'incidents',
        sourceTable: tableName,
        recordNumber: num,
        ciSysId,
        ciName: snDisplay(rec, 'cmdb_ci') || snDisplay(rec, 'business_service') || 'Unlinked CI',
        ciClass: 'incident',
        severity: isHigh ? 'critical' : 'high',
        summary: `${num} (${prio}): ${rawShortDesc || 'Open incident'}`,
        recommendedAction: ciSysId ? 'Inspect Live Blast Radius' : 'Link cmdb_ci on Incident',
        state: snDisplay(rec, 'state') || 'Open',
        updatedOn,
      });
    } else {
      const ciName = snDisplay(rec, 'name') || sysId || '(Unnamed CI)';
      const ciClass = snValue(rec, 'sys_class_name') || snDisplay(rec, 'sys_class_name') || 'cmdb_ci';
      const owner = snDisplay(rec, 'owned_by');
      const supportGrp = snDisplay(rec, 'support_group');
      const summary =
        category === 'unowned'
          ? `Missing owned_by (${supportGrp ? `support_group: ${supportGrp}` : 'no support_group'}).`
          : category === 'stale'
            ? `Not updated in >90 days (last updated: ${updatedOn || 'unknown'}).`
            : `Incomplete governance metadata (${!owner ? 'missing owner' : ''}${!owner && !supportGrp ? ', ' : ''}${!supportGrp ? 'missing support_group' : ''}).`;
      out.push({
        id: `zc-${category}-${sysId || ciName}`,
        category,
        sourceTable: tableName,
        ciSysId: sysId || undefined,
        ciName,
        ciClass,
        severity: category === 'unowned' ? 'high' : 'medium',
        summary,
        recommendedAction:
          category === 'unowned'
            ? 'Assign owned_by in ServiceNow'
            : category === 'stale'
              ? 'Verify Discovery / Retire Stale CI'
              : 'Populate Owner & Support Group',
        state: snDisplay(rec, 'operational_status') || 'Operational',
        updatedOn,
      });
    }
  }
  return out;
}

export async function fetchZeroCopyTasks(params: {
  baseUrl: string;
  authHeader: string;
  category?: ZeroCopyTaskCategory;
  limit?: number;
  offset?: number;
  search?: string;
  scopeFilter?: CompiledScopeFilter;
  fetchImpl?: typeof fetch;
}): Promise<{
  tasks: ZeroCopyTaskItem[];
  totalMatching: number;
  category: ZeroCopyTaskCategory;
  limit: number;
  offset: number;
  telemetry: { durationMs: number; apiCallsCount: number; rowsTransferred: number; cachedInMemoryRows: 0 };
}> {
  const startedAt = Date.now();
  const category = validateZeroCopyCategory(params.category);
  const limit = clampZeroCopyLimit(params.limit, 25, 50);
  const offset = clampZeroCopyOffset(params.offset);
  const search = sanitizeSearchTerm(params.search);
  const client = createMeteredSnClient(params.baseUrl, params.authHeader, params.fetchImpl);
  const staleCutoff = getStaleCutoffTimestamp(90);
  const ciScope = params.scopeFilter?.ciEncodedQuery || '';
  const taskScope = params.scopeFilter?.taskEncodedQuery || '';
  const incScope = params.scopeFilter?.incidentEncodedQuery || '';

  const fetchSingleCategory = async (
    cat: Exclude<ZeroCopyTaskCategory, 'all'>,
    catLimit: number,
    catOffset: number,
  ): Promise<{ items: ZeroCopyTaskItem[]; total: number }> => {
    const searchFilterCi = search ? `nameLIKE${search}` : '';
    const searchFilterTask = search ? `short_descriptionLIKE${search}` : '';

    const config: Record<
      Exclude<ZeroCopyTaskCategory, 'all'>,
      { table: string; query: string; fields: string; orderBy: string }
    > = {
      dedup: {
        table: 'reconcile_duplicate_task',
        query: combineSnQueries('state=1', taskScope, searchFilterTask),
        fields: 'sys_id,number,short_description,state,cmdb_ci,cmdb_ci.sys_class_name,table,sys_updated_on',
        orderBy: 'ORDERBYDESCsys_updated_on',
      },
      cert: {
        table: 'cert_task',
        query: combineSnQueries('active=true', taskScope, searchFilterTask),
        fields: 'sys_id,number,short_description,state,cmdb_ci,cmdb_ci.sys_class_name,sys_updated_on',
        orderBy: 'ORDERBYDESCsys_updated_on',
      },
      incidents: {
        table: 'incident',
        query: combineSnQueries('active=true', incScope, searchFilterTask),
        fields: 'sys_id,number,short_description,state,priority,cmdb_ci,business_service,sys_updated_on',
        orderBy: 'ORDERBYpriority^ORDERBYDESCsys_updated_on',
      },
      unowned: {
        table: 'cmdb_ci',
        query: combineSnQueries('owned_byISEMPTY', ciScope, searchFilterCi),
        fields: 'sys_id,name,sys_class_name,owned_by,support_group,operational_status,sys_updated_on',
        orderBy: 'ORDERBYDESCsys_updated_on',
      },
      stale: {
        table: 'cmdb_ci',
        query: combineSnQueries(`sys_updated_on<${staleCutoff}`, ciScope, searchFilterCi),
        fields: 'sys_id,name,sys_class_name,owned_by,support_group,operational_status,sys_updated_on',
        orderBy: 'ORDERBYsys_updated_on',
      },
      incomplete: {
        table: 'cmdb_ci',
        query: combineSnQueries('owned_byISEMPTY^ORsupport_groupISEMPTY', ciScope, searchFilterCi),
        fields: 'sys_id,name,sys_class_name,owned_by,support_group,operational_status,sys_updated_on',
        orderBy: 'ORDERBYDESCsys_updated_on',
      },
    };

    const spec = config[cat];
    const encodedQuery = encodeURIComponent(combineSnQueries(spec.query, spec.orderBy));
    const [total, tableRes] = await Promise.all([
      client.getStatsCount(spec.table, spec.query),
      client
        .getJson(
          `${params.baseUrl}/api/now/table/${spec.table}?sysparm_query=${encodedQuery}&sysparm_fields=${spec.fields}&sysparm_limit=${catLimit}&sysparm_offset=${catOffset}&sysparm_display_value=all`,
          12000,
          false,
        )
        .catch(() => ({ result: [] })),
    ]);
    const rows: ServiceNowRawRecord[] = Array.isArray(tableRes?.result) ? tableRes.result : [];
    return {
      items: mapTableRowsToTasks(cat, spec.table, rows),
      total: Math.max(total, rows.length),
    };
  };

  let tasks: ZeroCopyTaskItem[] = [];
  let totalMatching = 0;

  if (category === 'all') {
    // Pull top slice across primary governance queues in parallel (stateless, small page)
    const perQueue = Math.max(3, Math.ceil(limit / 5));
    const [incRes, dedupRes, certRes, unownedRes, staleRes] = await Promise.all([
      fetchSingleCategory('incidents', perQueue, offset),
      fetchSingleCategory('dedup', perQueue, offset),
      fetchSingleCategory('cert', perQueue, offset),
      fetchSingleCategory('unowned', perQueue, offset),
      fetchSingleCategory('stale', perQueue, offset),
    ]);
    tasks = [
      ...incRes.items,
      ...dedupRes.items,
      ...certRes.items,
      ...unownedRes.items,
      ...staleRes.items,
    ].slice(0, limit);
    totalMatching = incRes.total + dedupRes.total + certRes.total + unownedRes.total + staleRes.total;
  } else {
    const res = await fetchSingleCategory(category, limit, offset);
    tasks = res.items;
    totalMatching = res.total;
  }

  const metrics = client.getMetrics();
  return {
    tasks,
    totalMatching,
    category,
    limit,
    offset,
    telemetry: {
      durationMs: Date.now() - startedAt,
      apiCallsCount: metrics.apiCallsCount,
      rowsTransferred: metrics.rowsTransferred,
      cachedInMemoryRows: 0,
    },
  };
}

export async function fetchZeroCopyBlastRadius(params: {
  baseUrl: string;
  authHeader: string;
  ciIdOrSysId: string;
  customerId?: string;
  fetchImpl?: typeof fetch;
}): Promise<ZeroCopyBlastRadiusResult> {
  const startedAt = Date.now();
  const sysId = normalizeCiSysId(params.ciIdOrSysId);
  if (!sysId) {
    throw Object.assign(new Error('Invalid ServiceNow CI sys_id format (expected 32 hex characters).'), {
      statusCode: 400,
    });
  }

  const client = createMeteredSnClient(params.baseUrl, params.authHeader, params.fetchImpl);

  // 1. Fetch root CI record
  const rootJson = await client.getJson(
    `${params.baseUrl}/api/now/table/cmdb_ci/${sysId}?sysparm_fields=sys_id,name,sys_class_name,owned_by,support_group,busines_criticality,operational_status&sysparm_display_value=all`,
    10000,
    false,
  );
  const rootRec: ServiceNowRawRecord | undefined = rootJson?.result;
  if (!rootRec) {
    throw Object.assign(new Error(`Configuration Item ${sysId} not found in ServiceNow.`), { statusCode: 404 });
  }

  const rootName = scrubPiiText(snDisplay(rootRec, 'name')) || sysId;
  const rootClass = snValue(rootRec, 'sys_class_name') || 'cmdb_ci';
  const rawOwnerId = snValue(rootRec, 'owned_by') || snDisplay(rootRec, 'owned_by');
  const rawOwnerDisp = snDisplay(rootRec, 'owned_by');
  const rootOwner = !rawOwnerId
    ? undefined
    : params.customerId || looksLikeEmailOrPhone(rawOwnerDisp)
      ? tokenizeUserCorrelationId(rawOwnerId, params.customerId || 'global-default')
      : scrubPiiText(rawOwnerDisp) || undefined;
  const rootSupportGroup = snDisplay(rootRec, 'support_group') || undefined;
  const rootCriticality = snDisplay(rootRec, 'busines_criticality') || 'unspecified';

  // 2. Hop 1 relationships (parent = target/root -> downstream, child = target/root -> upstream)
  const relFields = 'sys_id,parent,child,type,parent.sys_class_name,child.sys_class_name';
  const hop1Query = encodeURIComponent(`parent=${sysId}^ORchild=${sysId}`);
  const hop1Json = await client.getJson(
    `${params.baseUrl}/api/now/table/cmdb_rel_ci?sysparm_query=${hop1Query}&sysparm_fields=${relFields}&sysparm_limit=100&sysparm_display_value=all`,
    12000,
    false,
  );
  const hop1Rels: ServiceNowRawRecord[] = Array.isArray(hop1Json?.result) ? hop1Json.result : [];

  const upstreamMap = new Map<string, ZeroCopyBlastRadiusNode>();
  const downstreamMap = new Map<string, ZeroCopyBlastRadiusNode>();
  const hop1UpIds: string[] = [];
  const hop1DownIds: string[] = [];

  for (const rel of hop1Rels) {
    const parentId = snValue(rel, 'parent');
    const childId = snValue(rel, 'child');
    const relType = snDisplay(rel, 'type') || 'Depends on';
    if (childId === sysId && parentId && parentId !== sysId && !upstreamMap.has(parentId)) {
      const pClass = snDisplay(rel, 'parent.sys_class_name') || snValue(rel, 'parent.sys_class_name') || 'cmdb_ci';
      const tier = classifyTableDefaults(pClass, pClass).tier;
      upstreamMap.set(parentId, {
        sysId: parentId,
        id: `sn-${parentId}`,
        name: snDisplay(rel, 'parent') || parentId,
        ciClass: pClass,
        tier,
        relType,
        hop: 1,
      });
      hop1UpIds.push(parentId);
    } else if (parentId === sysId && childId && childId !== sysId && !downstreamMap.has(childId)) {
      const cClass = snDisplay(rel, 'child.sys_class_name') || snValue(rel, 'child.sys_class_name') || 'cmdb_ci';
      const tier = classifyTableDefaults(cClass, cClass).tier;
      downstreamMap.set(childId, {
        sysId: childId,
        id: `sn-${childId}`,
        name: snDisplay(rel, 'child') || childId,
        ciClass: cClass,
        tier,
        relType,
        hop: 1,
      });
      hop1DownIds.push(childId);
    }
  }

  // 3. Hop 2 relationships (if Hop 1 exists, batch up to 25 IDs per direction)
  let maxDepth = hop1UpIds.length > 0 || hop1DownIds.length > 0 ? 1 : 0;
  const hop2Queries: Promise<void>[] = [];
  if (hop1UpIds.length > 0) {
    const upFilter = hop1UpIds.slice(0, 25).join(',');
    hop2Queries.push(
      client
        .getJson(
          `${params.baseUrl}/api/now/table/cmdb_rel_ci?sysparm_query=${encodeURIComponent(`childIN${upFilter}`)}&sysparm_fields=${relFields}&sysparm_limit=100&sysparm_display_value=all`,
          12000,
          false,
        )
        .then((j) => {
          const rows: ServiceNowRawRecord[] = Array.isArray(j?.result) ? j.result : [];
          for (const rel of rows) {
            const parentId = snValue(rel, 'parent');
            if (parentId && parentId !== sysId && !upstreamMap.has(parentId)) {
              const pClass = snDisplay(rel, 'parent.sys_class_name') || 'cmdb_ci';
              upstreamMap.set(parentId, {
                sysId: parentId,
                id: `sn-${parentId}`,
                name: snDisplay(rel, 'parent') || parentId,
                ciClass: pClass,
                tier: classifyTableDefaults(pClass, pClass).tier,
                relType: snDisplay(rel, 'type') || 'Depends on',
                hop: 2,
              });
              maxDepth = 2;
            }
          }
        })
        .catch(() => {}),
    );
  }
  if (hop1DownIds.length > 0) {
    const downFilter = hop1DownIds.slice(0, 25).join(',');
    hop2Queries.push(
      client
        .getJson(
          `${params.baseUrl}/api/now/table/cmdb_rel_ci?sysparm_query=${encodeURIComponent(`parentIN${downFilter}`)}&sysparm_fields=${relFields}&sysparm_limit=100&sysparm_display_value=all`,
          12000,
          false,
        )
        .then((j) => {
          const rows: ServiceNowRawRecord[] = Array.isArray(j?.result) ? j.result : [];
          for (const rel of rows) {
            const childId = snValue(rel, 'child');
            if (childId && childId !== sysId && !downstreamMap.has(childId)) {
              const cClass = snDisplay(rel, 'child.sys_class_name') || 'cmdb_ci';
              downstreamMap.set(childId, {
                sysId: childId,
                id: `sn-${childId}`,
                name: snDisplay(rel, 'child') || childId,
                ciClass: cClass,
                tier: classifyTableDefaults(cClass, cClass).tier,
                relType: snDisplay(rel, 'type') || 'Depends on',
                hop: 2,
              });
              maxDepth = 2;
            }
          }
        })
        .catch(() => {}),
    );
  }

  const allScopeSysIds = Array.from(new Set([sysId, ...hop1UpIds, ...hop1DownIds])).slice(0, 40);
  const scopeInList = allScopeSysIds.join(',');

  // 4. Correlate live open Incidents, Changes, Alerts & KB in parallel
  const [incJson, chgJson, altJson, kbJson] = await Promise.all([
    client
      .getJson(
        `${params.baseUrl}/api/now/table/incident?sysparm_query=${encodeURIComponent(`active=true^cmdb_ciIN${scopeInList}`)}&sysparm_limit=25&sysparm_display_value=all`,
        10000,
        false,
      )
      .catch(() => ({ result: [] })),
    client
      .getJson(
        `${params.baseUrl}/api/now/table/change_request?sysparm_query=${encodeURIComponent(`active=true^cmdb_ciIN${scopeInList}`)}&sysparm_limit=25&sysparm_display_value=all`,
        10000,
        false,
      )
      .catch(() => ({ result: [] })),
    client
      .getJson(
        `${params.baseUrl}/api/now/table/em_alert?sysparm_query=${encodeURIComponent(`state!=Closed^cmdb_ciIN${scopeInList}`)}&sysparm_limit=25&sysparm_display_value=all`,
        10000,
        false,
      )
      .catch(() => ({ result: [] })),
    client
      .getJson(
        `${params.baseUrl}/api/now/table/kb_knowledge?sysparm_query=${encodeURIComponent(`cmdb_ciIN${scopeInList}`)}&sysparm_limit=15&sysparm_display_value=all`,
        10000,
        false,
      )
      .catch(() => ({ result: [] })),
    ...hop2Queries,
  ]);

  const activeIncidents: ServiceNowIncident[] = (Array.isArray(incJson?.result) ? incJson.result : [])
    .map(mapServiceNowIncident)
    .filter((x: ServiceNowIncident | null): x is ServiceNowIncident => x !== null);
  const scheduledChanges: ServiceNowChange[] = (Array.isArray(chgJson?.result) ? chgJson.result : [])
    .map(mapServiceNowChange)
    .filter((x: ServiceNowChange | null): x is ServiceNowChange => x !== null);
  const openAlerts: ServiceNowAlert[] = (Array.isArray(altJson?.result) ? altJson.result : [])
    .map(mapServiceNowAlert)
    .filter((x: ServiceNowAlert | null): x is ServiceNowAlert => x !== null);
  const knowledgeArticles: ServiceNowKnowledgeArticle[] = (Array.isArray(kbJson?.result) ? kbJson.result : [])
    .map(mapServiceNowKnowledgeArticle)
    .filter((x: ServiceNowKnowledgeArticle | null): x is ServiceNowKnowledgeArticle => x !== null);

  const upstreamCis = Array.from(upstreamMap.values());
  const downstreamCis = Array.from(downstreamMap.values());
  const recommendedActions: string[] = [];
  if (activeIncidents.length > 0) {
    recommendedActions.push(
      `Correlate ${activeIncidents.length} live incident(s) on 2-hop blast path (${activeIncidents.map((i) => i.number).slice(0, 4).join(', ')}).`,
    );
  }
  if (scheduledChanges.length > 0) {
    recommendedActions.push(
      `Review ${scheduledChanges.length} active Change Request(s) affecting upstream/downstream chain.`,
    );
  }
  if (openAlerts.length > 0) {
    recommendedActions.push(`Triage ${openAlerts.length} open ITOM Event alert(s) linked to blast scope.`);
  }
  if (!rootOwner || !rootSupportGroup) {
    recommendedActions.push(
      `Remediate missing ${!rootOwner ? 'owned_by' : 'support_group'} on ${rootName} in ServiceNow.`,
    );
  }
  if (upstreamCis.length === 0 && downstreamCis.length === 0) {
    recommendedActions.push(`No cmdb_rel_ci edges found for ${rootName}. Run Service Mapping or Discovery.`);
  }

  const metrics = client.getMetrics();
  return {
    rootCiSysId: sysId,
    rootCiId: `sn-${sysId}`,
    rootCiName: rootName,
    ciClass: rootClass,
    criticality: rootCriticality,
    owner: rootOwner,
    supportGroup: rootSupportGroup,
    affectedCisCount: 1 + upstreamCis.length + downstreamCis.length,
    maxCascadeDepth: maxDepth,
    upstreamCis,
    downstreamCis,
    activeIncidents,
    openAlerts,
    scheduledChanges,
    knowledgeArticles,
    recommendedActions,
    telemetry: {
      durationMs: Date.now() - startedAt,
      apiCallsCount: metrics.apiCallsCount,
      rowsTransferred: metrics.rowsTransferred,
      cachedInMemoryRows: 0,
    },
  };
}

export async function previewZeroCopyScopeCounts(params: {
  baseUrl: string;
  authHeader: string;
  scopeFilter?: CompiledScopeFilter;
  fetchImpl?: typeof fetch;
}): Promise<{
  totalCis: number;
  totalRelationships: number;
  openIncidents: number;
  scopeLabel: string;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const client = createMeteredSnClient(params.baseUrl, params.authHeader, params.fetchImpl);
  const ciScope = params.scopeFilter?.ciEncodedQuery || '';
  const relScope = params.scopeFilter?.relEncodedQuery || '';
  const incScope = params.scopeFilter?.incidentEncodedQuery || '';
  const [totalCis, totalRelationships, openIncidents] = await Promise.all([
    client.getStatsCount('cmdb_ci', ciScope || undefined),
    client.getStatsCount('cmdb_rel_ci', relScope || undefined),
    client.getStatsCount('incident', combineSnQueries('active=true', incScope)),
  ]);
  return {
    totalCis,
    totalRelationships,
    openIncidents,
    scopeLabel: params.scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
    durationMs: Date.now() - startedAt,
  };
}

export async function runStatelessZeroCopyAssessment(params: {
  baseUrl: string;
  authHeader: string;
  version: string;
  buildTag?: string;
  csdmConfirmation?: {
    confirmedVersion: CsdmVersion;
    confirmedBy?: string;
    confirmedAt?: string;
  };
  tableExceptions?: CustomerTableExceptionRecord[];
  scopeFilter?: CompiledScopeFilter;
  fetchImpl?: typeof fetch;
}): Promise<ZeroCopySnapshotResponse> {
  const startedAt = Date.now();
  const nowTimestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const client = createMeteredSnClient(params.baseUrl, params.authHeader, params.fetchImpl);
  const staleCutoff = getStaleCutoffTimestamp(90);
  const ciScope = params.scopeFilter?.ciEncodedQuery || '';
  const relScope = params.scopeFilter?.relEncodedQuery || '';
  const taskScope = params.scopeFilter?.taskEncodedQuery || '';
  const incScope = params.scopeFilter?.incidentEncodedQuery || '';
  const ciGroupQuery = ciScope ? `&sysparm_query=${encodeURIComponent(ciScope)}` : '';
  const ciPickerQuery = encodeURIComponent(combineSnQueries(ciScope, 'ORDERBYDESCsys_updated_on'));

  // 1. Discover populated CI classes via single grouped stats call + pull scoped aggregates in parallel
  const [
    ciClassGroupsRes,
    discSourceGroupsRes,
    totalCis,
    totalRelationships,
    completeCisCount,
    missingOwnerCount,
    inactiveOwnerCount,
    missingSupportGroupCount,
    missingManagedByGroupCount,
    staleOver90dCount,
    lifeCyclePopulatedCount,
    discoveryPopulatedCount,
    openDedupTasksCount,
    openCertTasksCount,
    openIncidentsCount,
    openMajorIncidentsCount,
    openProblemsCount,
    openChangesCount,
    openAlertsCount,
    knowledgeArticlesCount,
    locationsCount,
    subscribersLocCount,
    subscribersDeptCount,
    assetsCount,
    softwareInstallsCount,
    licensesCount,
    ciPickerRes,
  ] = await Promise.all([
    client
      .getJson(
        `${params.baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true&sysparm_group_by=sys_class_name${ciGroupQuery}`,
        12000,
        true,
      )
      .catch(() => null),
    client
      .getJson(
        `${params.baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true&sysparm_group_by=discovery_source${ciGroupQuery}`,
        12000,
        true,
      )
      .catch(() => null),
    client.getStatsCount('cmdb_ci', ciScope || undefined),
    client.getStatsCount('cmdb_rel_ci', relScope || undefined),
    client.getStatsCount(
      'cmdb_ci',
      combineSnQueries(ciScope, 'owned_byISNOTEMPTY^support_groupISNOTEMPTY^NQowned_byISNOTEMPTY^cost_centerISNOTEMPTY'),
    ),
    client.getStatsCount('cmdb_ci', combineSnQueries('owned_byISEMPTY', ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries('owned_byISNOTEMPTY^owned_by.active=false', ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries('support_groupISEMPTY', ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries('managed_by_groupISEMPTY', ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries(`sys_updated_on<${staleCutoff}`, ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries('life_cycle_stageISNOTEMPTY', ciScope)),
    client.getStatsCount('cmdb_ci', combineSnQueries('discovery_sourceISNOTEMPTY', ciScope)),
    client.getStatsCount('reconcile_duplicate_task', combineSnQueries('state=1', taskScope)),
    client.getStatsCount('cert_task', combineSnQueries('active=true', taskScope)),
    client.getStatsCount('incident', combineSnQueries('active=true', incScope)),
    client.getStatsCount('incident', combineSnQueries('active=true^priorityIN1,2', incScope)),
    client.getStatsCount('problem', combineSnQueries('active=true', taskScope)),
    client.getStatsCount('change_request', combineSnQueries('active=true', taskScope)),
    client.getStatsCount('em_alert', combineSnQueries('state!=Closed', taskScope)),
    client.getStatsCount('kb_knowledge'),
    client.getStatsCount('cmn_location'),
    client.getStatsCount('service_subscribe_location'),
    client.getStatsCount('service_subscribe_department'),
    client.getStatsCount('alm_asset'),
    client.getStatsCount('cmdb_sam_sw_install'),
    client.getStatsCount('alm_license'),
    client
      .getJson(
        `${params.baseUrl}/api/now/table/cmdb_ci?sysparm_query=${ciPickerQuery}&sysparm_fields=sys_id,name,sys_class_name&sysparm_limit=25&sysparm_display_value=all`,
        10000,
        false,
      )
      .catch(() => ({ result: [] })),
  ]);

  // Build map of populated CI class counts from grouped stats
  const ciClassCounts = new Map<string, { count: number; label: string }>();
  const ciGroups: any[] = Array.isArray(ciClassGroupsRes?.result) ? ciClassGroupsRes.result : [];
  for (const grp of ciGroups) {
    const count = Number(grp?.stats?.count ?? 0);
    const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
    const clsName = String(gb?.value || '').trim();
    const clsLabel = String(gb?.display_value || clsName).trim();
    if (clsName && count > 0) {
      ciClassCounts.set(clsName, { count, label: clsLabel });
    }
  }

  const catalogMap = new Map<string, TableCatalogEntry>();
  for (const entry of SERVICENOW_SCAN_CATALOG) {
    catalogMap.set(entry.name, entry);
  }
  for (const [clsName, meta] of ciClassCounts.entries()) {
    if (!catalogMap.has(clsName)) {
      catalogMap.set(clsName, {
        name: clsName,
        label: meta.label || clsName,
        module: inferModuleForTable(clsName),
        kind: 'ci',
        csdmVersions: ['csdm4', 'csdm5'],
        csdmStage: 'crawl',
        csdm4Domain: 'Operate',
        csdm5Domain: 'Operate',
      });
    }
  }

  // 2. Count-only table reachability probe across catalog (0 full rows transferred!)
  const catalogEntries = Array.from(catalogMap.values());
  const ingestedTables: PdiIngestedTable[] = await runBatched(catalogEntries, 12, async (meta) => {
    const precomputed = ciClassCounts.get(meta.name);
    if (precomputed) {
      return {
        name: meta.name,
        label: meta.label,
        module: meta.module,
        recordCount: precomputed.count,
        status: 'synced',
        reachability: 'reachable_populated',
        httpStatus: 200,
        csdmVersions: meta.csdmVersions,
        csdmStage: meta.csdmStage,
        csdm4Domain: meta.csdm4Domain,
        csdm5Domain: meta.csdm5Domain,
        lastUpdated: nowTimestamp,
        coverage: {
          table: meta.name,
          query: 'stats:sys_class_name-grouped',
          readAt: nowTimestamp,
          rowsRead: 0,
          totalCount: precomputed.count,
          countSource: 'stats',
          rowCap: 0,
          capped: false,
          fullRead: false,
          complete: false,
        },
      };
    }

    try {
      const cnt = await client.getStatsCountStrict(meta.name);
      return {
        name: meta.name,
        label: meta.label,
        module: meta.module,
        recordCount: cnt,
        status: 'synced',
        reachability: cnt > 0 ? 'reachable_populated' : 'reachable_empty',
        httpStatus: 200,
        csdmVersions: meta.csdmVersions,
        csdmStage: meta.csdmStage,
        csdm4Domain: meta.csdm4Domain,
        csdm5Domain: meta.csdm5Domain,
        lastUpdated: nowTimestamp,
        coverage: {
          table: meta.name,
          query: 'stats:count-only',
          readAt: nowTimestamp,
          rowsRead: 0,
          totalCount: cnt,
          countSource: 'stats',
          rowCap: 0,
          capped: false,
          fullRead: false,
          complete: false,
        },
      };
    } catch (statsErr: any) {
      // Fallback 1-row sys_id-only probe when stats endpoint rejects view/table
      try {
        const probeJson = await client.getJson(
          `${params.baseUrl}/api/now/table/${encodeURIComponent(meta.name)}?sysparm_limit=1&sysparm_fields=sys_id`,
          10000,
          true,
        );
        const rows = Array.isArray(probeJson?.result) ? probeJson.result : [];
        return {
          name: meta.name,
          label: meta.label,
          module: meta.module,
          recordCount: rows.length,
          status: 'synced',
          reachability: rows.length > 0 ? 'reachable_populated' : 'reachable_empty',
          httpStatus: 200,
          csdmVersions: meta.csdmVersions,
          csdmStage: meta.csdmStage,
          csdm4Domain: meta.csdm4Domain,
          csdm5Domain: meta.csdm5Domain,
          lastUpdated: nowTimestamp,
          coverage: {
            table: meta.name,
            query: 'probe:sys_id-only',
            readAt: nowTimestamp,
            rowsRead: 0,
            totalCount: null,
            countSource: 'probe',
            rowCap: 0,
            capped: false,
            fullRead: false,
            complete: false,
          },
        };
      } catch (probeErr: any) {
        const info = classifyErrorReachability(probeErr || statsErr);
        return {
          name: meta.name,
          label: meta.label,
          module: meta.module,
          recordCount: 0,
          status: 'error',
          reachability: info.reachability,
          httpStatus: info.httpStatus,
          csdmVersions: meta.csdmVersions,
          csdmStage: meta.csdmStage,
          csdm4Domain: meta.csdm4Domain,
          csdm5Domain: meta.csdm5Domain,
          missingReason: info.missingReason,
          lastUpdated: nowTimestamp,
          errorMessage: info.missingReason,
        };
      }
    }
  });

  // 3. Pull initial page of actionable tasks (stateless top 25, scoped)
  const initialTasksRes = await fetchZeroCopyTasks({
    baseUrl: params.baseUrl,
    authHeader: params.authHeader,
    category: 'all',
    limit: 25,
    offset: 0,
    scopeFilter: params.scopeFilter,
    fetchImpl: params.fetchImpl,
  });

  // Account for the initial tasks call in benchmark totals
  const baseMetrics = client.getMetrics();
  const totalApiCalls = baseMetrics.apiCallsCount + initialTasksRes.telemetry.apiCallsCount;
  const totalRowsTransferred = baseMetrics.rowsTransferred + initialTasksRes.telemetry.rowsTransferred;
  const approxPayloadKb = Math.round((baseMetrics.bytesTransferred / 1024) * 10) / 10;

  // Discovery sources breakdown
  const discoverySources: { source: string; count: number }[] = [];
  const discGroups: any[] = Array.isArray(discSourceGroupsRes?.result) ? discSourceGroupsRes.result : [];
  for (const grp of discGroups) {
    const count = Number(grp?.stats?.count ?? 0);
    const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
    const src = String(gb?.display_value || gb?.value || '').trim() || '(empty)';
    if (count > 0) discoverySources.push({ source: src, count });
  }
  discoverySources.sort((a, b) => b.count - a.count);

  const frameworkDetection = detectCsdmFrameworkFromTables(ingestedTables, params.csdmConfirmation);
  const activeCsdmVersion: CsdmVersion =
    frameworkDetection.confirmedVersion || frameworkDetection.detectedVersion || 'csdm5';

  // Reachability dual scoring (raw vs exception-adjusted)
  const tableExceptions = params.tableExceptions || [];
  const approvedExceptions = tableExceptions.filter(
    (ex) =>
      ex.status === 'approved' &&
      (ex.csdmVersion === 'both' || ex.csdmVersion === activeCsdmVersion),
  );
  const exemptedSet = new Set(approvedExceptions.map((ex) => ex.tableName));
  const activeCatalog = getCatalogForVersion(activeCsdmVersion);
  const ingestedByName = new Map(ingestedTables.map((t) => [t.name, t]));
  let catalogReachableCount = 0;
  let catalogExemptedMissingCount = 0;
  for (const entry of activeCatalog) {
    const rec = ingestedByName.get(entry.name);
    const isReachable =
      rec &&
      (rec.reachability === 'reachable_populated' ||
        rec.reachability === 'reachable_empty' ||
        rec.status === 'synced');
    if (isReachable) catalogReachableCount++;
    else if (exemptedSet.has(entry.name)) catalogExemptedMissingCount++;
  }
  const catalogTotalCount = activeCatalog.length;
  const tableReachabilityRawPercent = Math.round((catalogReachableCount / Math.max(1, catalogTotalCount)) * 1000) / 10;
  const adjustedDenom = Math.max(1, catalogTotalCount - catalogExemptedMissingCount);
  const tableReachabilityAdjustedPercent = Math.min(
    100,
    Math.round((catalogReachableCount / adjustedDenom) * 1000) / 10,
  );

  const completenessPercent =
    totalCis > 0 ? Math.round((completeCisCount / totalCis) * 1000) / 10 : 0;
  const lifeCycleCoveragePercent =
    totalCis > 0 ? Math.round((lifeCyclePopulatedCount / totalCis) * 1000) / 10 : 0;
  const discoveryCoveragePercent =
    totalCis > 0 ? Math.round((discoveryPopulatedCount / totalCis) * 1000) / 10 : 0;

  const ciPickerRows: ServiceNowRawRecord[] = Array.isArray(ciPickerRes?.result) ? ciPickerRes.result : [];
  const ciSearchOptions = ciPickerRows
    .map((r) => {
      const sysId = snValue(r, 'sys_id');
      const name = snDisplay(r, 'name');
      const ciClass = snValue(r, 'sys_class_name') || 'cmdb_ci';
      if (!sysId || !name) return null;
      return {
        sysId,
        id: `sn-${sysId}`,
        name,
        ciClass,
        tier: classifyTableDefaults(ciClass, ciClass).tier,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const durationMs = Date.now() - startedAt;
  const incompleteCisCount = Math.max(0, totalCis - completeCisCount);

  const taskCounts: Record<Exclude<ZeroCopyTaskCategory, 'all'>, number> = {
    dedup: openDedupTasksCount,
    cert: openCertTasksCount,
    incidents: openIncidentsCount,
    unowned: missingOwnerCount,
    stale: staleOver90dCount,
    incomplete: incompleteCisCount,
  };

  const kpis: ZeroCopyKpiSnapshot = {
    totalCis,
    totalRelationships,
    completeCisCount,
    completenessPercent,
    missingOwnerCount,
    inactiveOwnerCount,
    missingSupportGroupCount,
    missingManagedByGroupCount,
    staleOver90dCount,
    lifeCyclePopulatedCount,
    lifeCycleCoveragePercent,
    discoveryPopulatedCount,
    discoveryCoveragePercent,
    openDedupTasksCount,
    openCertTasksCount,
    openIncidentsCount,
    openMajorIncidentsCount,
    openProblemsCount,
    openChangesCount,
    openAlertsCount,
    knowledgeArticlesCount,
    locationsCount,
    subscribersCount: subscribersLocCount + subscribersDeptCount,
    assetsCount,
    softwareInstallsCount,
    licensesCount,
    tableReachabilityRawPercent,
    tableReachabilityAdjustedPercent,
    catalogReachableCount,
    catalogTotalCount,
    exemptedTablesCount: exemptedSet.size,
    discoverySources: discoverySources.slice(0, 12),
  };

  const scopeText = params.scopeFilter?.isFiltered
    ? `Project scope (${params.scopeFilter.summaryLabel})`
    : '100% instance-wide';

  const benchmark: PdiModeBenchmarkMetrics = {
    mode: 'stateless_zero_copy',
    measuredAt: nowTimestamp,
    durationMs,
    apiCallsCount: totalApiCalls,
    rowsTransferred: totalRowsTransferred,
    approxPayloadKb,
    cachedInMemoryRows: 0,
    totalCisEvaluated: totalCis,
    totalRelationshipsEvaluated: totalRelationships,
    completenessPercent,
    missingOwnerCount,
    staleOver90dCount,
    openDedupTasksCount,
    openIncidentsCount,
    openProblemsCount,
    openChangesCount,
    openAlertsCount,
    tableReachabilityRawPercent,
    tableReachabilityAdjustedPercent,
    reachableTablesCount: catalogReachableCount,
    catalogTablesCount: catalogTotalCount,
    scopeNote: `${scopeText} ServiceNow Aggregate pushdown (${totalCis} CIs, ${totalRelationships} edges) with 0 cached raw rows.`,
  };

  return {
    success: true,
    mode: 'stateless_zero_copy',
    message: `Stateless Zero-Copy (${scopeText}) complete in ${durationMs} ms: evaluated ${totalCis.toLocaleString()} CIs and ${totalRelationships.toLocaleString()} relationships via ServiceNow Aggregate API with 0 cached rows.`,
    instanceUrl: params.baseUrl,
    version: params.version,
    buildTag: params.buildTag,
    evaluatedAt: nowTimestamp,
    activeCsdmVersion,
    frameworkDetection,
    benchmark,
    kpis,
    ingestedTables,
    tasks: initialTasksRes.tasks,
    taskCounts,
    totalTasksOpen:
      openDedupTasksCount + openCertTasksCount + openIncidentsCount + missingOwnerCount + staleOver90dCount,
    ciSearchOptions,
    accuracyNotes: [
      `Aggregate Scope: ${scopeText} evaluates ${totalCis.toLocaleString()} CIs and ${totalRelationships.toLocaleString()} relationships directly inside ServiceNow without row caps.`,
      `Completeness Definition Parity: Zero-Copy pushes owned_by + (support_group OR cost_center) to /api/now/stats/cmdb_ci, whereas Scan PDI additionally validates subclass fields (environment, busines_criticality) on synced CIs.`,
      `Topology Traversal: Blast Radius in Zero-Copy performs on-demand 1-2 hop cmdb_rel_ci queries for the selected CI instead of holding a multi-hop full graph in memory.`,
    ],
  };
}

export function buildCachedScanBenchmark(params: {
  durationMs: number;
  apiCallsCount: number;
  rowsTransferred: number;
  approxPayloadKb: number;
  cachedInMemoryRows: number;
  cisCount: number;
  relationshipsCount: number;
  completenessPercent: number | null;
  missingOwnerCount: number;
  staleOver90dCount: number;
  openDedupTasksCount: number;
  openIncidentsCount: number;
  openProblemsCount: number;
  openChangesCount: number;
  openAlertsCount: number;
  tableReachabilityRawPercent: number | null;
  tableReachabilityAdjustedPercent: number | null;
  reachableTablesCount: number;
  catalogTablesCount: number;
  scanSummary: PdiScanSummary;
}): PdiModeBenchmarkMetrics {
  return {
    mode: 'cached_scan',
    measuredAt: params.scanSummary.scannedAt,
    durationMs: params.durationMs,
    apiCallsCount: params.apiCallsCount,
    rowsTransferred: params.rowsTransferred,
    approxPayloadKb: params.approxPayloadKb,
    cachedInMemoryRows: params.cachedInMemoryRows,
    totalCisEvaluated: params.cisCount,
    totalRelationshipsEvaluated: params.relationshipsCount,
    completenessPercent: params.completenessPercent,
    missingOwnerCount: params.missingOwnerCount,
    staleOver90dCount: params.staleOver90dCount,
    openDedupTasksCount: params.openDedupTasksCount,
    openIncidentsCount: params.openIncidentsCount,
    openProblemsCount: params.openProblemsCount,
    openChangesCount: params.openChangesCount,
    openAlertsCount: params.openAlertsCount,
    tableReachabilityRawPercent: params.tableReachabilityRawPercent,
    tableReachabilityAdjustedPercent: params.tableReachabilityAdjustedPercent,
    reachableTablesCount: params.reachableTablesCount,
    catalogTablesCount: params.catalogTablesCount,
    scopeNote: `In-memory cache (${params.cachedInMemoryRows.toLocaleString()} raw rows stored; ${params.cisCount.toLocaleString()} CIs, ${params.relationshipsCount.toLocaleString()} edges).`,
  };
}
