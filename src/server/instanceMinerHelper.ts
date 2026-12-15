import type {
  CiRelationship,
  ConfigurationItem,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  HistoricalEvent,
  PdiConfig,
  PdiIngestedTable,
  PdiOperationalData,
  PdiScanSummary,
  ServiceNowDuplicateAuditRow,
  ServiceNowLiveAggregates,
  TableReachabilityStatus,
} from '../types/csdm.ts';
import type { ScopedTopologyCacheRecord, ServiceNowInstanceRecord } from '../types/platform.ts';
import {
  SERVICENOW_SCAN_CATALOG,
  detectCsdmFrameworkFromTables,
  mapServiceNowAlert,
  mapServiceNowCiRecord,
  mapServiceNowDataPolicy,
  mapServiceNowDedupTask,
  mapServiceNowDiscoveryStatus,
  mapServiceNowDuplicateAuditResult,
  mapServiceNowIreIdentifiers,
  mapServiceNowLicense,
  mapServiceNowLifeCycleMapping,
  mapServiceNowReconciliationRule,
  mapServiceNowRelType,
  mapServiceNowSoftwareInstall,
  snDisplay,
  snValue,
  type ServiceNowRawRecord,
} from '../services/pdiMapper.ts';
import { enterpriseDb, newUuid } from './database.ts';
import { tokenizeUserCorrelationId } from './piiGuard.ts';
import { fetchAllPages, scanMaxRows } from './scanCoverage.ts';
import type { CompiledScopeFilter } from './scopeFilter.ts';

export interface MinedInstanceSnapshot {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  operationalData: PdiOperationalData;
  events: HistoricalEvent[];
  pdiConfig: PdiConfig;
  scanSummary: PdiScanSummary;
}

export type MeteredGetFn = (url: string) => Promise<{ ok: boolean; status: number; data: any }>;

async function runBatched<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    const res = await Promise.all(chunk.map(fn));
    out.push(...res);
  }
  return out;
}

function classifyHttpReachability(status: number): { reachability: TableReachabilityStatus; missingReason?: string } {
  if (status === 403) {
    return {
      reachability: 'acl_restricted',
      missingReason: 'ACL Restricted: ServiceNow role lacks read permission on this table.',
    };
  }
  if (status === 400 || status === 404) {
    return {
      reachability: 'table_unavailable',
      missingReason: `Table Unavailable (HTTP ${status}): CSDM/Plugin table not installed on this PDI.`,
    };
  }
  return {
    reachability: 'error',
    missingReason: `Table probe returned HTTP ${status}.`,
  };
}

function buildRecentHistoricalEvents(opData: PdiOperationalData): HistoricalEvent[] {
  const nowMs = Date.now();
  const events: HistoricalEvent[] = [];
  const pushIfRecent = (evt: Omit<HistoricalEvent, 'timeOffsetMin'>, tsStr?: string) => {
    if (!tsStr) return;
    const ms = Date.parse(tsStr.replace(' ', 'T') + (tsStr.includes('Z') ? '' : 'Z'));
    if (Number.isNaN(ms)) return;
    const offsetMin = Math.round((ms - nowMs) / 60000);
    if (offsetMin >= -120 && offsetMin <= 0) {
      events.push({ ...evt, timeOffsetMin: offsetMin });
    }
  };

  for (const inc of opData.incidents || []) {
    pushIfRecent(
      {
        id: `evt-inc-${inc.sysId}`,
        timestamp: inc.openedAt,
        type: 'incident',
        title: `${inc.number}: ${inc.shortDescription}`,
        ciId: inc.cmdbCiId || '',
        ciName: inc.cmdbCiName || 'Unassigned CI',
        severity: inc.isMajorIncident ? 'critical' : 'warning',
        description: `ITSM Incident (${inc.state}, Priority ${inc.priority})`,
      },
      inc.openedAt,
    );
  }
  for (const chg of opData.changes || []) {
    pushIfRecent(
      {
        id: `evt-chg-${chg.sysId}`,
        timestamp: chg.startDate || '',
        type: 'change_request',
        title: `${chg.number}: ${chg.shortDescription}`,
        ciId: chg.cmdbCiId || '',
        ciName: chg.cmdbCiName || 'Unassigned CI',
        severity: 'info',
        description: `Change Request (${chg.type}, Risk ${chg.risk}, State ${chg.state})`,
      },
      chg.startDate,
    );
  }
  for (const alt of opData.alerts || []) {
    pushIfRecent(
      {
        id: `evt-alt-${alt.sysId}`,
        timestamp: alt.createdOn,
        type: 'incident',
        title: `${alt.number}: ${alt.description}`,
        ciId: alt.cmdbCiId || '',
        ciName: alt.cmdbCiName || 'Unassigned CI',
        severity: alt.severity.toLowerCase().includes('crit') ? 'critical' : 'warning',
        description: `ITOM Alert (${alt.state}, Source ${alt.source || 'Event Mgmt'})`,
      },
      alt.createdOn,
    );
  }
  return events.sort((a, b) => a.timeOffsetMin - b.timeOffsetMin);
}

