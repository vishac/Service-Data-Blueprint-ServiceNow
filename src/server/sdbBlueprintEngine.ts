/**
 * Deterministic Service Data Blueprint (SDB) Library, Exact Evaluator,
 * Blast-Radius Correlator and Defensible Financial ROI Engine.
 */
import type { CiRelationship, ConfigurationItem, PdiOperationalData } from '../types/csdm.ts';
import type {
  SdbAttributeRule,
  SdbAuditRoiMetrics,
  SdbAuditRuleResult,
  SdbAuditRun,
  SdbAuditTask,
  SdbDataBlueprint,
} from '../types/sdb.ts';
import { newUuid } from './database.ts';

export const DEFAULT_SDB_BLUEPRINT_TEMPLATES: Omit<SdbDataBlueprint, 'customerId' | 'projectId' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'tpl-csdm-foundation',
    name: 'CSDM Foundation & Ownership Hygiene',
    csdmStage: 'Foundation',
    frameworkFamily: 'CSDM 5',
    description: 'Verifies mandatory technical ownership, active support groups, environment tagging and 90-day record freshness across core CIs.',
    isTemplate: true,
    active: true,
    scheduleCron: '0 2 * * *',
    nodes: [
      {
        id: 'node-ci-core',
        tableName: 'cmdb_ci',
        label: 'Configuration Item (Core)',
        csdmLayer: 'Foundation',
        x: 120,
        y: 80,
        encodedCondition: 'operational_status=1',
        attributeRules: [
          {
            id: 'r-owner-req',
            field: 'owned_by',
            label: 'Owned By must be populated with an active user',
            ruleType: 'active_owner',
            severity: 'critical',
            plainEnglishFix: 'Assign an active business or technical owner in the Owned By field.',
          },
          {
            id: 'r-sg-req',
            field: 'support_group',
            label: 'Support Group must be populated with an active group',
            ruleType: 'active_group_with_members',
            severity: 'critical',
            plainEnglishFix: 'Assign an active L2/L3 Support Group with active members.',
          },
          {
            id: 'r-env-req',
            field: 'environment',
            label: 'Environment classification populated',
            ruleType: 'mandatory',
            severity: 'high',
            plainEnglishFix: 'Set Environment (Production, Staging, QA or Development).',
          },
          {
            id: 'r-fresh-90',
            field: 'sys_updated_on',
            label: 'CI refreshed within 90 days',
            ruleType: 'freshness_days',
            maxAgeDays: 90,
            severity: 'medium',
            plainEnglishFix: 'Verify discovery source or attest stale CI record.',
          },
        ],
      },
    ],
    relationships: [],
  },
  {
    id: 'tpl-csdm-crawl',
    name: 'CSDM Crawl: Infrastructure to Application Service Lineage',
    csdmStage: 'Crawl',
    frameworkFamily: 'CSDM 5',
    description: 'Ensures servers and databases trace upward through Runs on or Depends on relationships into Application Services.',
    isTemplate: true,
    active: true,
    scheduleCron: '0 3 * * *',
    nodes: [
      {
        id: 'node-app-svc',
        tableName: 'cmdb_ci_service_discovered',
        label: 'Application Service',
        csdmLayer: 'Crawl',
        x: 360,
        y: 60,
        attributeRules: [
          {
            id: 'r-appsvc-sg',
            field: 'support_group',
            label: 'Application Service has Support Group',
            ruleType: 'mandatory',
            severity: 'critical',
            plainEnglishFix: 'Populate Support Group on the Application Service.',
          },
        ],
      },
      {
        id: 'node-infra-ci',
        tableName: 'cmdb_ci_server',
        label: 'Server / Compute / DB Host',
        csdmLayer: 'Crawl',
        x: 100,
        y: 60,
        attributeRules: [
          {
            id: 'r-infra-mbg',
            field: 'managed_by_group',
            label: 'Infrastructure CI has Managed By Group',
            ruleType: 'mandatory',
            severity: 'high',
            plainEnglishFix: 'Assign Managed By Group on the underlying server or database.',
          },
        ],
      },
    ],
    relationships: [
      {
        id: 'rel-appsvc-infra',
        sourceNodeId: 'node-app-svc',
        targetNodeId: 'node-infra-ci',
        sourceTable: 'cmdb_ci_service_discovered',
        targetTable: 'cmdb_ci_server',
        relType: 'Depends on::Used by',
        minCardinality: 1,
        maxCardinality: null,
        severity: 'critical',
        plainEnglishFix: 'Connect the Application Service to at least one supporting compute or database CI.',
      },
    ],
  },
  {
    id: 'tpl-csdm-walk',
    name: 'CSDM Walk: Technical Services & Offerings',
    csdmStage: 'Walk',
    frameworkFamily: 'CSDM 5',
    description: 'Validates Technical Service Offerings, operational ownership and linkage to infrastructure or application services.',
    isTemplate: true,
    active: true,
    scheduleCron: '0 4 * * *',
    nodes: [
      {
        id: 'node-tech-svc',
        tableName: 'cmdb_ci_service_technical',
        label: 'Technical Service',
        csdmLayer: 'Walk',
        x: 340,
        y: 60,
        attributeRules: [
          {
            id: 'r-techsvc-owner',
            field: 'owned_by',
            label: 'Technical Service Owner assigned',
            ruleType: 'mandatory',
            severity: 'critical',
            plainEnglishFix: 'Assign Technical Service Owner.',
          },
        ],
      },
      {
        id: 'node-svc-offer',
        tableName: 'service_offering',
        label: 'Technical Service Offering',
        csdmLayer: 'Walk',
        x: 110,
        y: 60,
        attributeRules: [
          {
            id: 'r-offer-sg',
            field: 'support_group',
            label: 'Offering Support Group assigned',
            ruleType: 'mandatory',
            severity: 'high',
            plainEnglishFix: 'Assign Support Group to Service Offering for incident routing.',
          },
        ],
      },
    ],
    relationships: [
      {
        id: 'rel-tech-offer',
        sourceNodeId: 'node-tech-svc',
        targetNodeId: 'node-svc-offer',
        sourceTable: 'cmdb_ci_service_technical',
        targetTable: 'service_offering',
        relType: 'Contains::Contained by',
        minCardinality: 1,
        maxCardinality: null,
        severity: 'high',
        plainEnglishFix: 'Link Technical Service to at least one Technical Service Offering.',
      },
    ],
  },
  {
    id: 'tpl-csdm-run',
    name: 'CSDM Run: Business Application & Portfolio Lineage',
    csdmStage: 'Run',
    frameworkFamily: 'CSDM 5',
    description: 'Ensures Business Applications carry criticality ratings, lifecycle metadata and Consumes links to Application Services.',
    isTemplate: true,
    active: true,
    scheduleCron: '0 5 * * *',
    nodes: [
      {
        id: 'node-bus-app',
        tableName: 'cmdb_ci_business_app',
        label: 'Business Application',
        csdmLayer: 'Run',
        x: 100,
        y: 60,
        attributeRules: [
          {
            id: 'r-bapp-crit',
            field: 'criticality',
            label: 'Business Criticality rated',
            ruleType: 'mandatory',
            severity: 'critical',
            plainEnglishFix: 'Set Business Criticality tier on the Business Application.',
          },
          {
            id: 'r-bapp-owner',
            field: 'owned_by',
            label: 'Application Owner populated',
            ruleType: 'mandatory',
            severity: 'critical',
            plainEnglishFix: 'Assign Business Application Owner.',
          },
        ],
      },
      {
        id: 'node-bus-app-svc',
        tableName: 'cmdb_ci_service_discovered',
        label: 'Application Service',
        csdmLayer: 'Crawl',
        x: 360,
        y: 60,
        attributeRules: [],
      },
    ],
    relationships: [
      {
        id: 'rel-bapp-consumes',
        sourceNodeId: 'node-bus-app',
        targetNodeId: 'node-bus-app-svc',
        sourceTable: 'cmdb_ci_business_app',
        targetTable: 'cmdb_ci_service_discovered',
        relType: 'Consumes::Consumed by',
        minCardinality: 1,
        maxCardinality: null,
        severity: 'critical',
        plainEnglishFix: 'Connect Business Application to at least one Application Service via Consumes::Consumed by.',
      },
    ],
  },
  {
    id: 'tpl-csdm-fly-ai',
    name: 'CSDM Fly: Lifecycle Sync, SAM ROI & AI Readiness',
    csdmStage: 'Fly',
    frameworkFamily: 'AI Governance',
    description: 'Validates CSDM 5 Life Cycle Stage pairing, cost center accountability and AI/data asset governance lineage.',
    isTemplate: true,
    active: true,
    scheduleCron: '0 6 * * *',
    nodes: [
      {
        id: 'node-fly-ci',
        tableName: 'cmdb_ci',
        label: 'Lifecycle & AI Governed CI',
        csdmLayer: 'Fly',
        x: 120,
        y: 80,
        attributeRules: [
          {
            id: 'r-lc-pair',
            field: 'life_cycle_stage',
            label: 'Life Cycle Stage and Status paired',
            ruleType: 'lifecycle_pair',
            severity: 'high',
            plainEnglishFix: 'Populate both Life Cycle Stage and Life Cycle Stage Status cleanly.',
          },
          {
            id: 'r-cost-center',
            field: 'cost_center',
            label: 'FinOps Cost Center assigned',
            ruleType: 'mandatory',
            severity: 'medium',
            plainEnglishFix: 'Assign Cost Center for TCO and FinOps chargeback.',
          },
        ],
      },
    ],
    relationships: [],
  },
];

