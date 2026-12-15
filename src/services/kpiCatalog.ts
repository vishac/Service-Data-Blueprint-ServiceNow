/**
 * Unified Canonical CMDB / CSDM 4->5+ KPI & Formula Engine
 *
 * Single source of truth shared by backend APIs, PostgreSQL daily/weekly/monthly trend snapshots
 * and the Unified RBAC KPI Dashboard.
 *
 * Guarantees:
 * - "actual" KPIs use 100% deterministic math over verified telemetry — never guessed.
 * - "ai_estimated" KPIs represent semantic / probabilistic signals (e.g. Watermelon truth gaps,
 *   ownership inference, semantic relabeling) and always carry confidence + human-review flags.
 * - Every KPI exposes its exact formula, numerator, denominator, source tables, ServiceNow
 *   Brazil native AI equivalent, regulatory tags (GDPR/DORA/NIS2/EU_AI_ACT) and RBAC scope.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import type { CustomerTableExceptionRecord, EnterpriseRole } from '../types/enterprise';
import { computeAssurance } from './assurance';
import { analyzeCsdm4To5Migration } from './csdmMigrationAnalyzer';
import { assessInstanceBrazilCapabilities, type InstanceBrazilAssessment } from './brazilCapabilities';
import { APP_CATEGORIES, SERVICE_CATEGORIES, buildAdjacency, hasText, isHighRiskChange, openChanges, openIncidents, pct, scopeCis, walk } from './insightGraph';

export type UnifiedKpiTier = 'Strategic' | 'Tactical' | 'Operational' | 'Regulatory' | 'AI_Signal';
export type UnifiedKpiKind = 'actual' | 'ai_estimated';
export type UnifiedKpiStatus = 'ok' | 'watch' | 'act' | 'unknown';
export type RegulatoryTag = 'DORA' | 'NIS2' | 'GDPR' | 'EU_AI_ACT';

export interface UnifiedKpiMetric {
  id: string;
  name: string;
  tier: UnifiedKpiTier;
  kind: UnifiedKpiKind;
  formula: string;
  numeratorLabel: string;
  denominatorLabel: string;
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  exceptionAdjustedValue: number | null;
  unit: '%' | 'count' | 'hours' | 'ratio';
  status: UnifiedKpiStatus;
  confidence: 'Deterministic (100%)' | 'High' | 'Medium' | 'Low';
  requiresHumanReview: boolean;
  sourceTables: string[];
  serviceNowBrazilEquivalent: string;
  regulatoryTags: RegulatoryTag[];
  allowedRoles: EnterpriseRole[];
  provenanceNote: string;
  gapActionHint?: string;
}

export interface JointMiningCorrelations {
  mttrLinkedHours: number | null;
  mttrUnlinkedHours: number | null;
  mttrDeltaHours: number | null;
  linkedReassignmentAvg: number | null;
  unlinkedReassignmentAvg: number | null;
  changeCollisionCount: number;
  changeInducedIncidentCount: number;
  emergencyChangeCount: number;
  problemLinkedToCiCount: number;
  problemTotalCount: number;
  ghostOwnerCiCount: number;
  inactiveOwnerCount: number;
  emptySupportGroupCount: number;
  sgcFlipFlopClassCount: number;
  serviceMapMappedServices: number;
  serviceMapTotalServices: number;
}

export interface UnifiedKpiDashboardResult {
  generatedAt: string;
  instanceHost: string;
  releaseFamily: string;
  csdmVersion: CsdmVersion;
  scopeLabel: string;
  dataTrustLevel: 'live' | 'reference';
  totalCis: number;
  totalRelationships: number;
  brazilAssessment: InstanceBrazilAssessment;
  miningCorrelations: JointMiningCorrelations;
  kpis: UnifiedKpiMetric[];
  summaryByTier: Record<UnifiedKpiTier, { total: number; actual: number; aiEstimated: number; ok: number; watch: number; act: number; unknown: number }>;
}

const ALL_ROLES: EnterpriseRole[] = ['admin', 'project_manager', 'cmdb_consultant', 'viewer'];
const OPS_AND_LEADERS: EnterpriseRole[] = ['admin', 'project_manager', 'cmdb_consultant'];
const TECH_ROLES: EnterpriseRole[] = ['admin', 'cmdb_consultant'];

function statusThreshold(val: number | null, okMin: number, watchMin: number, inverse = false): UnifiedKpiStatus {
  if (val === null || !Number.isFinite(val)) return 'unknown';
  if (inverse) {
    if (val <= okMin) return 'ok';
    if (val <= watchMin) return 'watch';
    return 'act';
  }
  if (val >= okMin) return 'ok';
  if (val >= watchMin) return 'watch';
  return 'act';
}

function avgHoursBetween(startRaw?: string, endRaw?: string): number | null {
  if (!startRaw || !endRaw) return null;
  const s = new Date(startRaw.includes('T') ? startRaw : `${startRaw.replace(' ', 'T')}Z`);
  const e = new Date(endRaw.includes('T') ? endRaw : `${endRaw.replace(' ', 'T')}Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e.getTime() < s.getTime()) return null;
  return (e.getTime() - s.getTime()) / 3600000;
}

export function computeUnifiedKpiDashboard(params: {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies?: DataManagerPolicy[];
  pdiConfig: PdiConfig;
  operationalData?: PdiOperationalData;
  tableExceptions?: CustomerTableExceptionRecord[];
  csdmVersion?: CsdmVersion;
  now?: Date;
}): UnifiedKpiDashboardResult {
  const {
    cis,
    relationships,
    healthIssues,
    dedupTasks,
    dataPolicies = [],
    pdiConfig,
    operationalData,
    tableExceptions = [],
    csdmVersion,
    now = new Date(),
  } = params;

  const activeCsdmVersion: CsdmVersion =
    csdmVersion ||
    pdiConfig.frameworkDetection?.confirmedVersion ||
    pdiConfig.frameworkDetection?.detectedVersion ||
    'csdm5';

  const scoped = scopeCis(cis, pdiConfig);
  const totalCis = scoped.length;
  const byId = new Map(scoped.map((c) => [c.id, c]));
  const adj = buildAdjacency(relationships);
  const isLive = Boolean(pdiConfig.connected && scoped.some((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi'));
  const instanceHost = (() => {
    try {
      const u = String(pdiConfig.instanceUrl || '').trim();
      return u ? new URL(u.startsWith('http') ? u : `https://${u}`).host.toLowerCase() : 'reference-data';
    } catch {
      return pdiConfig.instanceUrl || 'reference-data';
    }
  })();

  const approvedExceptions = tableExceptions.filter(
    (ex) => ex.status === 'approved' && (ex.csdmVersion === 'both' || ex.csdmVersion === activeCsdmVersion),
  );
  const exemptedSet = new Set(approvedExceptions.map((ex) => ex.tableName));

  const assurance = computeAssurance({ cis, relationships, operationalData, pdiConfig, now });
  const migration = analyzeCsdm4To5Migration({
    cis: scoped,
    relationships,
    operationalData: operationalData || {
      incidents: [],
      changes: [],
      problems: [],
      alerts: [],
      discoveryStatuses: [],
      assets: [],
      softwareInstalls: [],
      licenses: [],
      relTypes: [],
      knowledgeArticles: [],
      locations: [],
      subscribers: [],
    },
    pdiConfig,
    dedupTasks,
    healthIssues,
    tableExceptions,
  });
  const brazilAssessment = assessInstanceBrazilCapabilities(pdiConfig, operationalData);

  // Connected CIs & cross-tier links
  const connectedIds = new Set<string>();
  const crossTierIds = new Set<string>();
  for (const r of relationships) {
    connectedIds.add(r.sourceId);
    connectedIds.add(r.targetId);
    const s = byId.get(r.sourceId);
    const t = byId.get(r.targetId);
    if (s && t && s.tier !== t.tier) {
      crossTierIds.add(s.id);
      crossTierIds.add(t.id);
    }
  }

  // Core CMDB 3Cs
  const completeCis = scoped.filter(
    (c) =>
      hasText(c.owner) &&
      (hasText(c.supportGroup) || hasText(c.costCenter)) &&
      c.environment !== 'unspecified' &&
      c.criticality !== 'unspecified',
  ).length;
  const completeAdjusted = scoped.filter((c) => {
    const srcTbl = String(c.attributes?.sourceTable || c.ciClass || '');
    if (srcTbl && exemptedSet.has(srcTbl)) return true;
    const exemptMeta = exemptedSet.has('cmn_cost_center') || exemptedSet.has('sys_user_group');
    return (
      hasText(c.owner) &&
      (hasText(c.supportGroup) || hasText(c.costCenter) || exemptMeta) &&
      c.environment !== 'unspecified' &&
      c.criticality !== 'unspecified'
    );
  }).length;
  const completenessPct = pct(completeCis, totalCis);
  const completenessAdjPct = pct(completeAdjusted, totalCis);

  const nonOrphanCis = scoped.filter((c) => connectedIds.has(c.id)).length;
  const nonOrphanPct = pct(nonOrphanCis, totalCis);

  const freshCis = scoped.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) <= 90).length;
  const freshPct = pct(freshCis, totalCis);

  const openDedupCount =
    operationalData?.liveAggregates?.reconcileDuplicateTaskOpen ??
    dedupTasks.filter((t) => t.state === 'open').length;

  const automatedDiscoveryCis = scoped.filter(
    (c) => hasText(c.discoverySource) && !String(c.discoverySource).toLowerCase().includes('manual'),
  ).length;
  const automatedDiscoveryPct = pct(automatedDiscoveryCis, totalCis);

  // CSDM structural metrics
  const bizApps = scoped.filter((c) => APP_CATEGORIES.has(c.category));
  const bizAppsLinkedToServices = bizApps.filter((ba) =>
    relationships.some((r) => {
      if (r.sourceId !== ba.id && r.targetId !== ba.id) return false;
      const other = byId.get(r.sourceId === ba.id ? r.targetId : r.sourceId);
      return Boolean(other && (SERVICE_CATEGORIES.has(other.category) || other.domain === 'manage_technical_services' || other.domain === 'sell_consume'));
    }),
  ).length;
  const baToServicePct = pct(bizAppsLinkedToServices, bizApps.length);

  const servicesAndApps = scoped.filter((c) => SERVICE_CATEGORIES.has(c.category) || APP_CATEGORIES.has(c.category));
  const servicesMappedToInfra = servicesAndApps.filter((s) =>
    Array.from(walk(s.id, adj.down, 2000)).some((id) => (byId.get(id)?.tier ?? 0) >= 4),
  ).length;
  const serviceToInfraPct = pct(servicesMappedToInfra, servicesAndApps.length);

  const lifeCyclePopulated =
    operationalData?.liveAggregates?.lifeCyclePopulatedCount ??
    scoped.filter((c) => hasText(c.lifeCycleStage) && hasText(c.lifeCycleStageStatus)).length;
  const lifeCycleTotal =
    operationalData?.liveAggregates
      ? operationalData.liveAggregates.lifeCyclePopulatedCount + operationalData.liveAggregates.lifeCycleEmptyCount
      : totalCis;
  const lifeCyclePct = pct(lifeCyclePopulated, lifeCycleTotal);

  // Joint Mining: Incidents + Changes + Problems + Users/Groups + SGC + HAM/SAM
  const incidents = operationalData?.incidents || [];
  const changes = operationalData?.changes || [];
  const problems = operationalData?.problems || [];
  const alerts = operationalData?.alerts || [];
  const assets = operationalData?.assets || [];

  const linkedIncidents = incidents.filter((i) => hasText(i.cmdbCiId) || hasText(i.businessServiceId));
  const incidentBindingPct = pct(linkedIncidents.length, incidents.length);

  let linkedHoursSum = 0;
  let linkedHoursCount = 0;
  let unlinkedHoursSum = 0;
  let unlinkedHoursCount = 0;
  let linkedReassignSum = 0;
  let linkedReassignCount = 0;
  let unlinkedReassignSum = 0;
  let unlinkedReassignCount = 0;

  for (const inc of incidents) {
    const resolvedAt = (inc as any).resolvedAt as string | undefined;
    const hrs = avgHoursBetween(inc.openedAt, resolvedAt);
    const isLinked = hasText(inc.cmdbCiId) || hasText(inc.businessServiceId);
    if (hrs !== null) {
      if (isLinked) {
        linkedHoursSum += hrs;
        linkedHoursCount++;
      } else {
        unlinkedHoursSum += hrs;
        unlinkedHoursCount++;
      }
    }
    const hops = Number((inc as any).reassignmentCount);
    if (Number.isFinite(hops)) {
      if (isLinked) {
        linkedReassignSum += hops;
        linkedReassignCount++;
      } else {
        unlinkedReassignSum += hops;
        unlinkedReassignCount++;
      }
    }
  }
  const mttrLinkedHours = linkedHoursCount > 0 ? Math.round((linkedHoursSum / linkedHoursCount) * 10) / 10 : null;
  const mttrUnlinkedHours = unlinkedHoursCount > 0 ? Math.round((unlinkedHoursSum / unlinkedHoursCount) * 10) / 10 : null;
  const mttrDeltaHours =
    mttrLinkedHours !== null && mttrUnlinkedHours !== null
      ? Math.round((mttrUnlinkedHours - mttrLinkedHours) * 10) / 10
      : null;

  const openIncs = openIncidents(operationalData);
  const openChgs = openChanges(operationalData);
  const openIncCiIds = new Set(openIncs.map((i) => i.cmdbCiId).filter(Boolean) as string[]);
  const openProbCiIds = new Set(problems.filter((p) => !p.state.toLowerCase().includes('closed')).map((p) => p.cmdbCiId).filter(Boolean) as string[]);
  const changeCollisionCount = openChgs.filter(
    (c) => c.cmdbCiId && (openIncCiIds.has(c.cmdbCiId) || openProbCiIds.has(c.cmdbCiId)),
  ).length;
  const changeInducedIncidentCount = changes.filter(
    (c) => isHighRiskChange(c) && c.cmdbCiId && openIncCiIds.has(c.cmdbCiId),
  ).length;
  const emergencyChangeCount = changes.filter((c) => c.type.toLowerCase().includes('emergency')).length;
  const changesWithCi = changes.filter((c) => hasText(c.cmdbCiId)).length;
  const changeBindingPct = pct(changesWithCi, changes.length);

  const problemLinkedToCiCount = problems.filter((p) => hasText(p.cmdbCiId)).length;
  const problemBindingPct = pct(problemLinkedToCiCount, problems.length);

  const hamLinked = assets.filter((a) => hasText(a.ciId)).length;
  const hamLinkedPct = pct(hamLinked, assets.length);

  const inactiveOwnerCount = migration.foundationAudit.inactiveOwnerCount;
  const emptySupportGroupCount = migration.foundationAudit.emptySupportGroupsCount;
  const ghostOwnerCiCount = migration.foundationAudit.missingOwnerCount + inactiveOwnerCount;

  const sgcFlipFlopClassCount = migration.multiSourceOverlaps.filter(
    (m) => m.sources.length > 1 && m.duplicateNameCollisions > 0,
  ).length;

  // AI-Delivered Signals (probabilistic / semantic — explicitly tagged)
  const completeButSuspectOwner = scoped.filter((c) => {
    if (!hasText(c.owner) || !hasText(c.supportGroup)) return false;
    const ciIncs = incidents.filter((i) => i.cmdbCiId === c.id && hasText(i.assignmentGroup));
    if (ciIncs.length === 0) return false;
    return ciIncs.some((i) => i.assignmentGroup!.trim().toLowerCase() !== c.supportGroup!.trim().toLowerCase());
  }).length;
  const completeWithIncidents = scoped.filter(
    (c) => hasText(c.owner) && hasText(c.supportGroup) && incidents.some((i) => i.cmdbCiId === c.id && hasText(i.assignmentGroup)),
  ).length;
  const watermelonTruthGapPct = pct(completeButSuspectOwner, completeWithIncidents);

  const unownedCisCount = scoped.filter((c) => !hasText(c.owner) || !hasText(c.supportGroup)).length;
  const highConfidenceOwnerCandidates = migration.ownershipCandidates.filter((o) => o.confidence === 'High').length;
  const ownerInferencePct = pct(highConfidenceOwnerCandidates, unownedCisCount);

  const semanticHighConfCount = migration.semanticCandidates.filter((s) => s.confidence === 'High').length;
  const semanticRelabelReadinessPct = pct(semanticHighConfCount, migration.semanticCandidates.length);

  const aiAssetsCount = scoped.filter((c) =>
    (c.ciClass || '').toLowerCase().includes('_ai') || (c.ciClass || '').toLowerCase().includes('ai_'),
  ).length;
  const aiAssetsGoverned = scoped.filter(
    (c) =>
      ((c.ciClass || '').toLowerCase().includes('_ai') || (c.ciClass || '').toLowerCase().includes('ai_')) &&
      hasText(c.owner) &&
      c.criticality !== 'unspecified',
  ).length;
  const aiAssetTraceabilityPct = pct(aiAssetsGoverned, aiAssetsCount);

  const kpis: UnifiedKpiMetric[] = [
    // ---- ACTUAL: CMDB HEALTH & GOVERNANCE ----
    {
      id: 'KPI-CMDB-01',
      name: 'CMDB Completeness (Owner, Support/Cost, Env, Criticality)',
      tier: 'Operational',
      kind: 'actual',
      formula: '(CIs with owned_by AND (support_group OR cost_center) AND environment != unspecified AND criticality != unspecified) / Total Evaluated CIs × 100',
      numeratorLabel: 'Complete CIs',
      denominatorLabel: 'Evaluated CIs',
      numerator: completeCis,
      denominator: totalCis,
      value: completenessPct,
      exceptionAdjustedValue: completenessAdjPct,
      unit: '%',
      status: statusThreshold(completenessPct, 85, 65),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'cmn_cost_center', 'sys_user_group'],
      serviceNowBrazilEquivalent: 'CMDB Workspace Health — Completeness & CMDB Health Metrics Manager AI Agent',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${completeCis} of ${totalCis} CIs complete (${approvedExceptions.length} table exceptions evaluated).`,
    },
    {
      id: 'KPI-CMDB-02',
      name: 'CMDB Non-Orphan Relationship Coverage',
      tier: 'Operational',
      kind: 'actual',
      formula: '(CIs participating in >= 1 cmdb_rel_ci edge) / Total Evaluated CIs × 100',
      numeratorLabel: 'Connected CIs',
      denominatorLabel: 'Evaluated CIs',
      numerator: nonOrphanCis,
      denominator: totalCis,
      value: nonOrphanPct,
      exceptionAdjustedValue: nonOrphanPct,
      unit: '%',
      status: statusThreshold(nonOrphanPct, 85, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'cmdb_rel_ci'],
      serviceNowBrazilEquivalent: 'CMDB Workspace Health — Correctness (Orphans)',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${nonOrphanCis} of ${totalCis} CIs have at least one relationship edge (${relationships.length} total edges).`,
    },
    {
      id: 'KPI-CMDB-03',
      name: 'CMDB Operational Freshness (<= 90 Days)',
      tier: 'Operational',
      kind: 'actual',
      formula: '(CIs updated/discovered within <= 90 days) / Total Evaluated CIs × 100',
      numeratorLabel: 'Fresh CIs (<=90d)',
      denominatorLabel: 'Evaluated CIs',
      numerator: freshCis,
      denominator: totalCis,
      value: freshPct,
      exceptionAdjustedValue: freshPct,
      unit: '%',
      status: statusThreshold(freshPct, 90, 75),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'discovery_status'],
      serviceNowBrazilEquivalent: 'CMDB Workspace Health — Correctness (Staleness)',
      regulatoryTags: ['DORA', 'NIS2', 'GDPR'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${freshCis} of ${totalCis} CIs refreshed within 90 days.`,
    },
    {
      id: 'KPI-CMDB-04',
      name: 'Open IRE De-duplication Task Backlog',
      tier: 'Operational',
      kind: 'actual',
      formula: 'COUNT(reconcile_duplicate_task WHERE state = open)',
      numeratorLabel: 'Open Dedup Tasks',
      denominatorLabel: 'Total CIs',
      numerator: openDedupCount,
      denominator: totalCis || null,
      value: openDedupCount,
      exceptionAdjustedValue: openDedupCount,
      unit: 'count',
      status: statusThreshold(openDedupCount, 0, 15, true),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['reconcile_duplicate_task', 'duplicate_audit_result'],
      serviceNowBrazilEquivalent: 'Dynamic IRE & Duplicate CI Remediator AI Agent',
      regulatoryTags: ['NIS2'],
      allowedRoles: TECH_ROLES,
      provenanceNote: `${openDedupCount} open duplicate tasks (ServiceNow prohibits auto-merging without steward review).`,
    },
    {
      id: 'KPI-CMDB-05',
      name: 'Automated Discovery & SGC Ingestion Ratio',
      tier: 'Operational',
      kind: 'actual',
      formula: "(CIs with non-empty discovery_source AND discovery_source != 'Manual') / Total Evaluated CIs × 100",
      numeratorLabel: 'Automated CIs',
      denominatorLabel: 'Evaluated CIs',
      numerator: automatedDiscoveryCis,
      denominator: totalCis,
      value: automatedDiscoveryPct,
      exceptionAdjustedValue: automatedDiscoveryPct,
      unit: '%',
      status: statusThreshold(automatedDiscoveryPct, 85, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'sys_object_source', 'discovery_status'],
      serviceNowBrazilEquivalent: 'CMDB Workspace (absorbs deprecated Service Graph Workspace in Brazil) & SGC Diagnosis Skill',
      regulatoryTags: ['NIS2', 'DORA'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${automatedDiscoveryCis} of ${totalCis} CIs populated via automated Discovery or SGC.`,
    },

    // ---- ACTUAL: CSDM 4 -> 5 STRUCTURAL & LIFECYCLE ----
    {
      id: 'KPI-CSDM-01',
      name: 'Crawl: Business Application to Application Service / Service Instance Linkage',
      tier: 'Strategic',
      kind: 'actual',
      formula: '(Business Applications linked via cmdb_rel_ci to >= 1 Service Instance / App Service) / Total Business Applications × 100',
      numeratorLabel: 'Linked Business Apps',
      denominatorLabel: 'Total Business Apps',
      numerator: bizAppsLinkedToServices,
      denominator: bizApps.length,
      value: baToServicePct,
      exceptionAdjustedValue: baToServicePct,
      unit: '%',
      status: statusThreshold(baToServicePct, 85, 50),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci_business_app', 'cmdb_ci_service_auto', 'cmdb_ci_service_discovered', 'cmdb_rel_ci'],
      serviceNowBrazilEquivalent: 'CSDM Data Foundations Dashboard (sn_getwell) & Business Application Candidate Agent',
      regulatoryTags: ['DORA'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${bizAppsLinkedToServices} of ${bizApps.length} Business Applications linked to operational services.`,
    },
    {
      id: 'KPI-CSDM-02',
      name: 'Walk/Run: End-to-End Service-to-Infrastructure Impact Visibility',
      tier: 'Strategic',
      kind: 'actual',
      formula: '(Services & Apps with downstream cmdb_rel_ci / svc_ci_assoc path reaching Tier 4+ Infrastructure) / Total Services & Apps × 100',
      numeratorLabel: 'Mapped Services & Apps',
      denominatorLabel: 'Total Services & Apps',
      numerator: servicesMappedToInfra,
      denominator: servicesAndApps.length,
      value: serviceToInfraPct,
      exceptionAdjustedValue: serviceToInfraPct,
      unit: '%',
      status: statusThreshold(serviceToInfraPct, 80, 50),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci_service_business', 'service_offering', 'cmdb_ci_service_auto', 'svc_ci_assoc', 'cmdb_rel_ci'],
      serviceNowBrazilEquivalent: 'Service Mapping, Brazil Service Instance Wizard & BA-to-Infra AI Specialist',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${servicesMappedToInfra} of ${servicesAndApps.length} services/apps map down to infrastructure.`,
    },
    {
      id: 'KPI-CSDM-03',
      name: 'CSDM 5 Unified Life Cycle Adoption (PI 2.0)',
      tier: 'Tactical',
      kind: 'actual',
      formula: '(CIs with life_cycle_stage AND life_cycle_stage_status populated) / Total Evaluated CIs × 100',
      numeratorLabel: 'Life Cycle Populated CIs',
      denominatorLabel: 'Evaluated CIs',
      numerator: lifeCyclePopulated,
      denominator: lifeCycleTotal,
      value: lifeCyclePct,
      exceptionAdjustedValue: lifeCyclePct,
      unit: '%',
      status: statusThreshold(lifeCyclePct, 80, 40),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'life_cycle_stage', 'life_cycle_stage_status', 'life_cycle_mapping'],
      serviceNowBrazilEquivalent: 'Brazil Life Cycle Sync & CMDB Life Cycle Manager AI Agent',
      regulatoryTags: ['DORA', 'GDPR'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `Release: ${brazilAssessment.profile.family}. ${lifeCyclePopulated} of ${lifeCycleTotal} CIs carry unified Life Cycle stage/status.`,
    },

    // ---- ACTUAL: JOINT MINING ACROSS ITSM + USERS + SGC + HAM ----
    {
      id: 'KPI-OPS-01',
      name: 'Incident CI / Business Service Binding Rate',
      tier: 'Tactical',
      kind: 'actual',
      formula: '(Incidents with non-empty cmdb_ci OR business_service) / Total Incidents × 100',
      numeratorLabel: 'CI/Service-Linked Incidents',
      denominatorLabel: 'Total Incidents',
      numerator: linkedIncidents.length,
      denominator: incidents.length,
      value: incidentBindingPct,
      exceptionAdjustedValue: incidentBindingPct,
      unit: '%',
      status: statusThreshold(incidentBindingPct, 80, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['incident', 'cmdb_ci', 'cmdb_ci_service_business'],
      serviceNowBrazilEquivalent: 'Now Assist ITSM Incident Summarization & Routing Gate',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${linkedIncidents.length} of ${incidents.length} incidents bind to a CI or Business Service.`,
    },
    {
      id: 'KPI-OPS-02',
      name: 'Change Request CI Binding & Collision Exposure',
      tier: 'Tactical',
      kind: 'actual',
      formula: '(Changes with non-empty cmdb_ci) / Total Changes × 100',
      numeratorLabel: 'CI-Linked Changes',
      denominatorLabel: 'Total Changes',
      numerator: changesWithCi,
      denominator: changes.length,
      value: changeBindingPct,
      exceptionAdjustedValue: changeBindingPct,
      unit: '%',
      status: statusThreshold(changeBindingPct, 85, 65),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['change_request', 'incident', 'problem', 'cmdb_ci'],
      serviceNowBrazilEquivalent: 'Change Risk & Collision Assessment',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${changesWithCi}/${changes.length} changes linked to CIs; ${changeCollisionCount} open change collisions with active incidents/problems.`,
    },
    {
      id: 'KPI-OPS-03',
      name: 'Problem Root-Cause CI Linkage',
      tier: 'Tactical',
      kind: 'actual',
      formula: '(Problems with non-empty cmdb_ci) / Total Problems × 100',
      numeratorLabel: 'CI-Linked Problems',
      denominatorLabel: 'Total Problems',
      numerator: problemLinkedToCiCount,
      denominator: problems.length,
      value: problemBindingPct,
      exceptionAdjustedValue: problemBindingPct,
      unit: '%',
      status: statusThreshold(problemBindingPct, 80, 50),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['problem', 'cmdb_ci', 'kb_knowledge'],
      serviceNowBrazilEquivalent: 'Problem Management Root-Cause Analysis',
      regulatoryTags: ['DORA'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${problemLinkedToCiCount} of ${problems.length} problems identify a root-cause CI.`,
    },
    {
      id: 'KPI-OPS-04',
      name: 'HAM Hardware Asset-to-CI Reconciliation',
      tier: 'Operational',
      kind: 'actual',
      formula: '(Hardware Assets with non-empty ci reference) / Total Hardware Assets × 100',
      numeratorLabel: 'CI-Linked Assets',
      denominatorLabel: 'Total Assets',
      numerator: hamLinked,
      denominator: assets.length,
      value: hamLinkedPct,
      exceptionAdjustedValue: hamLinkedPct,
      unit: '%',
      status: statusThreshold(hamLinkedPct, 90, 70),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['alm_hardware', 'alm_asset', 'cmdb_ci'],
      serviceNowBrazilEquivalent: 'HAM Asset-CI Synchronization & IRE',
      regulatoryTags: ['NIS2', 'GDPR'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${hamLinked} of ${assets.length} hardware/enterprise assets linked to CMDB CIs.`,
    },
    {
      id: 'KPI-OPS-05',
      name: 'MTTR Advantage on CI-Linked Incidents',
      tier: 'Strategic',
      kind: 'actual',
      formula: 'Avg(resolved_at - opened_at)_unlinked_hours - Avg(resolved_at - opened_at)_linked_hours',
      numeratorLabel: 'Hours Saved per Incident',
      denominatorLabel: 'Baseline (hrs)',
      numerator: mttrDeltaHours,
      denominator: mttrUnlinkedHours,
      value: mttrDeltaHours,
      exceptionAdjustedValue: mttrDeltaHours,
      unit: 'hours',
      status: mttrDeltaHours === null ? 'unknown' : mttrDeltaHours >= 0 ? 'ok' : 'watch',
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['incident', 'cmdb_ci'],
      serviceNowBrazilEquivalent: 'ITSM Performance Analytics / Value Realization',
      regulatoryTags: ['DORA'],
      allowedRoles: ALL_ROLES,
      provenanceNote:
        mttrDeltaHours === null
          ? 'Requires resolved_at and opened_at timestamps on both CI-linked and unlinked incidents.'
          : `CI-linked MTTR: ${mttrLinkedHours}h vs Unlinked MTTR: ${mttrUnlinkedHours}h.`,
    },

    // ---- ACTUAL: REGULATORY ASSURANCE (DORA / NIS2 / EU AI ACT / GDPR) ----
    {
      id: 'KPI-REG-01',
      name: 'DORA Art. 8 Critical Function Evidence Readiness',
      tier: 'Regulatory',
      kind: 'actual',
      formula: '(Critical Services passing owner + support_group + mapped_infra + owned_deps + attested <= 365d + ICT vendor) / Critical Services × 100',
      numeratorLabel: 'Passing Critical Services',
      denominatorLabel: 'Critical Services in Scope',
      numerator: assurance.scores.dora !== null ? Math.round((assurance.scores.dora / 100) * assurance.population.criticalServices) : null,
      denominator: assurance.population.criticalServices || null,
      value: assurance.scores.dora,
      exceptionAdjustedValue: assurance.scores.dora,
      unit: '%',
      status: statusThreshold(assurance.scores.dora, 90, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci_service_business', 'cmdb_ci_business_app', 'cmdb_rel_ci', 'cert_task'],
      serviceNowBrazilEquivalent: 'CMDB Data Certification & Attestation Manager AI Agent',
      regulatoryTags: ['DORA'],
      allowedRoles: ALL_ROLES,
      provenanceNote:
        assurance.regulatoryScope === 'none'
          ? 'Unknown: no service has criticality set (mission_critical / business_critical).'
          : `${assurance.population.criticalServices} critical function(s) evaluated under rule set ${assurance.scoreVersion}.`,
    },
    {
      id: 'KPI-REG-02',
      name: 'NIS2 Asset Inventory & Automated Discovery Readiness',
      tier: 'Regulatory',
      kind: 'actual',
      formula: 'AVG(NIS2 s.12 Service-to-Asset Mapping %, Supporting Infrastructure Discovery %)',
      numeratorLabel: 'Mapped Infra CIs',
      denominatorLabel: 'Total Infra CIs',
      numerator: assurance.infraMappedUp.mapped,
      denominator: assurance.infraMappedUp.total || null,
      value: assurance.scores.nis2,
      exceptionAdjustedValue: assurance.scores.nis2,
      unit: '%',
      status: statusThreshold(assurance.scores.nis2, 90, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci', 'cmdb_rel_ci', 'sys_object_source'],
      serviceNowBrazilEquivalent: 'CMDB Workspace & Discovery',
      regulatoryTags: ['NIS2'],
      allowedRoles: ALL_ROLES,
      provenanceNote: `${assurance.infraMappedUp.mapped} of ${assurance.infraMappedUp.total} infra CIs support a mapped service.`,
    },
    {
      id: 'KPI-REG-03',
      name: 'EU AI Act / SICT AI Asset Traceability Index',
      tier: 'Regulatory',
      kind: 'actual',
      formula: '(AI CIs with named owner AND criticality set) / Total Registered AI Assets × 100',
      numeratorLabel: 'Governed AI Assets',
      denominatorLabel: 'Total AI Assets',
      numerator: aiAssetsGoverned,
      denominator: aiAssetsCount || null,
      value: aiAssetTraceabilityPct,
      exceptionAdjustedValue: aiAssetTraceabilityPct,
      unit: '%',
      status: statusThreshold(aiAssetTraceabilityPct, 95, 70),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci_appl_ai_application', 'cmdb_ci_function_ai', 'alm_ai_system_digital_asset'],
      serviceNowBrazilEquivalent: 'Super Intelligence Control Tower (SICT) & AI Guardian (Brazil)',
      regulatoryTags: ['EU_AI_ACT', 'GDPR'],
      allowedRoles: ALL_ROLES,
      provenanceNote:
        aiAssetsCount === 0
          ? 'No AI CIs synced in current scope (check SICT / alm_ai_system_digital_asset / cmdb_ci_function_ai).'
          : `${aiAssetsGoverned} of ${aiAssetsCount} AI assets have human owner and criticality.`,
    },
    {
      id: 'KPI-REG-04',
      name: 'AI-Agent Safe Execution Gate (Incident, Change, Impact)',
      tier: 'Regulatory',
      kind: 'actual',
      formula: 'AVG(Incident Routing Readiness %, Change Risk Readiness %, Service Impact Readiness %)',
      numeratorLabel: 'Services Passing Gates',
      denominatorLabel: 'Assessed Services',
      numerator: assurance.gates.reduce((s, g) => s + g.passing, 0),
      denominator: assurance.gates.reduce((s, g) => s + g.assessed, 0) || null,
      value: assurance.scores.agentOverall,
      exceptionAdjustedValue: assurance.scores.agentOverall,
      unit: '%',
      status: statusThreshold(assurance.scores.agentOverall, 90, 60),
      confidence: 'Deterministic (100%)',
      requiresHumanReview: false,
      sourceTables: ['cmdb_ci_service_business', 'cmdb_ci_business_app', 'incident', 'cmdb_rel_ci'],
      serviceNowBrazilEquivalent: 'Now Assist / ServiceNow Otto Agent Studio Preconditions',
      regulatoryTags: ['EU_AI_ACT', 'DORA'],
      allowedRoles: ALL_ROLES,
      provenanceNote: assurance.gates.map((g) => `${g.label}: ${g.passing}/${g.assessed}`).join(' · '),
    },

    // ---- AI-DELIVERED / PROBABILISTIC SIGNAL KPIs (ALWAYS HUMAN-GATED) ----
    {
      id: 'KPI-AI-01',
      name: 'Watermelon Truth-Gap Rate (Complete Fields Contradicted by Incidents)',
      tier: 'AI_Signal',
      kind: 'ai_estimated',
      formula: '(Complete CIs whose ci.support_group != actual incident.assignment_group) / Complete CIs with Incidents × 100',
      numeratorLabel: 'Contradicted CIs',
      denominatorLabel: 'Complete CIs w/ Incidents',
      numerator: completeButSuspectOwner,
      denominator: completeWithIncidents || null,
      value: watermelonTruthGapPct,
      exceptionAdjustedValue: watermelonTruthGapPct,
      unit: '%',
      status: statusThreshold(watermelonTruthGapPct, 5, 20, true),
      confidence: 'High',
      requiresHumanReview: true,
      sourceTables: ['cmdb_ci', 'incident', 'sys_user_group'],
      serviceNowBrazilEquivalent: 'Custom Cross-Mining Signal (complements CMDB Health 3Cs)',
      regulatoryTags: ['DORA', 'NIS2'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${completeButSuspectOwner} complete CIs had incidents routed to a different support group.`,
      gapActionHint: 'Review contradicted CIs and align support_group or incident routing rules.',
    },
    {
      id: 'KPI-AI-02',
      name: 'AI Ownership Inference Coverage ("Who Touched It")',
      tier: 'AI_Signal',
      kind: 'ai_estimated',
      formula: '(Unowned CIs with High-Confidence owner candidate from Incident/Change/Asset/Neighbor votes) / Unowned CIs × 100',
      numeratorLabel: 'High-Conf Candidates',
      denominatorLabel: 'Unowned CIs',
      numerator: highConfidenceOwnerCandidates,
      denominator: unownedCisCount || null,
      value: ownerInferencePct,
      exceptionAdjustedValue: ownerInferencePct,
      unit: '%',
      status: statusThreshold(ownerInferencePct, 75, 40),
      confidence: 'Medium',
      requiresHumanReview: true,
      sourceTables: ['cmdb_ci', 'incident', 'change_request', 'alm_asset', 'sys_user'],
      serviceNowBrazilEquivalent: 'CMDB Data Ownership Manager AI Agent (human confirmation required)',
      regulatoryTags: ['DORA', 'EU_AI_ACT'],
      allowedRoles: OPS_AND_LEADERS,
      provenanceNote: `${highConfidenceOwnerCandidates} of ${unownedCisCount} unowned CIs have high-confidence candidate owners from operational history.`,
      gapActionHint: 'Route candidate owners through human attestation queue before updating owned_by.',
    },
    {
      id: 'KPI-AI-03',
      name: 'CSDM 4 → 5 Semantic Relabel Readiness',
      tier: 'AI_Signal',
      kind: 'ai_estimated',
      formula: '(Technical/Application/Business Service CIs classified into CSDM 5 target types with High Confidence) / Evaluated Service CIs × 100',
      numeratorLabel: 'High-Conf Classifications',
      denominatorLabel: 'Service CIs Evaluated',
      numerator: semanticHighConfCount,
      denominator: migration.semanticCandidates.length || null,
      value: semanticRelabelReadinessPct,
      exceptionAdjustedValue: semanticRelabelReadinessPct,
      unit: '%',
      status: statusThreshold(semanticRelabelReadinessPct, 80, 50),
      confidence: 'Medium',
      requiresHumanReview: true,
      sourceTables: ['cmdb_ci_service_technical', 'cmdb_ci_service_discovered', 'cmdb_ci_business_app'],
      serviceNowBrazilEquivalent: 'CSDM 5 Semantic Classifier & Business Application Candidate Agent',
      regulatoryTags: ['EU_AI_ACT'],
      allowedRoles: TECH_ROLES,
      provenanceNote: `${semanticHighConfCount} of ${migration.semanticCandidates.length} service/app records classified with high structural confidence.`,
      gapActionHint: 'Approve semantic relabel candidates in Governance Queue before creating CSDM 5 Service Instances.',
    },
  ];

  const tiers: UnifiedKpiTier[] = ['Strategic', 'Tactical', 'Operational', 'Regulatory', 'AI_Signal'];
  const summaryByTier = {} as UnifiedKpiDashboardResult['summaryByTier'];
  for (const tier of tiers) {
    const list = kpis.filter((k) => k.tier === tier);
    summaryByTier[tier] = {
      total: list.length,
      actual: list.filter((k) => k.kind === 'actual').length,
      aiEstimated: list.filter((k) => k.kind === 'ai_estimated').length,
      ok: list.filter((k) => k.status === 'ok').length,
      watch: list.filter((k) => k.status === 'watch').length,
      act: list.filter((k) => k.status === 'act').length,
      unknown: list.filter((k) => k.status === 'unknown').length,
    };
  }

  return {
    generatedAt: now.toISOString(),
    instanceHost,
    releaseFamily: brazilAssessment.profile.family,
    csdmVersion: activeCsdmVersion,
    scopeLabel: isLive
      ? `Live Instance (${instanceHost})`
      : totalCis === 0
        ? 'No instance connected (0 CIs)'
        : `Offline / Imported (${totalCis} CIs)`,
    dataTrustLevel: isLive ? 'live' : 'reference',
    totalCis,
    totalRelationships: relationships.length,
    brazilAssessment,
    miningCorrelations: {
      mttrLinkedHours,
      mttrUnlinkedHours,
      mttrDeltaHours,
      linkedReassignmentAvg: linkedReassignCount > 0 ? Math.round((linkedReassignSum / linkedReassignCount) * 10) / 10 : null,
      unlinkedReassignmentAvg: unlinkedReassignCount > 0 ? Math.round((unlinkedReassignSum / unlinkedReassignCount) * 10) / 10 : null,
      changeCollisionCount,
      changeInducedIncidentCount,
      emergencyChangeCount,
      problemLinkedToCiCount,
      problemTotalCount: problems.length,
      ghostOwnerCiCount,
      inactiveOwnerCount,
      emptySupportGroupCount,
      sgcFlipFlopClassCount,
      serviceMapMappedServices: servicesMappedToInfra,
      serviceMapTotalServices: servicesAndApps.length,
    },
    kpis,
    summaryByTier,
  };
}

export function filterDashboardByRole(
  dashboard: UnifiedKpiDashboardResult,
  role: EnterpriseRole,
): UnifiedKpiDashboardResult {
  const visibleKpis = dashboard.kpis.filter((k) => k.allowedRoles.includes(role));
  const tiers: UnifiedKpiTier[] = ['Strategic', 'Tactical', 'Operational', 'Regulatory', 'AI_Signal'];
  const summaryByTier = {} as UnifiedKpiDashboardResult['summaryByTier'];
  for (const tier of tiers) {
    const list = visibleKpis.filter((k) => k.tier === tier);
    summaryByTier[tier] = {
      total: list.length,
      actual: list.filter((k) => k.kind === 'actual').length,
      aiEstimated: list.filter((k) => k.kind === 'ai_estimated').length,
      ok: list.filter((k) => k.status === 'ok').length,
      watch: list.filter((k) => k.status === 'watch').length,
      act: list.filter((k) => k.status === 'act').length,
      unknown: list.filter((k) => k.status === 'unknown').length,
    };
  }
  return {
    ...dashboard,
    kpis: visibleKpis,
    summaryByTier,
  };
}