export async function fetchExtendedInstanceSnapshotData(params: {
  instance: ServiceNowInstanceRecord;
  baseUrl: string;
  meteredGet: MeteredGetFn;
  scopeFilter?: CompiledScopeFilter;
  fullRead?: boolean;
  scannedAt: string;
  primaryCis: ConfigurationItem[];
  relationships: CiRelationship[];
  primaryStats: {
    ciResOk: boolean;
    ciStatus: number;
    relCount: number;
    incCount: number;
    chgCount: number;
    probCount: number;
    assetCount: number;
    svcAssocCount: number;
    openDedupCount: number;
    inactiveUserCount: number;
    incidents: PdiOperationalData['incidents'];
    changes: PdiOperationalData['changes'];
    problems: PdiOperationalData['problems'];
    assets: PdiOperationalData['assets'];
  };
}): Promise<{
  cis: ConfigurationItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  operationalData: PdiOperationalData;
  events: HistoricalEvent[];
  ingestedTables: PdiIngestedTable[];
  frameworkDetection: NonNullable<PdiConfig['frameworkDetection']>;
  extraRowsTransferred: number;
}> {
  const { instance, baseUrl, meteredGet, scopeFilter, fullRead = false, scannedAt, primaryCis, relationships, primaryStats } = params;
  const ciQ = scopeFilter?.ciEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.ciEncodedQuery)}` : '';
  const taskQ = scopeFilter?.taskEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.taskEncodedQuery)}` : '';
  const safeGet = async (url: string) => meteredGet(url).catch(() => ({ ok: false, status: 500, data: null }));
  const statCount = async (table: string, query?: string): Promise<number> => {
    const q = query ? `&sysparm_query=${encodeURIComponent(query)}` : '';
    const r = await safeGet(`${baseUrl}/api/now/stats/${table}?sysparm_count=true${q}`);
    return r.ok ? Number(r.data?.result?.stats?.count ?? 0) || 0 : 0;
  };
  const maxExtRows = fullRead ? scanMaxRows() : 2500;
  const fetchExtPaged = async (table: string, fields: string, encodedQuery = '', pageSize = 500, maxRows = maxExtRows) => {
    const { rows } = await fetchAllPages<any>(
      (limit, offset) =>
        `${baseUrl}/api/now/table/${table}?sysparm_fields=${fields}${encodedQuery}&sysparm_limit=${limit}&sysparm_offset=${offset}&sysparm_display_value=all`,
      async (url) => {
        const res = await safeGet(url);
        return res.ok ? res.data : { result: [] };
      },
      { pageSize, maxRows },
    );
    return { data: { result: rows } };
  };
  const ciFields =
    'sys_id,name,sys_class_name,operational_status,install_status,owned_by,support_group,managed_by_group,cost_center,environment,busines_criticality,discovery_source,life_cycle_stage,life_cycle_stage_status,business_process,vendor,manufacturer,location,attested_date,attestation_status,sys_updated_on';

  const [
    svcBusRes,
    busAppRes,
    svcDiscRes,
    svcTechRes,
    svcOfferRes,
    dedupRes,
    dupAuditRes,
    policyRes,
    alertRes,
    discStatusRes,
    swInstallRes,
    licenseRes,
    relTypeRes,
    identRes,
    identEntryRes,
    reconRes,
    lcMapRes,
  ] = await Promise.all([
    fetchExtPaged('cmdb_ci_service_business', ciFields, ciQ),
    fetchExtPaged('cmdb_ci_business_app', ciFields, ciQ),
    fetchExtPaged('cmdb_ci_service_discovered', ciFields, ciQ),
    fetchExtPaged('cmdb_ci_service_technical', ciFields, ciQ),
    fetchExtPaged('service_offering', ciFields, ciQ),
    fetchExtPaged('reconcile_duplicate_task', 'sys_id,number,short_description,state,table,cmdb_ci,assignment_group,match_criteria,sys_created_on', taskQ),
    fetchExtPaged('duplicate_audit_result', 'sys_id,follow_on_task,task,duplicate_ci'),
    fetchExtPaged('cmdb_data_management_policy', 'sys_id,name,action,policy_type,table,ci_type,condition,filter,active,eligible_count,owner_group,sys_updated_by,sys_updated_on', '', 200, 1000),
    fetchExtPaged('em_alert', 'sys_id,number,description,short_description,severity,state,source,cmdb_ci,metric_name,sys_created_on', taskQ),
    fetchExtPaged('discovery_status', 'sys_id,name,number,state,source,mid_server,started,completed,device_count,ci_count,sys_created_on', '', 200, 1000),
    fetchExtPaged('cmdb_sam_sw_install', 'sys_id,display_name,name,version,publisher,installed_on'),
    fetchExtPaged('alm_license', 'sys_id,display_name,name,software_model,purchased_rights,allocated_rights,state,install_status'),
    fetchExtPaged('cmdb_rel_type', 'sys_id,name,parent_descriptor,child_descriptor', '', 200, 1000),
    fetchExtPaged('cmdb_identifier', 'sys_id,name,applies_to,active,independent', '', 200, 1000),
    fetchExtPaged('cmdb_identifier_entry', 'sys_id,identifier,attributes,priority,active', '', 500, 2000),
    fetchExtPaged('cmdb_reconciliation_definition', 'sys_id,name,applies_to,discovery_source,priority,active,attributes', '', 200, 1000),
    fetchExtPaged('life_cycle_mapping', 'sys_id,table,legacy_field,field,legacy_value,life_cycle_stage,life_cycle_stage_status,active', '', 200, 1000),
  ]);

  const mapperSec = {
    pseudonymizeUser: (rawId: string) => tokenizeUserCorrelationId(rawId, instance.customerId),
  };

  // Keep primary cmdb_ci indices stable while upgrading/appending explicit CSDM domain CIs
  const cis = [...primaryCis];
  const ciIndexById = new Map<string, number>();
  for (let i = 0; i < cis.length; i++) {
    ciIndexById.set(cis[i].id, i);
  }
  const csdmSources: Array<[string, any]> = [
    ['cmdb_ci_service_business', svcBusRes],
    ['cmdb_ci_business_app', busAppRes],
    ['cmdb_ci_service_discovered', svcDiscRes],
    ['cmdb_ci_service_technical', svcTechRes],
    ['service_offering', svcOfferRes],
  ];
  for (const [tbl, res] of csdmSources) {
    const rows: ServiceNowRawRecord[] = Array.isArray(res.data?.result) ? res.data.result : [];
    for (const row of rows) {
      const ci = mapServiceNowCiRecord(row, tbl, instance.instanceHost, mapperSec);
      if (!ci) continue;
      const existingIdx = ciIndexById.get(ci.id);
      if (existingIdx !== undefined) {
        cis[existingIdx] = ci;
      } else {
        ciIndexById.set(ci.id, cis.length);
        cis.push(ci);
      }
    }
  }

  const allCiMap = new Map<string, ConfigurationItem>();
  for (const c of cis) allCiMap.set(c.id, c);

  const relCountByCi = new Map<string, number>();
  for (const r of relationships) {
    relCountByCi.set(r.sourceId, (relCountByCi.get(r.sourceId) || 0) + 1);
    relCountByCi.set(r.targetId, (relCountByCi.get(r.targetId) || 0) + 1);
  }

  const duplicateAuditResults = (Array.isArray(dupAuditRes.data?.result) ? dupAuditRes.data.result : [])
    .map(mapServiceNowDuplicateAuditResult)
    .filter((r: ServiceNowDuplicateAuditRow | null): r is ServiceNowDuplicateAuditRow => r !== null);
  const auditByTask = new Map<string, ServiceNowDuplicateAuditRow[]>();
  for (const aud of duplicateAuditResults) {
    if (!aud.taskId) continue;
    const list = auditByTask.get(aud.taskId) || [];
    list.push(aud);
    auditByTask.set(aud.taskId, list);
  }

  const dedupTasks = (Array.isArray(dedupRes.data?.result) ? dedupRes.data.result : [])
    .map((rec: ServiceNowRawRecord) => mapServiceNowDedupTask(rec, auditByTask, allCiMap, relCountByCi))
    .filter((t: DeDuplicationTask | null): t is DeDuplicationTask => t !== null);
  const dataPolicies = (Array.isArray(policyRes.data?.result) ? policyRes.data.result : [])
    .map(mapServiceNowDataPolicy)
    .filter((p: DataManagerPolicy | null): p is DataManagerPolicy => p !== null);
  const alerts = (Array.isArray(alertRes.data?.result) ? alertRes.data.result : [])
    .map(mapServiceNowAlert)
    .filter((a: any): a is NonNullable<typeof a> => a !== null);
  const discoveryStatuses = (Array.isArray(discStatusRes.data?.result) ? discStatusRes.data.result : [])
    .map(mapServiceNowDiscoveryStatus)
    .filter((d: any): d is NonNullable<typeof d> => d !== null);
  const softwareInstalls = (Array.isArray(swInstallRes.data?.result) ? swInstallRes.data.result : [])
    .map(mapServiceNowSoftwareInstall)
    .filter((s: any): s is NonNullable<typeof s> => s !== null);
  const licenses = (Array.isArray(licenseRes.data?.result) ? licenseRes.data.result : [])
    .map(mapServiceNowLicense)
    .filter((l: any): l is NonNullable<typeof l> => l !== null);

  let relTypes = (Array.isArray(relTypeRes.data?.result) ? relTypeRes.data.result : [])
    .map(mapServiceNowRelType)
    .filter((rt: any): rt is NonNullable<typeof rt> => rt !== null);
  if (relTypes.length > 0) {
    const countsByLabel = new Map<string, number>();
    for (const rel of relationships) {
      const lbl = (rel.label || '').toLowerCase();
      countsByLabel.set(lbl, (countsByLabel.get(lbl) || 0) + 1);
    }
    relTypes = relTypes.map((rt: any) => ({ ...rt, count: countsByLabel.get(rt.name.toLowerCase()) || 0 }));
  }

  const ireIdentifiers = mapServiceNowIreIdentifiers(
    Array.isArray(identRes.data?.result) ? identRes.data.result : [],
    Array.isArray(identEntryRes.data?.result) ? identEntryRes.data.result : [],
  );
  const reconciliationRules = (Array.isArray(reconRes.data?.result) ? reconRes.data.result : [])
    .map(mapServiceNowReconciliationRule)
    .filter((r: any): r is NonNullable<typeof r> => r !== null);
  const lifeCycleMappings = (Array.isArray(lcMapRes.data?.result) ? lcMapRes.data.result : [])
    .map(mapServiceNowLifeCycleMapping)
    .filter((m: any): m is NonNullable<typeof m> => m !== null);

  const [
    totalCisInInstance,
    totalRelsInInstance,
    missingOwnerCount,
    missingSupportGroupCount,
    missingManagedByGroupCount,
    lifeCyclePopulatedCount,
    lifeCycleEmptyCount,
    consumesRelCount,
    usesRelCount,
    reconcileDuplicateTaskTotal,
    duplicateAuditResultTotal,
    businessProcessM2mCount,
    discGroupsRes,
    activeGroupsRes,
    groupMemberStatsRes,
  ] = await Promise.all([
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery),
    statCount('cmdb_rel_ci', scopeFilter?.relEncodedQuery),
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery ? `${scopeFilter.ciEncodedQuery}^owned_byISEMPTY` : 'owned_byISEMPTY'),
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery ? `${scopeFilter.ciEncodedQuery}^support_groupISEMPTY` : 'support_groupISEMPTY'),
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery ? `${scopeFilter.ciEncodedQuery}^managed_by_groupISEMPTY` : 'managed_by_groupISEMPTY'),
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery ? `${scopeFilter.ciEncodedQuery}^life_cycle_stageISNOTEMPTY` : 'life_cycle_stageISNOTEMPTY'),
    statCount('cmdb_ci', scopeFilter?.ciEncodedQuery ? `${scopeFilter.ciEncodedQuery}^life_cycle_stageISEMPTY` : 'life_cycle_stageISEMPTY'),
    statCount('cmdb_rel_ci', 'type.nameLIKEConsumes'),
    statCount('cmdb_rel_ci', 'type.name=Uses::Used by'),
    statCount('reconcile_duplicate_task'),
    statCount('duplicate_audit_result'),
    statCount('cmdb_m2m_business_process_ci'),
    safeGet(`${baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true&sysparm_group_by=discovery_source${ciQ}`),
    safeGet(`${baseUrl}/api/now/table/sys_user_group?sysparm_query=active=true&sysparm_fields=sys_id,name&sysparm_limit=500`),
    safeGet(`${baseUrl}/api/now/stats/sys_user_grmember?sysparm_count=true&sysparm_group_by=group`),
  ]);

  const discoverySourceCounts: { source: string; count: number }[] = [];
  for (const grp of Array.isArray(discGroupsRes.data?.result) ? discGroupsRes.data.result : []) {
    const count = Number(grp?.stats?.count ?? 0);
    const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
    const src = String(gb?.display_value || gb?.value || '').trim() || '(empty)';
    if (count > 0) discoverySourceCounts.push({ source: src, count });
  }
  discoverySourceCounts.sort((a, b) => b.count - a.count);

  const populatedGroupIds = new Set<string>();
  for (const grp of Array.isArray(groupMemberStatsRes.data?.result) ? groupMemberStatsRes.data.result : []) {
    const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
    const gid = String(gb?.value || '').trim();
    if (gid && Number(grp?.stats?.count ?? 0) > 0) populatedGroupIds.add(gid);
  }
  const emptyGroupNames: string[] = [];
  if (populatedGroupIds.size > 0) {
    for (const g of Array.isArray(activeGroupsRes.data?.result) ? activeGroupsRes.data.result : []) {
      const gid = snValue(g, 'sys_id');
      const gname = snDisplay(g, 'name');
      if (gid && !populatedGroupIds.has(gid) && gname) emptyGroupNames.push(gname);
    }
  }

  const liveAggregates: ServiceNowLiveAggregates = {
    totalCisInInstance: totalCisInInstance || cis.length,
    totalRelsInInstance: totalRelsInInstance || relationships.length,
    missingOwnerCount: missingOwnerCount || cis.filter((c) => !c.owner).length,
    inactiveOwnerCount: primaryStats.inactiveUserCount,
    missingSupportGroupCount: missingSupportGroupCount || cis.filter((c) => !c.supportGroup).length,
    missingManagedByGroupCount: missingManagedByGroupCount || cis.filter((c) => !c.managedByGroup).length,
    lifeCyclePopulatedCount: lifeCyclePopulatedCount || cis.filter((c) => Boolean(c.lifeCycleStage)).length,
    lifeCycleEmptyCount: lifeCycleEmptyCount || cis.filter((c) => !c.lifeCycleStage).length,
    consumesRelCount,
    usesRelCount,
    emptySupportGroupsCount: emptyGroupNames.length,
    emptySupportGroupNames: emptyGroupNames.slice(0, 25),
    discoverySourceCounts,
    reconcileDuplicateTaskTotal: reconcileDuplicateTaskTotal || dedupTasks.length,
    reconcileDuplicateTaskOpen: primaryStats.openDedupCount || dedupTasks.filter((t) => t.state === 'open').length,
    duplicateAuditResultTotal: duplicateAuditResultTotal || duplicateAuditResults.length,
    businessProcessM2mCount,
  };

  const operationalData: PdiOperationalData = {
    incidents: primaryStats.incidents,
    changes: primaryStats.changes,
    problems: primaryStats.problems,
    alerts,
    discoveryStatuses,
    assets: primaryStats.assets,
    softwareInstalls,
    licenses,
    relTypes,
    knowledgeArticles: [],
    locations: [],
    subscribers: [],
    duplicateAuditResults,
    ireIdentifiers,
    reconciliationRules,
    lifeCycleMappings,
    liveAggregates,
  };

  const events = buildRecentHistoricalEvents(operationalData);

  const [incTotal, chgTotal, probTotal, svcAssocTotal, assetTotal] = await Promise.all([
    statCount('incident', scopeFilter?.incidentEncodedQuery),
    statCount('change_request', scopeFilter?.taskEncodedQuery),
    statCount('problem', scopeFilter?.taskEncodedQuery),
    statCount('svc_ci_assoc'),
    statCount('alm_hardware'),
  ]);

  // Only pass exact stats-backed counts so remaining catalog tables resolve via /api/now/stats/
  const knownCounts: Record<string, number> = {
    cmdb_ci: totalCisInInstance || cis.length,
    cmdb_rel_ci: totalRelsInInstance || relationships.length,
    incident: incTotal || primaryStats.incCount,
    change_request: chgTotal || primaryStats.chgCount,
    problem: probTotal || primaryStats.probCount,
    svc_ci_assoc: svcAssocTotal || primaryStats.svcAssocCount,
    alm_hardware: assetTotal || primaryStats.assetCount,
    reconcile_duplicate_task: liveAggregates.reconcileDuplicateTaskTotal || dedupTasks.length,
    duplicate_audit_result: liveAggregates.duplicateAuditResultTotal || duplicateAuditResults.length,
  };

  const ingestedTables = await runBatched(SERVICENOW_SCAN_CATALOG, 16, async (meta): Promise<PdiIngestedTable> => {
    if (knownCounts[meta.name] !== undefined) {
      const cnt = knownCounts[meta.name];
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
        lastUpdated: scannedAt,
      };
    }
    const r = await safeGet(`${baseUrl}/api/now/stats/${meta.name}?sysparm_count=true`);
    if (r.ok && r.data?.result?.stats) {
      const cnt = Number(r.data.result.stats.count ?? 0) || 0;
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
        lastUpdated: scannedAt,
      };
    }
    const info = classifyHttpReachability(r.status);
    return {
      name: meta.name,
      label: meta.label,
      module: meta.module,
      recordCount: 0,
      status: 'error',
      reachability: info.reachability,
      httpStatus: r.status,
      csdmVersions: meta.csdmVersions,
      csdmStage: meta.csdmStage,
      csdm4Domain: meta.csdm4Domain,
      csdm5Domain: meta.csdm5Domain,
      missingReason: info.missingReason,
      lastUpdated: scannedAt,
      errorMessage: info.missingReason,
    };
  });

  const frameworkDetection = detectCsdmFrameworkFromTables(ingestedTables, {
    confirmedVersion: instance.csdmVersion,
    confirmedBy: 'instance-sync',
    confirmedAt: scannedAt,
  });

  const extraRowsTransferred =
    dedupTasks.length +
    dataPolicies.length +
    alerts.length +
    discoveryStatuses.length +
    softwareInstalls.length +
    licenses.length +
    relTypes.length +
    duplicateAuditResults.length +
    ireIdentifiers.length +
    reconciliationRules.length +
    lifeCycleMappings.length;

  return {
    cis,
    dedupTasks,
    dataPolicies,
    operationalData,
    events,
    ingestedTables,
    frameworkDetection,
    extraRowsTransferred,
  };
}