function ciMatchesNodeTable(ci: ConfigurationItem, tableName: string): boolean {
  const cls = String(ci.ciClass || '').toLowerCase();
  const target = tableName.toLowerCase();
  if (target === 'cmdb_ci') return true;
  if (cls === target || cls.startsWith(`${target}_`)) return true;
  if (target === 'cmdb_ci_server' && (cls.includes('server') || cls.includes('linux') || cls.includes('win') || cls.includes('db') || cls.includes('host') || ci.domain === 'foundation')) {
    return true;
  }
  if (target === 'cmdb_ci_business_app' && (cls.includes('business_app') || ci.category === 'business_application')) return true;
  if (target === 'cmdb_ci_service_discovered' && (cls.includes('service_discovered') || cls.includes('app_service') || ci.category === 'application_service')) return true;
  if (target === 'cmdb_ci_service_technical' && (cls.includes('service_technical') || ci.domain === 'manage_technical_services')) return true;
  if (target === 'cmdb_ci_service_business' && (cls.includes('service_business') || ci.domain === 'sell_consume')) return true;
  if (target === 'service_offering' && cls.includes('offering')) return true;
  return false;
}

function readCiFieldValue(ci: ConfigurationItem, field: string): string {
  switch (field) {
    case 'owned_by':
    case 'owner':
      return String(ci.owner || '').trim();
    case 'support_group':
    case 'supportGroup':
      return String(ci.supportGroup || '').trim();
    case 'managed_by_group':
    case 'managedByGroup':
      return String(ci.managedByGroup || '').trim();
    case 'environment':
      return String(ci.environment || '').trim();
    case 'cost_center':
    case 'costCenter':
      return String(ci.costCenter || '').trim();
    case 'criticality':
    case 'busines_criticality':
      return String(ci.criticality || '').trim();
    case 'life_cycle_stage':
      return String(ci.lifeCycleStage || '').trim();
    case 'life_cycle_stage_status':
      return String(ci.lifeCycleStageStatus || '').trim();
    case 'sys_updated_on':
    case 'lastUpdated':
      return String(ci.sysUpdatedOn || '').trim();
    case 'name':
      return String(ci.name || '').trim();
    default:
      return String(ci.attributes?.[field] ?? '').trim();
  }
}

