/**
 * Unified types for Multi-Instance ServiceNow Connections, Joint Mining,
 * Daily/Weekly/Monthly KPI Snapshots, Gap-to-Workflow Generation,
 * McKinsey/Big-4 Multi-Agent Debate, EU AI Act Oversight and GDPR Retention.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  HistoricalEvent,
  PdiConfig,
  PdiExecutionMode,
  PdiModeBenchmarkMetrics,
  PdiOperationalData,
  PdiScanSummary,
  ZeroCopySnapshotResponse,
} from './csdm';
import type { RegulatoryTag, UnifiedKpiKind, UnifiedKpiTier } from '../services/kpiCatalog';

export interface ServiceNowInstanceRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  name: string;
  instanceUrl: string;
  instanceHost: string;
  environmentType: 'prod' | 'subprod' | 'dev' | 'pdi';
  authMethod: 'oauth_client_credentials' | 'oauth_password' | 'basic';
  /** Optional env prefix (e.g. SN_ACME_PROD) so secrets stay in Azure Key Vault / env, never in DB. */
  secretEnvPrefix?: string;
  /** Optional AES-256-GCM sealed credential blob (never returned over API). */
  sealedCredentials?: string;
  usernameHint?: string;
  releaseFamily: string;
  csdmVersion: CsdmVersion;
  pollSchedule: 'manual' | 'daily' | 'weekly' | 'monthly';
  gdprPiiMinimization: boolean;
  status: 'registered' | 'connected' | 'error';
  lastScannedAt?: string | null;
  lastError?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScanRunRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanMode: PdiExecutionMode;
  assessmentMode: boolean;
  releaseFamily: string;
  tablesChecked: number;
  populatedTables: number;
  cappedTables: string[];
  evidenceDigestSha256: string;
  startedAt: string;
  completedAt: string;
  triggeredBy: string;
  miningSummary: {
    totalCis: number;
    totalRelationships: number;
    incidentsMined: number;
    changesMined: number;
    problemsMined: number;
    serviceMappedServices: number;
    inactiveOwnersDetected: number;
    emptyGroupsDetected: number;
    sgcFlipFlopClasses: number;
  };
}

export interface KpiSnapshotRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanRunId: string;
  kpiId: string;
  name: string;
  tier: UnifiedKpiTier;
  kind: UnifiedKpiKind;
  formulaVersion: string;
  formula: string;
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  unit: string;
  regulatoryTags: RegulatoryTag[];
  recordedAt: string;
  periodWeek?: string;
}

export interface KpiTrendPoint {
  periodStart: string; // YYYY-MM-DD
  granularity: 'daily' | 'weekly' | 'monthly';
  kpiId: string;
  avgScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  sampleCount: number;
}

export interface GapFindingRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanRunId: string;
  gapCode: string;
  category:
    | 'cmdb_hygiene'
    | 'csdm_structure'
    | 'service_mapping'
    | 'sgc_ire'
    | 'ownership_user'
    | 'itsm_correlation'
    | 'pi20_lifecycle'
    | 'regulatory_ai';
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  description: string;
  affectedCount: number;
  confidence: 'Deterministic' | 'High' | 'Medium' | 'Low';
  sourceTables: string[];
  regulatoryTags: RegulatoryTag[];
  status: 'open' | 'workflow_created' | 'resolved' | 'accepted_risk';
  createdAt: string;
}

export interface RemediationWorkflowRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  gapFindingId?: string | null;
  workflowType: string;
  targetSystem: 'in_app_sdlc' | 'servicenow_script' | 'servicenow_ire';
  title: string;
  steps: string[];
  servicenowScriptJs: string;
  rollbackNotes: string;
  linkedStoryId?: string | null;
  linkedActionPlanId?: string | null;
  status: 'draft' | 'awaiting_approval' | 'approved' | 'executed' | 'rejected';
  createdBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DebatePersonaArgument {
  personaId:
    | 'enterprise_architect'
    | 'servicenow_platform'
    | 'ciso_regulatory'
    | 'cfo_finops'
    | 'operations_siam';
  personaTitle: string;
  stance: string;
  keyArguments: string[];
  citedMetrics: string[];
  challengesToPeers: string[];
  recommendedPriority: 'P0_immediate' | 'P1_30_days' | 'P2_60_days' | 'P3_90_days';
}