export function upsertScopedTopologyCache(params: {
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scopeSummaryLabel: string;
  snapshot: MinedInstanceSnapshot;
  updatedAt?: string;
}): ScopedTopologyCacheRecord {
  const state = enterpriseDb.getState();
  const cacheList = (state.scoped_topology_cache ||= []);
  const pid = params.projectId || '';
  const idx = pid
    ? cacheList.findIndex((c) => c.projectId === pid)
    : cacheList.findIndex((c) => !c.projectId && c.instanceId === params.instanceId);
  const nowIso = params.updatedAt || new Date().toISOString();
  const rec: ScopedTopologyCacheRecord = {
    id: idx >= 0 ? cacheList[idx].id : newUuid(),
    customerId: params.customerId,
    projectId: pid,
    instanceId: params.instanceId,
    scopeSummaryLabel: params.scopeSummaryLabel,
    pdiConfig: params.snapshot.pdiConfig,
    scanSummary: params.snapshot.scanSummary,
    cis: params.snapshot.cis.slice(0, 10000),
    relationships: params.snapshot.relationships.slice(0, 25000),
    healthIssues: params.snapshot.healthIssues.slice(0, 5000),
    dedupTasks: params.snapshot.dedupTasks,
    dataPolicies: params.snapshot.dataPolicies,
    operationalData: params.snapshot.operationalData,
    events: params.snapshot.events,
    updatedAt: nowIso,
  };
  if (idx >= 0) cacheList[idx] = rec;
  else cacheList.unshift(rec);
  return rec;
}