function evaluateAttributeRule(ci: ConfigurationItem, rule: SdbAttributeRule, nowMs: number): boolean {
  const val = readCiFieldValue(ci, rule.field);
  const lower = val.toLowerCase();
  const hasRealValue = val.length > 0 && lower !== 'unspecified' && lower !== 'unassigned' && lower !== 'unknown';
  if (rule.ruleType === 'mandatory') return hasRealValue;
  if (rule.ruleType === 'active_owner') {
    if (!hasRealValue) return false;
    return !/inactive|terminated|disabled/i.test(val);
  }
  if (rule.ruleType === 'active_group_with_members') {
    if (!val) return false;
    return !/inactive|empty/i.test(val);
  }
  if (rule.ruleType === 'regex_pattern') {
    if (!val || !rule.pattern) return false;
    try {
      return new RegExp(rule.pattern).test(val);
    } catch {
      return false;
    }
  }
  if (rule.ruleType === 'freshness_days') {
    if (!val) return false;
    const ms = Date.parse(val.replace(' ', 'T') + (val.includes('Z') ? '' : 'Z'));
    if (Number.isNaN(ms)) return false;
    const maxDays = rule.maxAgeDays ?? 90;
    return (nowMs - ms) / 86_400_000 <= maxDays;
  }
  if (rule.ruleType === 'lifecycle_pair') {
    return Boolean(ci.lifeCycleStage && ci.lifeCycleStageStatus);
  }
  return val.length > 0;
}

