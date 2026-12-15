/**
 * Service Data Blueprint (SDB) Modeling, Exact Audit, ROI and Stakeholder Task Types
 */

export type SdbCsdmStage = 'Foundation' | 'Crawl' | 'Walk' | 'Run' | 'Fly';

export type SdbFrameworkFamily = 'CSDM 4' | 'CSDM 5' | 'DORA' | 'AI Governance' | 'Custom';

export type SdbAttributeRuleType =
  | 'mandatory'
  | 'active_owner'
  | 'active_group_with_members'
  | 'regex_pattern'
  | 'freshness_days'
  | 'lifecycle_pair';

export type SdbRuleSeverity = 'critical' | 'high' | 'medium';

export interface SdbAttributeRule {
  id: string;
  field: string;
  label: string;
  ruleType: SdbAttributeRuleType;
  pattern?: string;
  maxAgeDays?: number;
  expectedValues?: string[];
  severity: SdbRuleSeverity;
  plainEnglishFix: string;
}

export interface SdbBlueprintNode {
  id: string;
  tableName: string;
  label: string;
  csdmLayer: SdbCsdmStage;
  x: number;
  y: number;
  encodedCondition?: string;
  attributeRules: SdbAttributeRule[];
}

export interface SdbRelationshipRule {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceTable: string;
  targetTable: string;
  relType: string;
  minCardinality: number;
  maxCardinality: number | null;
  severity: SdbRuleSeverity;
  plainEnglishFix: string;
}

export interface SdbDataBlueprint {
  id: string;
  customerId: string;
  projectId: string | null;
  name: string;
  csdmStage: SdbCsdmStage;
  frameworkFamily: SdbFrameworkFamily;
  description: string;
  isTemplate: boolean;
  active: boolean;
  scheduleCron: string;
  nodes: SdbBlueprintNode[];
  relationships: SdbRelationshipRule[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SdbAuditRuleResult {
  ruleId: string;
  nodeId: string;
  tableName: string;
  ruleLabel: string;
  ruleKind: 'attribute' | 'relationship';
  severity: SdbRuleSeverity;
  totalEvaluated: number;
  passedCount: number;
  failedCount: number;
  compliancePct: number;
  blastRadiusScore: number;
  impactedBusinessServices: string[];
  estimatedMttrSavingMin: number | null;
  estimatedLicenseWasteUsd: number | null;
}

export interface SdbAuditRoiMetrics {
  ciLinkedMttrMin: number | null;
  unlinkedMttrMin: number | null;
  mttrDeltaMin: number | null;
  emergencyChangePct: number | null;
  unusedLicenseCount: number;
  estimatedAnnualRoiUsd: number | null;
  dataStatus: 'measured' | 'partial' | 'insufficient_data';
}

export interface SdbAuditRun {
  id: string;
  customerId: string;
  projectId: string | null;
  blueprintId: string;
  blueprintName: string;
  csdmStage: SdbCsdmStage;
  instanceHost: string;
  engineProfile: string;
  exactUniverseCount: number;
  evaluatedCount: number;
  overallCompliancePct: number;
  passCount: number;
  failCount: number;
  totalBlastRadiusScore: number;
  roiMetrics: SdbAuditRoiMetrics;
  ruleResults: SdbAuditRuleResult[];
  executedBy: string;
  executedAt: string;
}

export interface SdbAuditTask {
  id: string;
  customerId: string;
  projectId: string | null;
  auditRunId: string;
  blueprintId: string;
  ciId: string;
  ciName: string;
  ciClass: string;
  ownerName: string;
  supportGroup: string;
  severity: SdbRuleSeverity;
  plainEnglishTitle: string;
  missingFieldsOrLinks: string[];
  recommendedFix: string;
  impactScore: number;
  impactedServicesCount: number;
  status: 'open' | 'in_progress' | 'resolved' | 'deferred';
  irePreviewReady: boolean;
  updatedAt: string;
}