export function propagateInstanceSnapshotToBoundProjects(params: {
  instance: ServiceNowInstanceRecord;
  snapshot: MinedInstanceSnapshot;
  actorId: string;
  completedAt: string;
}): string[] {
  const { instance, snapshot, actorId, completedAt } = params;
  const state = enterpriseDb.getState();
  const scopes = (state.project_instance_scopes ||= []);
  const customerProjects = (state.projects || []).filter((p) => p.customerId === instance.customerId);
  const touched: string[] = [];

  for (const proj of customerProjects) {
    const scope = scopes.find((s) => s.projectId === proj.id);
    const explicitlyBound = scope ? scope.instanceId === instance.id : instance.projectId === proj.id;
    const isSoleAutoBind = !scope && customerProjects.length === 1;
    if (!explicitlyBound && !isSoleAutoBind) continue;
    if (scope?.scopeFilter?.mode === 'structured') continue;

    upsertScopedTopologyCache({
      customerId: instance.customerId,
      projectId: proj.id,
      instanceId: instance.id,
      scopeSummaryLabel: scope?.scopeSummaryLabel || 'Whole ServiceNow Instance',
      snapshot,
      updatedAt: completedAt,
    });
    if (scope) {
      scope.lastCachedBenchmark = snapshot.scanSummary.benchmark ?? scope.lastCachedBenchmark;
      scope.updatedAt = completedAt;
    } else {
      scopes.unshift({
        id: newUuid(),
        customerId: instance.customerId,
        projectId: proj.id,
        instanceId: instance.id,
        preferredMode: 'cached_scan',
        scopeFilter: { mode: 'all' },
        scopeSummaryLabel: 'Whole ServiceNow Instance',
        lastCachedBenchmark: snapshot.scanSummary.benchmark ?? null,
        updatedBy: actorId,
        createdAt: completedAt,
        updatedAt: completedAt,
      });
    }
    touched.push(proj.id);
  }
  return touched;
}