function computeRoiMetrics(operationalData: PdiOperationalData): SdbAuditRoiMetrics {
  const incidents = operationalData.incidents || [];
  let linkedDurSum = 0;
  let linkedCount = 0;
  let unlinkedDurSum = 0;
  let unlinkedCount = 0;

  for (const inc of incidents) {
    const resolvedAt = String((inc as { resolvedAt?: string }).resolvedAt || '').trim();
    if (!inc.openedAt || !resolvedAt) continue;
    const o = Date.parse(inc.openedAt.replace(' ', 'T') + (inc.openedAt.includes('Z') ? '' : 'Z'));
    const r = Date.parse(resolvedAt.replace(' ', 'T') + (resolvedAt.includes('Z') ? '' : 'Z'));
    if (Number.isNaN(o) || Number.isNaN(r) || r <= o) continue;
    const mins = (r - o) / 60_000;
    if (inc.cmdbCiId) {
      linkedDurSum += mins;
      linkedCount += 1;
    } else {
      unlinkedDurSum += mins;
      unlinkedCount += 1;
    }
  }

  const ciLinkedMttrMin = linkedCount > 0 ? Math.round((linkedDurSum / linkedCount) * 10) / 10 : null;
  const unlinkedMttrMin = unlinkedCount > 0 ? Math.round((unlinkedDurSum / unlinkedCount) * 10) / 10 : null;
  const mttrDeltaMin =
    ciLinkedMttrMin !== null && unlinkedMttrMin !== null ? Math.round((unlinkedMttrMin - ciLinkedMttrMin) * 10) / 10 : null;

  const changes = operationalData.changes || [];
  const emergencyCount = changes.filter((c) => String(c.type || '').toLowerCase() === 'emergency').length;
  const emergencyChangePct = changes.length > 0 ? Math.round((emergencyCount / changes.length) * 1000) / 10 : null;

  let unusedLicenseCount = 0;
  for (const lic of operationalData.licenses || []) {
    const unused = Math.max(0, Number(lic.purchasedRights || 0) - Number(lic.allocatedRights || 0));
    unusedLicenseCount += unused;
  }

  let estimatedAnnualRoiUsd: number | null = null;
  if (mttrDeltaMin !== null || unusedLicenseCount > 0) {
    const mttrSaving = mttrDeltaMin && mttrDeltaMin > 0 && unlinkedCount > 0 ? Math.round((mttrDeltaMin / 60) * unlinkedCount * 12 * 140) : 0;
    const licenseSaving = unusedLicenseCount * 180;
    estimatedAnnualRoiUsd = mttrSaving + licenseSaving;
  }

  const dataStatus: SdbAuditRoiMetrics['dataStatus'] =
    mttrDeltaMin !== null && (operationalData.licenses?.length || 0) > 0
      ? 'measured'
      : mttrDeltaMin !== null || unusedLicenseCount > 0 || changes.length > 0
        ? 'partial'
        : 'insufficient_data';

  return {
    ciLinkedMttrMin,
    unlinkedMttrMin,
    mttrDeltaMin,
    emergencyChangePct,
    unusedLicenseCount,
    estimatedAnnualRoiUsd,
    dataStatus,
  };
}

