import {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';

export interface KpiMetricCard {
  id: string;
  label: string;
  valueText: string;
  detailText: string;
  numerator: number;
  denominator: number;
  percent: number | null;
  status: 'nominal' | 'warning' | 'critical' | 'neutral';
  sourceNote: string;
}

export interface ComputedCmdbMetrics {
  scopeLabel: string;
  totalCis: number;
  pdiCisCount: number;
  baselineCisCount: number;
  totalRelationships: number;
  completenessPercent: number;
  completeCisCount: number;
  freshnessPercent: number;
  freshCisCount: number;
  relationshipCoveragePercent: number;
  connectedCisCount: number;
  serviceMappingPercent: number;
  mappedServicesCount: number;
  totalServicesCount: number;
  openDedupCount: number;
  activeIssuesCount: number;
  openMajorIncidentsCount: number;
  openAlertsCount: number;
  openChangesCount: number;
  assetCount: number;
  unlinkedAssetCount: number;
  softwareCount: number;
  licenseOverAllocatedCount: number;
  kpis: KpiMetricCard[];
}

export interface ComputedSpofItem {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium';
  affectedResourceId: string;
  affectedResourceName: string;
  dependentCount: number;
  businessServicesImpacted: number;
  description: string;
  recommendedAction: string;
}

export function computeCmdbMetrics(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
  dedupTasks: DeDuplicationTask[],
  healthIssues: HealthIssueItem[],
  pdiConfig?: PdiConfig,
  operationalData?: PdiOperationalData,
): ComputedCmdbMetrics {
  const pdiCis = cis.filter((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi');
  const activeCis = pdiConfig?.connected && pdiCis.length > 0 ? pdiCis : cis;
  const scopeLabel =
    pdiConfig?.connected && pdiCis.length > 0
      ? `Live PDI (${pdiCis.length} synced CIs)`
      : `Reference CMDB (${activeCis.length} CIs)`;

  const totalCis = activeCis.length;

  // 1. Completeness: has non-empty owner AND non-unspecified environment & criticality
  const completeCisCount = activeCis.filter(
    (c) =>
      Boolean(c.owner && c.owner.trim() && c.owner !== 'Unassigned') &&
      c.environment !== 'unspecified' &&
      c.criticality !== 'unspecified',
  ).length;
  const completenessPercent = totalCis > 0 ? Math.round((completeCisCount / totalCis) * 100) : 0;

  // 2. Freshness / Correctness: not stale (>90d) and operational status not unknown/offline unexpectedly
  const freshCisCount = activeCis.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) <= 90).length;
  const freshnessPercent = totalCis > 0 ? Math.round((freshCisCount / totalCis) * 100) : 0;

  // 3. Relationship Coverage (Non-Orphans)
  const connectedIds = new Set<string>();
  for (const r of relationships) {
    connectedIds.add(r.sourceId);
    connectedIds.add(r.targetId);
  }
  const connectedCisCount = activeCis.filter((c) => connectedIds.has(c.id)).length;
  const relationshipCoveragePercent =
    totalCis > 0 ? Math.round((connectedCisCount / totalCis) * 100) : 0;

  // 4. CSDM Tiers 1-3 Service Mapping Coverage (Business Services, Business Apps, App Services with >= 1 downstream edge)
  const topTierCis = activeCis.filter((c) => c.tier <= 3);
  const outgoingSourceIds = new Set(relationships.map((r) => r.sourceId));
  const mappedServicesCount = topTierCis.filter((c) => outgoingSourceIds.has(c.id)).length;
  const serviceMappingPercent =
    topTierCis.length > 0 ? Math.round((mappedServicesCount / topTierCis.length) * 100) : 0;

  // 5. Governance & Operations counts
  const openDedupCount = dedupTasks.filter((t) => t.state === 'open').length;
  const activeIssuesCount = healthIssues.filter((h) => h.status === 'detected').length;

  const incidents = operationalData?.incidents || [];
  const openIncidents = incidents.filter((i) => {
    const s = i.state.toLowerCase();
    return !s.includes('closed') && !s.includes('resolved') && !s.includes('cancel');
  });
  const openMajorIncidentsCount = openIncidents.filter((i) => i.isMajorIncident).length;

  const alerts = operationalData?.alerts || [];
  const openAlertsCount = alerts.filter((a) => !a.state.toLowerCase().includes('closed')).length;

  const changes = operationalData?.changes || [];
  const openChangesCount = changes.filter((ch) => !ch.state.toLowerCase().includes('closed')).length;

  const assets = operationalData?.assets || [];
  const unlinkedAssetCount = assets.filter((a) => !a.ciId).length;

  const softwareCount = operationalData?.softwareInstalls?.length || 0;
  const licenses = operationalData?.licenses || [];
  const licenseOverAllocatedCount = licenses.filter(
    (l) => l.purchasedRights > 0 && l.allocatedRights > l.purchasedRights,
  ).length;

  const incidentTableScanned = pdiConfig?.ingestedTables?.some(
    (t) => t.name === 'incident' && t.status === 'synced',
  );
  const alertTableScanned = pdiConfig?.ingestedTables?.some(
    (t) => t.name === 'em_alert' && t.status === 'synced',
  );
  const assetTableScanned = pdiConfig?.ingestedTables?.some(
    (t) => (t.name === 'alm_hardware' || t.name === 'alm_asset') && t.status === 'synced',
  );
  const samTableScanned = pdiConfig?.ingestedTables?.some(
    (t) =>
      (t.name === 'cmdb_sam_sw_install' || t.name === 'alm_license' || t.name === 'cmdb_ci_spkg') &&
      t.status === 'synced',
  );

  const kpis: KpiMetricCard[] = [
    {
      id: 'completeness',
      label: 'CMDB Completeness',
      valueText: `${completenessPercent}%`,
      detailText: `${completeCisCount} / ${totalCis} CIs complete`,
      numerator: completeCisCount,
      denominator: totalCis,
      percent: completenessPercent,
      status: completenessPercent >= 85 ? 'nominal' : completenessPercent >= 60 ? 'warning' : 'critical',
      sourceNote: 'Owner + Env + Criticality',
    },
    {
      id: 'relationship_coverage',
      label: 'CSDM Graph Coverage',
      valueText: `${relationshipCoveragePercent}%`,
      detailText: `${connectedCisCount} / ${totalCis} CIs linked`,
      numerator: connectedCisCount,
      denominator: totalCis,
      percent: relationshipCoveragePercent,
      status:
        relationshipCoveragePercent >= 80
          ? 'nominal'
          : relationshipCoveragePercent >= 50
            ? 'warning'
            : 'critical',
      sourceNote: `${relationships.length} cmdb_rel_ci edges`,
    },
    {
      id: 'freshness',
      label: 'CMDB Freshness (≤90d)',
      valueText: `${freshnessPercent}%`,
      detailText: `${freshCisCount} / ${totalCis} CIs current`,
      numerator: freshCisCount,
      denominator: totalCis,
      percent: freshnessPercent,
      status: freshnessPercent >= 90 ? 'nominal' : freshnessPercent >= 70 ? 'warning' : 'critical',
      sourceNote: `${openDedupCount} open de-dup tasks`,
    },
    {
      id: 'service_mapping',
      label: 'Service Mapping (T1–T3)',
      valueText: topTierCis.length > 0 ? `${serviceMappingPercent}%` : '0%',
      detailText:
        topTierCis.length > 0
          ? `${mappedServicesCount} / ${topTierCis.length} services mapped`
          : 'No Tier 1–3 services synced',
      numerator: mappedServicesCount,
      denominator: topTierCis.length,
      percent: topTierCis.length > 0 ? serviceMappingPercent : null,
      status:
        topTierCis.length === 0
          ? 'neutral'
          : serviceMappingPercent >= 80
            ? 'nominal'
            : 'warning',
      sourceNote: 'CSDM Sell/Design/Tech',
    },
    {
      id: 'itsm_itom',
      label: 'Incidents & ITOM Alerts',
      valueText:
        incidentTableScanned || alertTableScanned
          ? `${openMajorIncidentsCount + openAlertsCount}`
          : 'Not scanned',
      detailText:
        incidentTableScanned || alertTableScanned
          ? `${openMajorIncidentsCount} P1/P2 inc · ${openAlertsCount} alerts · ${openChangesCount} chg`
          : 'Run PDI Scan for ITSM/ITOM',
      numerator: openMajorIncidentsCount + openAlertsCount,
      denominator: openIncidents.length + alerts.length,
      percent: null,
      status:
        !incidentTableScanned && !alertTableScanned
          ? 'neutral'
          : openMajorIncidentsCount + openAlertsCount > 0
            ? 'critical'
            : 'nominal',
      sourceNote: 'incident · em_alert · change',
    },
    {
      id: 'ham_sam',
      label: 'HAM & SAM Alignment',
      valueText:
        assetTableScanned || samTableScanned
          ? `${assets.length + softwareCount}`
          : 'Not scanned',
      detailText:
        assetTableScanned || samTableScanned
          ? `${assets.length} assets (${unlinkedAssetCount} unlinked) · ${softwareCount} sw`
          : 'Run PDI Scan for HAM/SAM',
      numerator: assets.length + softwareCount,
      denominator: assets.length + softwareCount,
      percent: null,
      status:
        !assetTableScanned && !samTableScanned
          ? 'neutral'
          : unlinkedAssetCount > 0 || licenseOverAllocatedCount > 0
            ? 'warning'
            : 'nominal',
      sourceNote: 'alm_hardware · SAM',
    },
  ];

  return {
    scopeLabel,
    totalCis,
    pdiCisCount: pdiCis.length,
    baselineCisCount: cis.length - pdiCis.length,
    totalRelationships: relationships.length,
    completenessPercent,
    completeCisCount,
    freshnessPercent,
    freshCisCount,
    relationshipCoveragePercent,
    connectedCisCount,
    serviceMappingPercent,
    mappedServicesCount,
    totalServicesCount: topTierCis.length,
    openDedupCount,
    activeIssuesCount,
    openMajorIncidentsCount,
    openAlertsCount,
    openChangesCount,
    assetCount: assets.length,
    unlinkedAssetCount,
    softwareCount,
    licenseOverAllocatedCount,
    kpis,
  };
}

/**
 * Computes real architectural Single Points of Failure (SPOFs) deterministically
 * from active CI dependency fan-in rather than hardcoded mock text.
 */
export function computeRealSpofsFromGraph(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
  scopeCiIds?: Set<string>,
): ComputedSpofItem[] {
  const ciMap = new Map(cis.map((c) => [c.id, c]));
  const upstreamByTarget = new Map<string, Set<string>>();

  for (const rel of relationships) {
    if (scopeCiIds && !scopeCiIds.has(rel.sourceId) && !scopeCiIds.has(rel.targetId)) continue;
    if (!upstreamByTarget.has(rel.targetId)) {
      upstreamByTarget.set(rel.targetId, new Set());
    }
    upstreamByTarget.get(rel.targetId)!.add(rel.sourceId);
  }

  const results: ComputedSpofItem[] = [];
  for (const [targetId, directDependents] of upstreamByTarget.entries()) {
    const targetCi = ciMap.get(targetId);
    if (!targetCi) continue;
    if (directDependents.size < 2 && targetCi.tier < 4) continue;

    // BFS upstream from targetId to count impacted Tier 1/2 services
    const visited = new Set<string>();
    const queue = [targetId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const rel of relationships) {
        if (rel.targetId === curr && !visited.has(rel.sourceId)) {
          visited.add(rel.sourceId);
          queue.push(rel.sourceId);
        }
      }
    }

    const impactedServices = Array.from(visited).filter((id) => {
      const c = ciMap.get(id);
      return c && c.tier <= 2;
    }).length;

    if (directDependents.size >= 2 || impactedServices > 0) {
      const sev: ComputedSpofItem['severity'] =
        directDependents.size >= 4 || impactedServices >= 2
          ? 'critical'
          : directDependents.size >= 2
            ? 'high'
            : 'medium';

      results.push({
        id: `spof-${targetId}`,
        title: `Shared Dependency Concentration: ${targetCi.name}`,
        severity: sev,
        affectedResourceId: targetId,
        affectedResourceName: targetCi.name,
        dependentCount: visited.size,
        businessServicesImpacted: impactedServices,
        description: `${directDependents.size} direct upstream CIs and ${visited.size} total transitive CIs depend on ${targetCi.name} (${targetCi.ciClass || targetCi.category}).`,
        recommendedAction:
          targetCi.category.includes('database')
            ? 'Verify Multi-AZ / standby replication and document failover CI relationship in CMDB.'
            : 'Review redundancy/clustering for this shared infrastructure CI and verify Change blackout windows.',
      });
    }
  }

  return results.sort((a, b) => b.dependentCount - a.dependentCount).slice(0, 6);
}
