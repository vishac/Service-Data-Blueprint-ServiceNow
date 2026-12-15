import {
  ConfigurationItem,
  CiRelationship,
  CsdmVersion,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import { CustomerTableExceptionRecord } from '../types/enterprise';
import { getCatalogForVersion } from '../data/csdmCatalogs';

export interface CsdmKpiSummary {
  scopeLabel: string;
  activeCsdmVersion: CsdmVersion;
  totalCis: number;
  livePdiCis: number;
  totalRelationships: number;
  completenessPercent: number;
  completenessAdjustedPercent: number;
  completeCisCount: number;
  correctnessPercent: number;
  correctCisCount: number;
  orphanCount: number;
  staleCount: number;
  openDedupCount: number;
  csdmAlignmentPercent: number;
  csdmAlignmentAdjustedPercent: number;
  alignedCisCount: number;
  discoveryCoveragePercent: number;
  discoveredOperateCis: number;
  totalOperateCis: number;
  openMajorIncidentsCount: number;
  openIncidentsCount: number;
  openProblemsCount: number;
  openAlertsCount: number;
  openChangesCount: number;
  knowledgeArticlesCount: number;
  locationsCount: number;
  subscribersCount: number;
  hamScanned: boolean;
  hamLinkedPercent: number | null;
  hamLinkedCount: number;
  hamTotalAssets: number;
  samScanned: boolean;
  samSoftwareInstallsCount: number;
  samLicensesCount: number;
  samOverAllocatedCount: number;
  // Reachability & Customer Exception Dual Scoring
  catalogTotalCount: number;
  catalogReachableCount: number;
  catalogUnavailableOrRestrictedCount: number;
  tableReachabilityRawPercent: number | null;
  tableReachabilityAdjustedPercent: number | null;
  exemptedTablesCount: number;
  pendingExceptionsCount: number;
  exemptedTableNames: string[];
}

export function computeCsdmKpis(params: {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  pdiConfig: PdiConfig;
  operationalData?: PdiOperationalData;
  tableExceptions?: CustomerTableExceptionRecord[];
  csdmVersion?: CsdmVersion;
}): CsdmKpiSummary {
  const {
    cis,
    relationships,
    healthIssues,
    dedupTasks,
    pdiConfig,
    operationalData,
    tableExceptions = [],
    csdmVersion,
  } = params;

  const activeCsdmVersion: CsdmVersion =
    csdmVersion ||
    pdiConfig.frameworkDetection?.confirmedVersion ||
    pdiConfig.frameworkDetection?.detectedVersion ||
    'csdm5';

  const snCis = cis.filter((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi');
  const usingLivePdiScope = pdiConfig.connected && snCis.length > 0;
  const scopedCis = usingLivePdiScope ? snCis : cis;
  const scopedIds = new Set(scopedCis.map((c) => c.id));
  const totalCis = scopedCis.length;

  const scopeLabel = usingLivePdiScope
    ? `Live PDI (${snCis.length} CIs)`
    : pdiConfig.connected
      ? `Connected PDI (0 CIs synced)`
      : `Awaiting PDI Sync (${cis.length} CIs)`;

  // Approved vs pending table exceptions matching active framework
  const approvedExceptions = tableExceptions.filter(
    (ex) =>
      ex.status === 'approved' &&
      (ex.csdmVersion === 'both' || ex.csdmVersion === activeCsdmVersion),
  );
  const pendingExceptionsCount = tableExceptions.filter((ex) => ex.status === 'pending').length;
  const exemptedSet = new Set(approvedExceptions.map((ex) => ex.tableName));
  const exemptedTableNames = Array.from(exemptedSet);

  // Connected CI IDs from cmdb_rel_ci
  const connectedIds = new Set<string>();
  let scopedRelCount = 0;
  for (const r of relationships) {
    connectedIds.add(r.sourceId);
    connectedIds.add(r.targetId);
    if (!usingLivePdiScope || scopedIds.has(r.sourceId) || scopedIds.has(r.targetId)) {
      scopedRelCount++;
    }
  }

  // 1. Completeness: owner, supportGroup or costCenter, environment != unspecified, criticality != unspecified
  let completeCisCount = 0;
  let completeCisExemptAdjustedCount = 0;
  const exemptsInfraMeta =
    exemptedSet.has('cmn_cost_center') || exemptedSet.has('sys_user_group');

  for (const ci of scopedCis) {
    const hasOwner = Boolean(ci.owner && ci.owner.trim() !== '');
    const hasSupportOrCost = Boolean(
      (ci.supportGroup && ci.supportGroup.trim() !== '') ||
        (ci.costCenter && ci.costCenter.trim() !== ''),
    );
    const hasEnv = ci.environment !== 'unspecified';
    const hasCrit = ci.criticality !== 'unspecified';
    if (hasOwner && hasSupportOrCost && hasEnv && hasCrit) {
      completeCisCount++;
    }
    const srcTable = String(ci.attributes?.sourceTable || ci.ciClass || '');
    const ciTableExempted = srcTable && exemptedSet.has(srcTable);
    if (
      ciTableExempted ||
      (hasOwner && (hasSupportOrCost || exemptsInfraMeta) && hasEnv && hasCrit)
    ) {
      completeCisExemptAdjustedCount++;
    }
  }
  const completenessPercent =
    totalCis > 0 ? Math.round((completeCisCount / totalCis) * 1000) / 10 : 0;
  const completenessAdjustedPercent =
    totalCis > 0 ? Math.round((completeCisExemptAdjustedCount / totalCis) * 1000) / 10 : 0;

  // 2. Correctness: not orphan, not stale (>90d), not in open dedup task
  let orphanCount = 0;
  let staleCount = 0;
  let correctCisCount = 0;
  const openDedupCount = dedupTasks.filter((t) => t.state === 'open').length;

  const activeHealthByCi = new Map<string, Set<string>>();
  for (const h of healthIssues) {
    if (h.status !== 'detected' || !h.ciId) continue;
    if (!activeHealthByCi.has(h.ciId)) activeHealthByCi.set(h.ciId, new Set());
    activeHealthByCi.get(h.ciId)!.add(h.issueType);
  }

  for (const ci of scopedCis) {
    const isOrphan = !connectedIds.has(ci.id);
    const isStale = (ci.lastDiscoveredDaysAgo ?? 0) > 90;
    if (isOrphan) orphanCount++;
    if (isStale) staleCount++;
    if (!isOrphan && !isStale) {
      correctCisCount++;
    }
  }
  const effectiveCorrect = Math.max(0, correctCisCount - openDedupCount);
  const correctnessPercent =
    totalCis > 0 ? Math.round((effectiveCorrect / totalCis) * 1000) / 10 : 0;

  // 3. CSDM Tier Alignment: CIs with at least one cross-tier CSDM relationship
  const ciTierMap = new Map(cis.map((c) => [c.id, c.tier]));
  const crossTierConnectedIds = new Set<string>();
  for (const r of relationships) {
    const t1 = ciTierMap.get(r.sourceId);
    const t2 = ciTierMap.get(r.targetId);
    if (t1 !== undefined && t2 !== undefined && t1 !== t2) {
      crossTierConnectedIds.add(r.sourceId);
      crossTierConnectedIds.add(r.targetId);
    }
  }
  const alignedCisCount = scopedCis.filter((c) => crossTierConnectedIds.has(c.id)).length;
  const csdmAlignmentPercent =
    totalCis > 0 ? Math.round((alignedCisCount / totalCis) * 1000) / 10 : 0;

  // Exception-adjusted alignment excludes CIs from formally exempted classes if any, or factors catalog exemptions
  const nonExemptedCis = scopedCis.filter((c) => {
    const srcTable = String(c.attributes?.sourceTable || c.ciClass || '');
    return !srcTable || !exemptedSet.has(srcTable);
  });
  const nonExemptedAlignedCount = nonExemptedCis.filter((c) =>
    crossTierConnectedIds.has(c.id),
  ).length;
  const csdmAlignmentAdjustedPercent =
    nonExemptedCis.length > 0
      ? Math.round((nonExemptedAlignedCount / nonExemptedCis.length) * 1000) / 10
      : csdmAlignmentPercent;

  // 4. Discovery & ITOM Coverage: Operate/Infrastructure CIs with discoverySource populated
  const operateCis = scopedCis.filter((c) => c.domain === 'operate');
  const discoveredOperateCis = operateCis.filter(
    (c) => Boolean(c.discoverySource && c.discoverySource.trim() !== ''),
  ).length;
  const discoveryCoveragePercent =
    operateCis.length > 0 ? Math.round((discoveredOperateCis / operateCis.length) * 1000) / 10 : 0;

  // 5. ITSM, ITOM & Knowledge Operational Exposure
  const incidents = operationalData?.incidents ?? [];
  const openIncidents = incidents.filter((inc) => {
    const s = inc.state.toLowerCase();
    return !s.includes('closed') && !s.includes('resolved') && !s.includes('cancel');
  });
  const openMajorIncidentsCount = openIncidents.filter((i) => i.isMajorIncident).length;

  const problems = operationalData?.problems ?? [];
  const openProblemsCount = problems.filter((p) => !p.state.toLowerCase().includes('closed')).length;

  const alerts = operationalData?.alerts ?? [];
  const openAlertsCount = alerts.filter((a) => !a.state.toLowerCase().includes('closed')).length;

  const changes = operationalData?.changes ?? [];
  const openChangesCount = changes.filter((c) => !c.state.toLowerCase().includes('closed')).length;

  const knowledgeArticlesCount = (operationalData?.knowledgeArticles ?? []).length;
  const locationsCount = (operationalData?.locations ?? []).length;
  const subscribersCount = (operationalData?.subscribers ?? []).length;

  // 6. HAM / SAM (only populated once scanned)
  const scannedTableNames = new Set(
    pdiConfig.ingestedTables.filter((t) => t.status === 'synced').map((t) => t.name),
  );
  const hamScanned = scannedTableNames.has('alm_hardware') || scannedTableNames.has('alm_asset');
  const assets = operationalData?.assets ?? [];
  const hamLinkedCount = assets.filter((a) => Boolean(a.ciId)).length;
  const hamLinkedPercent =
    hamScanned && assets.length > 0 ? Math.round((hamLinkedCount / assets.length) * 1000) / 10 : null;

  const samScanned =
    scannedTableNames.has('cmdb_sam_sw_install') ||
    scannedTableNames.has('alm_license') ||
    scannedTableNames.has('cmdb_ci_spkg');
  const softwareInstalls = operationalData?.softwareInstalls ?? [];
  const licenses = operationalData?.licenses ?? [];
  const samOverAllocatedCount = licenses.filter(
    (l) => l.purchasedRights > 0 && l.allocatedRights > l.purchasedRights,
  ).length;

  // 7. Catalog Table Reachability (Raw vs. Exception-Adjusted)
  const activeCatalog = getCatalogForVersion(activeCsdmVersion);
  const ingestedByName = new Map(pdiConfig.ingestedTables.map((t) => [t.name, t]));
  const catalogTotalCount = activeCatalog.length;
  let catalogReachableCount = 0;
  let catalogUnavailableOrRestrictedCount = 0;
  let catalogExemptedMissingCount = 0;

  for (const entry of activeCatalog) {
    const rec = ingestedByName.get(entry.name);
    const isReachable =
      rec &&
      (rec.reachability === 'reachable_populated' ||
        rec.reachability === 'reachable_empty' ||
        rec.status === 'synced');
    if (isReachable) {
      catalogReachableCount++;
    } else if (rec) {
      catalogUnavailableOrRestrictedCount++;
      if (exemptedSet.has(entry.name)) {
        catalogExemptedMissingCount++;
      }
    } else if (exemptedSet.has(entry.name)) {
      catalogExemptedMissingCount++;
    }
  }

  const hasScanCoverage = pdiConfig.ingestedTables.length > 0;
  const tableReachabilityRawPercent = hasScanCoverage
    ? Math.round((catalogReachableCount / Math.max(1, catalogTotalCount)) * 1000) / 10
    : null;
  const adjustedDenom = Math.max(1, catalogTotalCount - catalogExemptedMissingCount);
  const tableReachabilityAdjustedPercent = hasScanCoverage
    ? Math.min(100, Math.round((catalogReachableCount / adjustedDenom) * 1000) / 10)
    : null;

  return {
    scopeLabel,
    activeCsdmVersion,
    totalCis,
    livePdiCis: snCis.length,
    totalRelationships: scopedRelCount,
    completenessPercent,
    completenessAdjustedPercent,
    completeCisCount,
    correctnessPercent,
    correctCisCount: effectiveCorrect,
    orphanCount,
    staleCount,
    openDedupCount,
    csdmAlignmentPercent,
    csdmAlignmentAdjustedPercent,
    alignedCisCount,
    discoveryCoveragePercent,
    discoveredOperateCis,
    totalOperateCis: operateCis.length,
    openMajorIncidentsCount,
    openIncidentsCount: openIncidents.length,
    openProblemsCount,
    openAlertsCount,
    openChangesCount,
    knowledgeArticlesCount,
    locationsCount,
    subscribersCount,
    hamScanned,
    hamLinkedPercent,
    hamLinkedCount,
    hamTotalAssets: assets.length,
    samScanned,
    samSoftwareInstallsCount: softwareInstalls.length,
    samLicensesCount: licenses.length,
    samOverAllocatedCount,
    catalogTotalCount,
    catalogReachableCount,
    catalogUnavailableOrRestrictedCount,
    tableReachabilityRawPercent,
    tableReachabilityAdjustedPercent,
    exemptedTablesCount: exemptedTableNames.length,
    pendingExceptionsCount,
    exemptedTableNames,
  };
}