export function evaluateBlueprintAgainstSnapshot(params: {
  blueprint: SdbDataBlueprint;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData: PdiOperationalData;
  instanceHost: string;
  executedBy: string;
}): { auditRun: SdbAuditRun; tasks: SdbAuditTask[] } {
  const { blueprint, cis, relationships, operationalData, instanceHost, executedBy } = params;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const auditRunId = newUuid();

  const ciById = new Map<string, ConfigurationItem>();
  for (const ci of cis) ciById.set(ci.id, ci);

  const parentMap = new Map<string, string[]>();
  const relListByCi = new Map<string, CiRelationship[]>();
  for (const rel of relationships) {
    const parents = parentMap.get(rel.targetId) || [];
    parents.push(rel.sourceId);
    parentMap.set(rel.targetId, parents);

    const sList = relListByCi.get(rel.sourceId) || [];
    sList.push(rel);
    relListByCi.set(rel.sourceId, sList);
    const tList = relListByCi.get(rel.targetId) || [];
    tList.push(rel);
    relListByCi.set(rel.targetId, tList);
  }

  const findImpactedServices = (ciId: string): string[] => {
    const visited = new Set<string>([ciId]);
    const queue = [ciId];
    const impacted: string[] = [];
    while (queue.length > 0 && visited.size < 40) {
      const curr = queue.shift()!;
      const node = ciById.get(curr);
      if (node && (node.category === 'business_service' || node.category === 'business_application' || node.domain === 'sell_consume')) {
        impacted.push(node.name);
      }
      for (const p of parentMap.get(curr) || []) {
        if (!visited.has(p)) {
          visited.add(p);
          queue.push(p);
        }
      }
    }
    return [...new Set(impacted)];
  };

  const roiMetrics = computeRoiMetrics(operationalData);
  const ruleResults: SdbAuditRuleResult[] = [];
  const taskDraftsByCi = new Map<
    string,
    { ci: ConfigurationItem; missing: string[]; fixes: string[]; severity: 'critical' | 'high' | 'medium'; impacted: string[] }
  >();

  const recordFailure = (
    ci: ConfigurationItem,
    label: string,
    fix: string,
    severity: 'critical' | 'high' | 'medium',
  ): string[] => {
    const impacted = findImpactedServices(ci.id);
    const existing = taskDraftsByCi.get(ci.id);
    if (existing) {
      if (!existing.missing.includes(label)) existing.missing.push(label);
      if (!existing.fixes.includes(fix)) existing.fixes.push(fix);
      if (severity === 'critical') existing.severity = 'critical';
      for (const s of impacted) if (!existing.impacted.includes(s)) existing.impacted.push(s);
    } else {
      taskDraftsByCi.set(ci.id, {
        ci,
        missing: [label],
        fixes: [fix],
        severity,
        impacted,
      });
    }
    return impacted;
  };

  let totalChecks = 0;
  let totalPassed = 0;
  let totalFailed = 0;

  for (const node of blueprint.nodes) {
    const matchingCis = cis.filter((c) => ciMatchesNodeTable(c, node.tableName));
    for (const rule of node.attributeRules) {
      let passed = 0;
      let failed = 0;
      const impactedSet = new Set<string>();
      for (const ci of matchingCis) {
        if (evaluateAttributeRule(ci, rule, nowMs)) {
          passed += 1;
        } else {
          failed += 1;
          for (const svc of recordFailure(ci, rule.label, rule.plainEnglishFix, rule.severity)) {
            impactedSet.add(svc);
          }
        }
      }
      const total = matchingCis.length;
      const compliancePct = total > 0 ? Math.round((passed / total) * 1000) / 10 : 100;
      const weight = rule.severity === 'critical' ? 3 : rule.severity === 'high' ? 2 : 1;
      const blastRadiusScore = failed * weight + impactedSet.size * 5;
      totalChecks += total;
      totalPassed += passed;
      totalFailed += failed;

      ruleResults.push({
        ruleId: rule.id,
        nodeId: node.id,
        tableName: node.tableName,
        ruleLabel: rule.label,
        ruleKind: 'attribute',
        severity: rule.severity,
        totalEvaluated: total,
        passedCount: passed,
        failedCount: failed,
        compliancePct,
        blastRadiusScore,
        impactedBusinessServices: [...impactedSet].slice(0, 8),
        estimatedMttrSavingMin: roiMetrics.mttrDeltaMin && failed > 0 ? Math.round(roiMetrics.mttrDeltaMin * 10) / 10 : null,
        estimatedLicenseWasteUsd: null,
      });
    }
  }

  for (const relRule of blueprint.relationships) {
    const sourceCis = cis.filter((c) => ciMatchesNodeTable(c, relRule.sourceTable));
    let passed = 0;
    let failed = 0;
    const impactedSet = new Set<string>();
    const expectedTypeToken = relRule.relType.split('::')[0].toLowerCase().replace(/\s+/g, '_');

    for (const ci of sourceCis) {
      const links = (relListByCi.get(ci.id) || []).filter((r) => {
        const lbl = `${r.type} ${r.label || ''}`.toLowerCase();
        return lbl.includes(expectedTypeToken.replace(/_/g, ' ')) || lbl.includes(expectedTypeToken);
      });
      const count = links.length;
      const minOk = count >= relRule.minCardinality;
      const maxOk = relRule.maxCardinality === null || count <= relRule.maxCardinality;
      if (minOk && maxOk) {
        passed += 1;
      } else {
        failed += 1;
        for (const svc of recordFailure(ci, `Missing relationship ${relRule.relType}`, relRule.plainEnglishFix, relRule.severity)) {
          impactedSet.add(svc);
        }
      }
    }

    const total = sourceCis.length;
    const compliancePct = total > 0 ? Math.round((passed / total) * 1000) / 10 : 100;
    const weight = relRule.severity === 'critical' ? 4 : 2;
    const blastRadiusScore = failed * weight + impactedSet.size * 6;
    totalChecks += total;
    totalPassed += passed;
    totalFailed += failed;

    ruleResults.push({
      ruleId: relRule.id,
      nodeId: relRule.sourceNodeId,
      tableName: relRule.sourceTable,
      ruleLabel: `${relRule.sourceTable} -> ${relRule.relType} -> ${relRule.targetTable} (${relRule.minCardinality}..*)`,
      ruleKind: 'relationship',
      severity: relRule.severity,
      totalEvaluated: total,
      passedCount: passed,
      failedCount: failed,
      compliancePct,
      blastRadiusScore,
      impactedBusinessServices: [...impactedSet].slice(0, 8),
      estimatedMttrSavingMin: roiMetrics.mttrDeltaMin && failed > 0 ? Math.round(roiMetrics.mttrDeltaMin * 10) / 10 : null,
      estimatedLicenseWasteUsd: null,
    });
  }

  ruleResults.sort((a, b) => b.blastRadiusScore - a.blastRadiusScore);

  const exactUniverseCount = Math.max(cis.length, operationalData.liveAggregates?.totalCisInInstance || 0);
  const overallCompliancePct = totalChecks > 0 ? Math.round((totalPassed / totalChecks) * 1000) / 10 : 100;
  const totalBlastRadiusScore = ruleResults.reduce((sum, r) => sum + r.blastRadiusScore, 0);

  const tasks: SdbAuditTask[] = [...taskDraftsByCi.values()]
    .slice(0, 300)
    .map((entry): SdbAuditTask => {
      const sevPoints = entry.severity === 'critical' ? 30 : entry.severity === 'high' ? 15 : 5;
      const impactScore = sevPoints + entry.missing.length * 10 + entry.impacted.length * 15;
      return {
        id: newUuid(),
        customerId: blueprint.customerId,
        projectId: blueprint.projectId,
        auditRunId,
        blueprintId: blueprint.id,
        ciId: entry.ci.id,
        ciName: entry.ci.name,
        ciClass: entry.ci.ciClass || entry.ci.category,
        ownerName: entry.ci.owner || 'Unassigned Owner',
        supportGroup: entry.ci.supportGroup || 'Unassigned Support Group',
        severity: entry.severity,
        plainEnglishTitle: `${entry.ci.name}: ${entry.missing[0]}`,
        missingFieldsOrLinks: entry.missing,
        recommendedFix: entry.fixes.join(' '),
        impactScore,
        impactedServicesCount: entry.impacted.length,
        status: 'open',
        irePreviewReady: true,
        updatedAt: nowIso,
      };
    })
    .sort((a, b) => b.impactScore - a.impactScore);

  const auditRun: SdbAuditRun = {
    id: auditRunId,
    customerId: blueprint.customerId,
    projectId: blueprint.projectId,
    blueprintId: blueprint.id,
    blueprintName: blueprint.name,
    csdmStage: blueprint.csdmStage,
    instanceHost,
    engineProfile: operationalData.liveAggregates?.totalCisInInstance
      ? 'GlideAggregate + Full Paginated Snapshot'
      : 'Cached Snapshot Evaluator',
    exactUniverseCount,
    evaluatedCount: cis.length,
    overallCompliancePct,
    passCount: totalPassed,
    failCount: totalFailed,
    totalBlastRadiusScore,
    roiMetrics,
    ruleResults,
    executedBy,
    executedAt: nowIso,
  };

  return { auditRun, tasks };
}