export interface AiDebateSessionRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId?: string | null;
  scanRunId?: string | null;
  topic: string;
  mode: 'ai_synthesis' | 'deterministic';
  modelId: string;
  promptVersion: string;
  inputHashSha256: string;
  rounds: Array<{
    roundNumber: 1 | 2 | 3;
    roundTitle: string;
    arguments: DebatePersonaArgument[];
  }>;
  conclusion: {
    executiveHeadline: string;
    consensusDecisions: string[];
    dissentLog: Array<{ persona: string; dissent: string; conditionToResolve: string }>;
    roadmap30_60_90: Array<{ horizon: '0-30 Days' | '31-60 Days' | '61-90 Days'; action: string; ownerRole: string; expectedImpact: string }>;
    euAiActOversightNote: string;
  };
  createdBy: string;
  createdAt: string;
}

export interface AiHumanDecisionRecord {
  id: string;
  customerId: string;
  debateSessionId: string;
  decision: 'approved' | 'rejected' | 'modified';
  rationale: string;
  decidedBy: string;
  decidedAt: string;
}

export interface GdprRetentionPolicyRecord {
  id: string;
  customerId: string;
  kpiRetentionDays: number;
  scanProvenanceRetentionDays: number;
  debateLogRetentionDays: number;
  pseudonymizeUserIds: boolean;
  stripFreeTextPii: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface LearningBestPracticeRecord {
  id: string;
  csdmVersion: 'csdm4' | 'csdm5' | 'csdm6_preview' | 'brazil_release';
  category: 'release_delta' | 'csdm_modeling' | 'ai_governance' | 'cmdb_hygiene' | 'regulatory';
  title: string;
  summary: string;
  sourceLabel: string;
  sourceUrl: string;
  verifiedStatus: 'verified' | 'pending_review';
  addedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectScopeFilter {
  mode: 'all' | 'structured';
  companyName?: string;
  sysDomain?: string;
  businessServiceName?: string;
  environment?: string;
  ciClasses?: string[];
  customPredicate?: string;
}

export interface ProjectInstanceScopeRecord {
  id: string;
  customerId: string;
  projectId: string;
  instanceId: string;
  preferredMode: PdiExecutionMode;
  scopeFilter: ProjectScopeFilter;
  scopeSummaryLabel: string;
  lastZeroCopySnapshot?: ZeroCopySnapshotResponse | null;
  lastCachedBenchmark?: PdiModeBenchmarkMetrics | null;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ScanJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ScanJobRecord {
  id: string;
  customerId: string;
  projectId: string;
  instanceId: string;
  jobType: 'cached_scan' | 'zero_copy' | 'dual_benchmark';
  status: ScanJobStatus;
  progressPercent: number;
  stageLabel: string;
  scopeSummaryLabel: string;
  apiCallsCount: number;
  rowsTransferred: number;
  errorMessage?: string | null;
  scanRunId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScopedTopologyCacheRecord {
  id: string;
  customerId: string;
  projectId: string;
  instanceId: string;
  scopeSummaryLabel: string;
  pdiConfig: PdiConfig;
  scanSummary?: PdiScanSummary | null;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  operationalData: PdiOperationalData;
  events: HistoricalEvent[];
  updatedAt: string;
}

export interface DiscoveredSchemaField {
  name: string;
  label: string;
  internalType: string;
  isCustom: boolean;
  isReference: boolean;
  referenceTable?: string;
  isPiiCandidate: boolean;
  piiRedacted: boolean;
}

export interface DiscoveredSchemaRegistryRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  tableName: string;
  tableLabel: string;
  superClass?: string;
  category: 'cmdb' | 'foundation' | 'custom' | 'governance';
  csdmLayer: 'foundation' | 'design' | 'manage_technical_services' | 'sell_consume' | 'operate' | 'custom';
  csdmDomain: string;
  isCustomTable: boolean;
  discoveredFields: DiscoveredSchemaField[];
  piiFieldCount: number;
  customFieldCount: number;
  lastDiscoveredAt: string;
}

export interface SchemaTelemetryProfileRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanRunId: string;
  tableName: string;
  category: 'cmdb' | 'foundation' | 'custom' | 'governance';
  csdmLayer: string;
  totalRowsInInstance: number;
  sampledRows: number;
  completenessPct: number;
  ownerCoveragePct: number;
  fieldFillRates: Record<string, number>;
  metrics: Record<string, number>;
  piiFieldsRedacted: string[];
  recordedAt: string;
}

export interface PolicyEnforcementLogRecord {
  id: string;
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  policyTable: 'cmdb_data_management_policy' | 'cmdb_health_metric_pref' | 'cert_template';
  policySysId: string;
  policyName: string;
  action: 'enabled_on_connect' | 'already_active' | 'blocked_by_assessment_mode' | 'blocked_by_write_lock' | 'error';
  previousActive: boolean;
  newActive: boolean;
  reason: string;
  triggeredBy: string;
  executedAt: string;
}


