/**
 * Deterministic ITSM Operations, CSDM Blast-Radius Correlation, Predictive Change Risk
 * and Problem Incident Clustering Engine.
 *
 * Strictly computed from loaded ServiceNow CMDB/CSDM and ITSM telemetry.
 * Zero fabricated counts, zero synthetic fallback records and strictly read-only.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  PdiOperationalData,
  ServiceNowChange,
  ServiceNowIncident,
  ServiceNowProblem,
} from '../types/csdm';
import {
  APP_CATEGORIES,
  SERVICE_CATEGORIES,
  buildAdjacency,
  hasText,
  isHighRiskChange,
  isOpenState,
  walk,
} from './insightGraph';

export interface OperationsBlastRadius {
  rootCi: ConfigurationItem | null;
  impactedCis: ConfigurationItem[];
  impactedServices: ConfigurationItem[];
  criticalCisCount: number;
  unownedCisCount: number;
  regulatoryFlags: string[];
  mapped: boolean;
}

export type ChangeRiskTier = 'Low' | 'Elevated' | 'Critical';

export interface ChangeRiskAssessment {
  changeId: string;
  number: string;
  riskScore: number; // 5-99 deterministic composite
  riskTier: ChangeRiskTier;
  targetCi: ConfigurationItem | null;
  blastRadiusCis: number;
  impactedServicesCount: number;
  criticalCisAffected: number;
  overlappingChangesCount: number;
  activeIncidentsOnChainCount: number;
  hasOwner: boolean;
  regulatoryFlags: string[];
  recommendedAction: string;
  impactedServiceNames: string[];
}

export interface ProblemClusterSummary {
  problem: ServiceNowProblem;
  targetCi: ConfigurationItem | null;
  linkedIncidents: ServiceNowIncident[];
  openIncidentsCount: number;
  p1p2Count: number;
  blastRadiusCis: number;
  impactedServicesCount: number;
  clusterPatternNote: string;
}

const CRITICAL_LEVELS = new Set(['mission_critical', 'business_critical']);

function findMatchingCi(
  cis: ConfigurationItem[],
  ciById: Map<string, ConfigurationItem>,
  ciId?: string,
  ciName?: string,
  serviceId?: string,
  serviceName?: string,
): ConfigurationItem | null {
  for (const candidateId of [ciId, serviceId]) {
    if (!candidateId) continue;
    if (ciById.has(candidateId)) return ciById.get(candidateId)!;
    const prefixed = `sn-${candidateId}`;
    if (ciById.has(prefixed)) return ciById.get(prefixed)!;
  }
  const names = [ciName, serviceName]
    .map((n) => String(n || '').trim().toLowerCase())
    .filter(Boolean);
  if (names.length > 0) {
    for (const ci of cis) {
      if (names.includes(ci.name.trim().toLowerCase())) {
        return ci;
      }
    }
  }
  return null;
}

export function computeOperationsBlastRadius(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
  target: {
    ciId?: string;
    ciName?: string;
    serviceId?: string;
    serviceName?: string;
  },
): OperationsBlastRadius {
  const ciById = new Map(cis.map((c) => [c.id, c]));
  const rootCi = findMatchingCi(
    cis,
    ciById,
    target.ciId,
    target.ciName,
    target.serviceId,
    target.serviceName,
  );

  if (!rootCi) {
    return {
      rootCi: null,
      impactedCis: [],
      impactedServices: [],
      criticalCisCount: 0,
      unownedCisCount: 0,
      regulatoryFlags: ['Unmapped CI Blind Spot'],
      mapped: false,
    };
  }

  const adj = buildAdjacency(relationships);
  const upIds = walk(rootCi.id, adj.up);
  const downIds = walk(rootCi.id, adj.down);
  const combinedIds = new Set<string>([rootCi.id, ...upIds, ...downIds]);

  const impactedCis: ConfigurationItem[] = [];
  for (const id of combinedIds) {
    const ci = ciById.get(id);
    if (ci) impactedCis.push(ci);
  }

  const impactedServices = impactedCis.filter(
    (c) => SERVICE_CATEGORIES.has(c.category) || APP_CATEGORIES.has(c.category),
  );
  const criticalCisCount = impactedCis.filter((c) => CRITICAL_LEVELS.has(c.criticality)).length;
  const unownedCisCount = impactedCis.filter(
    (c) => !hasText(c.owner) && !hasText(c.supportGroup),
  ).length;

  const regulatoryFlags: string[] = [];
  if (criticalCisCount > 0) {
    regulatoryFlags.push('DORA ICT Critical Function Scope');
  }
  if (impactedServices.length > 0 || CRITICAL_LEVELS.has(rootCi.criticality)) {
    regulatoryFlags.push('NIS2 Essential Service Dependency');
  }
  if (relationships.length > 0 && impactedCis.length <= 1) {
    regulatoryFlags.push('Isolated CI (Missing CSDM Upstream Lineage)');
  }
  if (unownedCisCount > 0) {
    regulatoryFlags.push(`${unownedCisCount} Unowned CI(s) in Blast Chain`);
  }

  return {
    rootCi,
    impactedCis,
    impactedServices,
    criticalCisCount,
    unownedCisCount,
    regulatoryFlags,
    mapped: true,
  };
}

export function evaluateServiceNowChangeRisk(
  change: ServiceNowChange,
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
  allChanges: ServiceNowChange[],
  allIncidents: ServiceNowIncident[],
): ChangeRiskAssessment {
  const blast = computeOperationsBlastRadius(cis, relationships, {
    ciId: change.cmdbCiId,
    ciName: change.cmdbCiName,
  });

  const impactedIdSet = new Set(blast.impactedCis.map((c) => c.id));
  const targetCiId = blast.rootCi?.id;

  const overlappingChanges = allChanges.filter((other) => {
    if (other.sysId === change.sysId || !isOpenState(other.state)) return false;
    if (change.cmdbCiId && other.cmdbCiId && other.cmdbCiId === change.cmdbCiId) return true;
    if (targetCiId && other.cmdbCiId) {
      return impactedIdSet.has(other.cmdbCiId) || impactedIdSet.has(`sn-${other.cmdbCiId}`);
    }
    return false;
  });

  const activeIncidentsOnChain = allIncidents.filter((inc) => {
    if (!isOpenState(inc.state)) return false;
    if (change.cmdbCiId && inc.cmdbCiId && inc.cmdbCiId === change.cmdbCiId) return true;
    if (targetCiId && inc.cmdbCiId) {
      return impactedIdSet.has(inc.cmdbCiId) || impactedIdSet.has(`sn-${inc.cmdbCiId}`);
    }
    return false;
  });

  let score = 15;
  const riskLower = String(change.risk || '').toLowerCase();
  const typeLower = String(change.type || '').toLowerCase();

  if (/very high|critical/.test(riskLower)) score += 30;
  else if (/high/.test(riskLower)) score += 22;
  else if (/moderate|medium/.test(riskLower)) score += 12;

  if (typeLower.includes('emergency')) score += 18;
  else if (typeLower.includes('standard')) score -= 10;

  if (!blast.mapped) {
    score += 18;
  } else {
    score += Math.min(20, blast.impactedServices.length * 4);
    if (blast.criticalCisCount > 0) score += 10;
  }

  score += Math.min(15, overlappingChanges.length * 6);
  score += Math.min(15, activeIncidentsOnChain.length * 5);

  const hasOwner =
    hasText(change.assignmentGroup) ||
    Boolean(blast.rootCi && (hasText(blast.rootCi.owner) || hasText(blast.rootCi.supportGroup)));
  if (!hasOwner) score += 8;

  const riskScore = Math.max(5, Math.min(99, Math.round(score)));
  const riskTier: ChangeRiskTier =
    riskScore >= 70 ? 'Critical' : riskScore >= 42 ? 'Elevated' : 'Low';

  const regulatoryFlags = [...blast.regulatoryFlags];
  if (isHighRiskChange(change) && blast.criticalCisCount > 0) {
    regulatoryFlags.push('eCAB Evidence Sign-Off Required');
  }
  if (activeIncidentsOnChain.length > 0) {
    regulatoryFlags.push(`${activeIncidentsOnChain.length} Active Incident Collision(s)`);
  }

  let recommendedAction = 'Proceed via standard automated change gate';
  if (riskTier === 'Critical') {
    recommendedAction = !blast.mapped
      ? 'Hold deployment until target CI is mapped to CSDM owner and blast chain'
      : activeIncidentsOnChain.length > 0
        ? 'Defer change until colliding active incidents are stabilized and eCAB approves'
        : 'Require eCAB sign-off, verified backout runbook and off-peak maintenance window';
  } else if (riskTier === 'Elevated') {
    recommendedAction = 'Require dependency verification, staged rollout and owner sign-off';
  }

  return {
    changeId: change.sysId,
    number: change.number,
    riskScore,
    riskTier,
    targetCi: blast.rootCi,
    blastRadiusCis: blast.impactedCis.length,
    impactedServicesCount: blast.impactedServices.length,
    criticalCisAffected: blast.criticalCisCount,
    overlappingChangesCount: overlappingChanges.length,
    activeIncidentsOnChainCount: activeIncidentsOnChain.length,
    hasOwner,
    regulatoryFlags: Array.from(new Set(regulatoryFlags)),
    recommendedAction,
    impactedServiceNames: blast.impactedServices.slice(0, 6).map((s) => s.name),
  };
}

export function clusterProblemIncidents(
  problems: ServiceNowProblem[],
  incidents: ServiceNowIncident[],
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
): ProblemClusterSummary[] {
  return problems.map((problem) => {
    const blast = computeOperationsBlastRadius(cis, relationships, {
      ciId: problem.cmdbCiId,
      ciName: problem.cmdbCiName,
    });
    const impactedIds = new Set(blast.impactedCis.map((c) => c.id));
    const probCiNorm = String(problem.cmdbCiName || '').trim().toLowerCase();

    const linkedIncidents = incidents.filter((inc) => {
      if (problem.cmdbCiId && inc.cmdbCiId && problem.cmdbCiId === inc.cmdbCiId) return true;
      if (probCiNorm && String(inc.cmdbCiName || '').trim().toLowerCase() === probCiNorm) return true;
      if (inc.cmdbCiId && (impactedIds.has(inc.cmdbCiId) || impactedIds.has(`sn-${inc.cmdbCiId}`))) {
        return true;
      }
      return false;
    });

    const openIncidentsCount = linkedIncidents.filter((i) => isOpenState(i.state)).length;
    const p1p2Count = linkedIncidents.filter((i) => {
      const p = String(i.priority || '').toLowerCase();
      return i.isMajorIncident || p.includes('1') || p.includes('2') || p.includes('critical') || p.includes('high');
    }).length;

    let clusterPatternNote = 'No correlated incidents loaded for this CI yet.';
    if (linkedIncidents.length > 0) {
      clusterPatternNote = `${linkedIncidents.length} correlated incident(s) (${openIncidentsCount} open, ${p1p2Count} P1/P2) on ${blast.rootCi?.name || problem.cmdbCiName || 'mapped dependency chain'}.`;
    } else if (!blast.mapped) {
      clusterPatternNote = 'Problem record lacks a mapped CMDB CI link; bind cmdb_ci to cluster recurring incidents.';
    }

    return {
      problem,
      targetCi: blast.rootCi,
      linkedIncidents,
      openIncidentsCount,
      p1p2Count,
      blastRadiusCis: blast.impactedCis.length,
      impactedServicesCount: blast.impactedServices.length,
      clusterPatternNote,
    };
  });
}

/**
 * CSDM Outcome Readiness Index (0-100):
 * 40% live verified telemetry coverage + 35% ownership accountability + 25% dependency linkage.
 * Returns null when 0 CIs are loaded.
 */
export function computeCsdmOutcomeIndex(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
): number | null {
  if (cis.length === 0) return null;
  const connectedSet = new Set<string>();
  for (const rel of relationships) {
    connectedSet.add(rel.sourceId);
    connectedSet.add(rel.targetId);
  }
  const liveCount = cis.filter((c) => c.hasLiveTelemetry || c.dataSource === 'servicenow_pdi').length;
  const ownedCount = cis.filter((c) => hasText(c.owner) || hasText(c.supportGroup)).length;
  const linkedCount = cis.filter((c) => connectedSet.has(c.id)).length;

  const score =
    (liveCount / cis.length) * 40 +
    (ownedCount / cis.length) * 35 +
    (linkedCount / cis.length) * 25;
  return Math.round(score);
}

export function summarizeOperationalQueues(data?: PdiOperationalData) {
  const incidents = data?.incidents ?? [];
  const changes = data?.changes ?? [];
  const problems = data?.problems ?? [];
  const alerts = data?.alerts ?? [];
  return {
    incidentsTotal: incidents.length,
    openIncidents: incidents.filter((i) => isOpenState(i.state)).length,
    majorIncidents: incidents.filter(
      (i) => i.isMajorIncident || /1|critical/i.test(String(i.priority || '')),
    ).length,
    changesTotal: changes.length,
    openChanges: changes.filter((c) => isOpenState(c.state)).length,
    highRiskChanges: changes.filter((c) => isOpenState(c.state) && isHighRiskChange(c)).length,
    problemsTotal: problems.length,
    openProblems: problems.filter((p) => isOpenState(p.state)).length,
    alertsTotal: alerts.length,
  };
}
