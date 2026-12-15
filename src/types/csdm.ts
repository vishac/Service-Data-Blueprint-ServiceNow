/**
 * CSDM 5.0 (Common Service Data Model) & CMDB Type Definitions
 * Aligned with ServiceNow CSDM 5.0, IRE, Health, Data Manager & Attestation
 */

export type CsdmDomain =
  | 'foundation'
  | 'design'
  | 'manage_technical_services'
  | 'sell_consume'
  | 'operate';

export type CiCategory =
  // Sell / Consume
  | 'business_service'
  | 'business_service_offering'
  // Design
  | 'business_application'
  | 'information_object'
  | 'application_model'
  // Manage Technical Services
  | 'technical_service'
  | 'technical_service_offering'
  | 'application_service'
  | 'dynamic_ci_group'
  // Operate (Infrastructure CIs)
  | 'kubernetes_cluster'
  | 'k8s_pod'
  | 'virtual_machine'
  | 'database_cluster'
  | 'database'
  | 'api_gateway'
  | 'microservice'
  | 'cloud_storage'
  | 'load_balancer'
  | 'vpc_network'
  | 'web_server'
  | 'app_component'
  | 'pdu'
  | 'virtual_host'
  | 'app_layer'
  // Foundation
  | 'datacenter'
  | 'cloud_region'
  | 'support_team';

export type CiStatus = 'operational' | 'degraded' | 'critical' | 'maintenance' | 'offline';

export type RelationshipType =
  | 'depends_on'
  | 'runs_on'
  | 'contains'
  | 'consumes'
  | 'connects_to'
  | 'hosted_in'
  | 'managed_by';

export interface CiMetrics {
  cpuUsage: number; // 0-100%
  memoryUsage: number; // 0-100%
  latencyMs: number;
  requestsPerSec: number;
  errorRate: number; // 0-100%
  uptimePercentage: number;
}

export interface ConfigurationItem {
  id: string;
  name: string;
  domain: CsdmDomain;
  category: CiCategory;
  ciClass?: string; // e.g. cmdb_ci_appl, cmdb_ci_database, cmdb_ci_server, cmdb_ci_service_business
  status: CiStatus;
  tier: number; // 1 (Top / Sell-Consume) to 5 (Bottom / Foundation)
  environment: 'production' | 'staging' | 'development' | 'dr' | 'unspecified';
  version?: string;
  ipAddress?: string;
  serialNumber?: string;
  macAddress?: string;
  discoverySource?: string;
  cloudProvider?: 'AWS' | 'Azure' | 'GCP' | 'On-Premises';
  region?: string;
  owner: string;
  supportGroup?: string;
  managedByGroup?: string;
  lifeCycleStage?: string;
  lifeCycleStageStatus?: string;
  installStatus?: string;
  businessProcess?: string;
  costCenter: string;
  criticality: 'mission_critical' | 'business_critical' | 'operational' | 'non_critical' | 'unspecified';
  parentId?: string; // For hierarchical containment drill-down
  hasChildren?: boolean;
  expanded?: boolean;
  lastDiscoveredDaysAgo?: number;
  sysUpdatedOn?: string;
  dataSource?: 'servicenow_pdi' | 'baseline_reference';
  hasLiveTelemetry?: boolean;
  metrics: CiMetrics;
  lastIncident?: {
    id: string;
    title: string;
    severity: 'P1' | 'P2' | 'P3' | 'P4';
    timestamp: string;
    acknowledged: boolean;
  };
  attributes?: Record<string, string | number | boolean>;
}

export interface CiRelationship {
  id: string;
  sourceId: string;
  targetId: string;
  type: RelationshipType;
  label?: string;
  status: 'healthy' | 'degraded' | 'critical';
  trafficSpeed: number; // 0.1 to 2.0 (for particle animation)
  latencyMs: number;
  bandwidthMbps: number;
}

export type CsdmVersion = 'csdm4' | 'csdm5';

export type TableReachabilityStatus =
  | 'reachable_populated'
  | 'reachable_empty'
  | 'acl_restricted'
  | 'table_unavailable'
  | 'error';

export type CsdmStageTag = 'foundation' | 'crawl' | 'walk' | 'run' | 'fly';

export type PdiTableModule =
  | 'csdm_foundation'
  | 'csdm_ideation'
  | 'csdm_cmdb'
  | 'sbom_ai'
  | 'itsm'
  | 'knowledge'
  | 'itom_event'
  | 'discovery'
  | 'ham'
  | 'sam'
  | 'ire_governance'
  | 'custom';

export interface DiscoveredRelType {
  sysId: string;
  name: string;
  parentDescriptor: string;
  childDescriptor: string;
  count: number;
}

export interface ServiceNowIncident {
  sysId: string;
  number: string;
  shortDescription: string;
  priority: string;
  severity: string;
  state: string;
  cmdbCiId?: string;
  cmdbCiName?: string;
  businessServiceId?: string;
  businessServiceName?: string;
  assignmentGroup?: string;
  openedAt: string;
  isMajorIncident: boolean;
}

export interface ServiceNowChange {
  sysId: string;
  number: string;
  shortDescription: string;
  type: string;
  risk: string;
  state: string;
  cmdbCiId?: string;
  cmdbCiName?: string;
  startDate?: string;
  endDate?: string;
  assignmentGroup?: string;
}

export interface ServiceNowProblem {
  sysId: string;
  number: string;
  shortDescription: string;
  priority: string;
  state: string;
  cmdbCiId?: string;
  cmdbCiName?: string;
  knownError?: boolean;
}

export interface ServiceNowAlert {
  sysId: string;
  number: string;
  description: string;
  severity: string;
  state: string;
  source?: string;
  cmdbCiId?: string;
  cmdbCiName?: string;
  createdOn: string;
  metricName?: string;
}

export interface ServiceNowDiscoveryStatus {
  sysId: string;
  name: string;
  state: string;
  source?: string;
  started: string;
  completed?: string;
  deviceCount?: number;
  ciCount?: number;
}

export interface ServiceNowAsset {
  sysId: string;
  assetTag: string;
  displayName: string;
  modelCategory: string;
  installStatus: string;
  substatus?: string;
  ciId?: string;
  ciName?: string;
  assignedTo?: string;
  serialNumber?: string;
}

export interface ServiceNowSoftwareInstall {
  sysId: string;
  displayName: string;
  version?: string;
  publisher?: string;
  installedOnCiId?: string;
  installedOnCiName?: string;
}

export interface ServiceNowLicense {
  sysId: string;
  displayName: string;
  softwareModel?: string;
  purchasedRights: number;
  allocatedRights: number;
  state: string;
}

export interface ServiceNowKnowledgeArticle {
  sysId: string;
  number: string;
  shortDescription: string;
  knowledgeBase?: string;
  category?: string;
  workflowState: string;
  cmdbCiId?: string;
  cmdbCiName?: string;
  author?: string;
  sysUpdatedOn?: string;
}

export interface ServiceNowLocation {
  sysId: string;
  name: string;
  city?: string;
  state?: string;
  country?: string;
  parentId?: string;
  parentName?: string;
}

export interface ServiceNowSubscriberRecord {
  sysId: string;
  sourceTable: string;
  serviceId?: string;
  serviceName?: string;
  offeringId?: string;
  offeringName?: string;
  subscriberId?: string;
  subscriberName?: string;
  locationId?: string;
  locationName?: string;
  departmentName?: string;
  companyName?: string;
  userCountEstimate: number;
}

export interface ServiceNowDuplicateAuditRow {
  sysId: string;
  taskId: string;
  taskNumber?: string;
  duplicateCiId: string;
  duplicateCiName?: string;
}

export interface ServiceNowIreIdentifierInfo {
  sysId: string;
  name: string;
  appliesTo: string;
  active: boolean;
  independent: boolean;
  entries: {
    sysId: string;
    attributes: string;
    priority: number;
    active: boolean;
  }[];
}

export interface ServiceNowReconciliationRuleInfo {
  sysId: string;
  name: string;
  appliesTo: string;
  discoverySource: string;
  priority: number;
  active: boolean;
  attributes: string;
}

export interface ServiceNowLifeCycleMappingInfo {
  sysId: string;
  table: string;
  legacyField: string;
  legacyValue: string;
  lifeCycleStage: string;
  lifeCycleStageStatus: string;
  active: boolean;
}

export interface ServiceNowLiveAggregates {
  totalCisInInstance: number;
  totalRelsInInstance: number;
  missingOwnerCount: number;
  inactiveOwnerCount: number;
  missingSupportGroupCount: number;
  missingManagedByGroupCount: number;
  lifeCyclePopulatedCount: number;
  lifeCycleEmptyCount: number;
  consumesRelCount: number;
  usesRelCount: number;
  emptySupportGroupsCount: number;
  emptySupportGroupNames: string[];
  discoverySourceCounts: { source: string; count: number }[];
  reconcileDuplicateTaskTotal: number;
  reconcileDuplicateTaskOpen: number;
  duplicateAuditResultTotal: number;
  businessProcessM2mCount: number;
}

export interface PdiOperationalData {
  incidents: ServiceNowIncident[];
  changes: ServiceNowChange[];
  problems: ServiceNowProblem[];
  alerts: ServiceNowAlert[];
  discoveryStatuses: ServiceNowDiscoveryStatus[];
  assets: ServiceNowAsset[];
  softwareInstalls: ServiceNowSoftwareInstall[];
  licenses: ServiceNowLicense[];
  relTypes: DiscoveredRelType[];
  knowledgeArticles?: ServiceNowKnowledgeArticle[];
  locations?: ServiceNowLocation[];
  subscribers?: ServiceNowSubscriberRecord[];
  healthScorecardCount?: number;
  healthScorecard3CsAvg?: number | null;
  duplicateAuditResults?: ServiceNowDuplicateAuditRow[];
  ireIdentifiers?: ServiceNowIreIdentifierInfo[];
  reconciliationRules?: ServiceNowReconciliationRuleInfo[];
  lifeCycleMappings?: ServiceNowLifeCycleMappingInfo[];
  liveAggregates?: ServiceNowLiveAggregates;
}

export interface PdiScanSummary {
  scannedAt: string;
  newlyDiscoveredTables: string[];
  totalTablesChecked: number;
  populatedTablesCount: number;
  emptyReachableTablesCount?: number;
  aclRestrictedTablesCount?: number;
  unavailableTablesCount?: number;
  discoveredRelTypesCount: number;
  newIssuesCount: number;
  notes: string[];
  benchmark?: PdiModeBenchmarkMetrics;
}

export interface BlastRadiusAnalysis {
  rootCiId: string;
  rootCiName: string;
  criticality: string;
  upstreamImpact: {
    businessServices: ConfigurationItem[];
    businessApplications: ConfigurationItem[];
    applicationServices: ConfigurationItem[];
    allUpstreamCis: ConfigurationItem[];
    totalUsersAffected: number | null;
    financialRiskPerHourEur: number | null;
  };
  downstreamDependencies: ConfigurationItem[];
  activeIncidents: ServiceNowIncident[];
  openAlerts: ServiceNowAlert[];
  scheduledChanges: ServiceNowChange[];
  openProblems: ServiceNowProblem[];
  knowledgeArticles?: ServiceNowKnowledgeArticle[];
  impactedLocations?: {
    id: string;
    name: string;
    city?: string;
    country?: string;
    ciCount: number;
    subscriberCount: number;
  }[];
  subscriberBreakdown?: {
    totalSubscribers: number;
    byDepartment: { name: string; count: number }[];
    byLocation: { name: string; count: number }[];
  };
  affectedCisCount: number;
  maxCascadeDepth: number;
  recommendedActions: string[];
}

export interface HistoricalEvent {
  id: string;
  timestamp: string;
  timeOffsetMin: number; // -120 to 0 (minutes ago)
  type: 'deployment' | 'incident' | 'change_request' | 'auto_scale' | 'failover';
  title: string;
  ciId: string;
  ciName: string;
  severity: 'info' | 'warning' | 'critical';
  description: string;
  stateSnapshot?: {
    ciStatuses: Record<string, CiStatus>;
  };
}

export type UserRole =
  | 'enterprise_architect'
  | 'sre_operations'
  | 'service_owner'
  | 'compliance_auditor'
  | 'viewer';

export interface UserSession {
  role: UserRole;
  name: string;
  email: string;
  avatar: string;
  permissions: {
    canTriggerChaos: boolean;
    canEditCIs: boolean;
    canExportReports: boolean;
    canManageArchitecture: boolean;
    canAcknowledgeIncidents: boolean;
    canManageIRE?: boolean;
    canRemediateHealth?: boolean;
    canAttest?: boolean;
  };
}

// ==========================================
// CSDM & CMDB STRATEGY: CRAWL, WALK, RUN, FLY
// ==========================================
export type MaturityStage = 'crawl' | 'walk' | 'run' | 'fly';

export interface MaturityDimension {
  stage: MaturityStage;
  title: string;
  subtitle: string;
  progressPercent: number;
  status: 'completed' | 'in_progress' | 'planned';
  focusDomains: CsdmDomain[];
  objectives: {
    id: string;
    title: string;
    description: string;
    completed: boolean;
    category: string;
  }[];
  keyBenefits: string[];
  kpis: {
    label: string;
    value: string;
    trend: 'up' | 'down' | 'stable';
  }[];
}

// ==========================================
// IDENTIFICATION & RECONCILIATION ENGINE (IRE)
// ==========================================
export interface IREIdentifierRule {
  id: string;
  ciClass: string;
  classLabel: string;
  priority: number;
  active: boolean;
  criterionType: 'independent' | 'dependent';
  attributes: string[];
  enforceUnique: boolean;
  notes: string;
}

export interface ReconciliationRule {
  id: string;
  ciClass: string;
  classLabel: string;
  attribute: string;
  precedenceOrder: {
    rank: number;
    source: string;
    authorized: boolean;
  }[];
  active: boolean;
}

// ==========================================
// DE-DUPLICATION STRATEGY, TASKS & REMEDIATION
// ==========================================
export interface DuplicateCiItem {
  id: string;
  name: string;
  ciClass: string;
  serialNumber?: string;
  macAddress?: string;
  ipAddress?: string;
  discoverySource: string;
  createdDaysAgo: number;
  relationshipsCount: number;
  isMasterCandidate?: boolean;
}

export interface DeDuplicationTask {
  id: string; // e.g. DUP0010412
  shortDescription: string;
  ciClass: string;
  matchingAttribute: string;
  duplicateGroup: DuplicateCiItem[];
  state: 'open' | 'remediated' | 'ignored';
  createdDate: string;
  remediatedDate?: string;
  remediatedBy?: string;
  selectedMasterId?: string;
}

// ==========================================
// CMDB HEALTH: STALENESS & ORPHAN REMEDIATION
// ==========================================
export type HealthHealthType =
  | 'staleness'
  | 'orphan'
  | 'completeness'
  | 'itsm_exposure'
  | 'itom_alert'
  | 'asset_gap'
  | 'sam_gap'
  | 'discovery_gap';

export interface HealthIssueItem {
  id: string;
  ciId: string;
  ciName: string;
  ciClass: string;
  domain: CsdmDomain;
  issueType: HealthHealthType;
  module?: PdiTableModule;
  sourceTable?: string;
  recordNumber?: string;
  description: string;
  daysStale?: number;
  missingAttributes?: string[];
  severity: 'critical' | 'high' | 'medium' | 'low';
  recommendedAction: string;
  status: 'detected' | 'remediated' | 'whitelisted';
}

// ==========================================
// DATA MANAGER POLICIES (CMDB Data Manager)
// ==========================================
export type DataManagerAction = 'Retire' | 'Archive' | 'Purge' | 'Review';

export interface DataManagerPolicy {
  id: string; // e.g. DMP-001
  name: string;
  action: DataManagerAction;
  targetClass: string;
  conditionDescription: string;
  executionFrequency: 'Daily' | 'Weekly' | 'Monthly';
  active: boolean;
  eligibleCount: number;
  lastExecutionDate: string;
  ownerGroup: string;
}

// ==========================================
// CMDB ATTESTATION
// ==========================================
export interface AttestationTask {
  id: string; // e.g. ATT0009812
  policyName: string;
  ciId: string;
  ciName: string;
  ciClass: string;
  owner: string;
  dueDate: string;
  status: 'pending' | 'attested' | 'rejected';
  attestationDate?: string;
  comments?: string;
}

// ==========================================
// SERVICE-NOW PDI (PERSONAL DEVELOPER INSTANCE)
// ==========================================
export interface CsdmFrameworkDetection {
  detectedVersion: CsdmVersion;
  confirmedVersion: CsdmVersion | null;
  confirmedBy?: string;
  confirmedAt?: string;
  csdm4ReachableCount: number;
  csdm4TotalCount: number;
  csdm5ReachableCount: number;
  csdm5TotalCount: number;
  csdm5IndicatorsFound: string[];
  needsUserConfirmation: boolean;
}

export interface PdiIngestedTable {
  name: string;
  label?: string;
  module?: PdiTableModule;
  recordCount: number;
  status: 'synced' | 'pending' | 'error';
  reachability?: TableReachabilityStatus;
  httpStatus?: number;
  csdmVersions?: CsdmVersion[];
  csdmStage?: CsdmStageTag;
  csdm4Domain?: string;
  csdm5Domain?: string;
  missingReason?: string;
  exceptionId?: string;
  discoveredViaScan?: boolean;
  lastUpdated?: string;
  errorMessage?: string;
  sampleRecords?: Record<string, string>[];
  /** What the scan read of this table: the evidence pack's provenance and completeness. */
  coverage?: TableCoverage;
}

export interface TableCoverage {
  table: string;
  /** Path and query used to read rows (no host, no credentials). */
  query: string;
  readAt: string;
  rowsRead: number;
  /** Exact row count from the Aggregate API, or null when it could not be counted. */
  totalCount: number | null;
  countSource: 'stats' | 'probe' | 'none';
  rowCap: number | null;
  /** The read stopped at the row cap before reaching the counted total. */
  capped: boolean;
  fullRead: boolean;
  /** Exact count known and every counted row read without error. */
  complete: boolean;
  partialError?: string;
}

export interface PdiConfig {
  instanceUrl: string; // e.g. https://<instance>.service-now.com
  username: string;
  apiToken: string;
  connected: boolean;
  mode: 'simulated' | 'live_pdi';
  authMethod?: 'oauth' | 'basic';
  oauthGrantType?: 'authorization_code' | 'client_credentials' | 'password';
  clientId?: string;
  version?: string;
  buildTag?: string;
  syncMode?: 'merge' | 'replace';
  lastSyncTimestamp?: string;
  lastScanSummary?: PdiScanSummary;
  frameworkDetection?: CsdmFrameworkDetection;
  authStatus?: 'authorized' | 'authorizing' | 'missing_secrets' | 'auth_failed';
  authError?: string;
  hasEnvCredentials?: boolean;
  missingEnvKeys?: string[];
  ingestedTables: PdiIngestedTable[];
}

export interface WsMessage<T = unknown> {
  type:
    | 'INIT_STATE'
    | 'TELEMETRY_UPDATE'
    | 'INCIDENT_TRIGGERED'
    | 'INCIDENT_RESOLVED'
    | 'CI_UPDATED'
    | 'PDI_SYNCED'
    | 'TRIGGER_CHAOS'
    | 'PULSE'
    | 'ACKNOWLEDGE_INCIDENT'
    | 'REMEDIATE_DUP'
    | 'REMEDIATE_HEALTH'
    | 'ATTEST_CI';
  payload: T;
  timestamp: string;
}

// ==========================================
// DECISION-MAKING & RESOURCE VISIBILITY TYPES
// ==========================================
export interface SpofVulnerability {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: 'host_density' | 'pdu_redundancy' | 'database_spof' | 'network_choke';
  affectedResource: string;
  description: string;
  impactedCount: number;
  impactedCis: string[];
  riskScore: number; // 0-100
  recommendedAction: string;
  actionPayload?: {
    actionType: 'vmotion' | 'add_pdu' | 'db_replica' | 'failover_cluster';
    targetId: string;
  };
}

export interface ResourceAllocationGroup {
  id: string;
  category: string;
  label: string;
  color: string;
  count: number;
  items: {
    id: string;
    name: string;
    class: string;
    host?: string;
    pdu?: string;
    status: CiStatus;
    cpu: number;
    mem: number;
    latencyMs: number;
    criticality: string;
  }[];
}

// ==========================================
// DECISION INTELLIGENCE ADVISOR (EA / ESM / SIAM / ITIL 5)
// ==========================================
export type DecisionIntelligenceTier = 'ALL' | 'Strategic' | 'Tactical' | 'Operational' | 'Administrator';
export type DecisionIntelligenceTargetStage = 'Crawl' | 'Walk' | 'Run' | 'Fly';

export interface DecisionIntelligenceKpi {
  kpi_id: string;
  governance_tier: 'Strategic' | 'Tactical' | 'Operational';
  persona: string;
  domain_pillar: string;
  kpi_name: string;
  current_value: number | string | null;
  raw_value?: number | string | null;
  exception_adjusted_value?: number | string | null;
  exempted_tables?: string[];
  exception_note?: string;
  unit?: string;
  data_status: 'measured' | 'partial' | 'insufficient_data';
  target_crawl: string;
  target_walk: string;
  target_run: string;
  target_fly: string;
  primary_tables: string[];
  key_columns_and_rels: string[];
  notes: string;
}

export interface DecisionIntelligenceGap {
  gap_type: string;
  source_table: string;
  count: number;
  severity: 'critical' | 'high' | 'medium' | 'low';
  summary: string;
  sample_ci_names?: string[];
}

export interface ServiceNowDependencyHit {
  sourceTable:
    | 'sys_script'
    | 'sys_script_include'
    | 'sys_hub_flow'
    | 'sys_report'
    | 'sys_script_client'
    | 'sys_ui_policy'
    | 'sys_transform_map';
  sysId: string;
  name: string;
  matchedTerm: string;
  tableOrTarget?: string;
  updatedOn?: string;
}

export interface GovernanceReviewDecisionRecord {
  itemKey: string;
  queueType: 'ownership' | 'semantic' | 'ba_rationalization';
  ciId: string;
  ciName: string;
  decision: 'approved' | 'rejected';
  proposedValue: string;
  reviewedBy: string;
  reviewedAt: string;
  appliedToServiceNow: boolean;
}

export interface ServiceNowDependencyScanResult {
  scannedAt: string;
  instanceUrl: string;
  mode: 'live_pdi' | 'disconnected' | 'acl_restricted';
  summaryNote: string;
  tablesProbed: Array<{
    tableName: string;
    label: string;
    status: 'scanned' | 'acl_restricted' | 'unavailable' | 'error';
    httpStatus?: number;
    matchedCount: number;
    errorMessage?: string;
  }>;
  hits: ServiceNowDependencyHit[];
  lifeCycleTablesCheck: Array<{
    tableName: string;
    status: 'populated' | 'empty' | 'acl_restricted' | 'unavailable';
    recordCount: number;
  }>;
}

export interface DecisionIntelligenceInput {
  instance_context: {
    instance_url: string;
    version: string;
    connected: boolean;
    last_sync_timestamp: string;
    target_csdm_stage: DecisionIntelligenceTargetStage;
    csdm_framework?: CsdmVersion;
    csdm_framework_confirmed?: boolean;
    total_cis_synced: number;
    total_relationships_synced: number;
    available_tables: { name: string; module: string; record_count: number }[];
    missing_or_empty_tables: string[];
    unavailable_or_restricted_tables?: { name: string; reachability: TableReachabilityStatus; reason: string }[];
    table_exceptions_count?: number;
    exempted_tables?: {
      table_name: string;
      reason_category: string;
      justification: string;
      affected_kpis: string[];
    }[];
    knowledge_articles_count?: number;
    locations_count?: number;
    subscribers_count?: number;
    customer_scenarios_summary?: {
      customer_code: string;
      customer_name: string;
      industry: string;
      scenario_count: number;
      scenario_titles: string[];
    }[];
  };
  migration_and_drift_context?: {
    release_family: string;
    pi_2_0_sync_cutoff_risk: string;
    paper_vs_product_drift_flags: string[];
    ownership_inference_candidates_count: number;
    multi_source_overlap_classes: { ci_class: string; sources: string[]; collision_count: number }[];
    semantic_relabel_candidates_count: number;
    use_case_itsm_touched_classes: { ci_class: string; total_cis: number; itsm_linked_records: number }[];
  };
  kpis: DecisionIntelligenceKpi[];
  observed_gaps: DecisionIntelligenceGap[];
  requested_tier: DecisionIntelligenceTier;
}

export interface DecisionIntelligenceReport {
  metadata: {
    evaluated_at: string;
    requested_tier: DecisionIntelligenceTier;
    csdm_framework?: CsdmVersion;
    overall_ai_readiness: 'Low' | 'Moderate' | 'High' | 'Insufficient Data';
    data_completeness_note: string;
    raw_vs_adjusted_note?: string;
  };
  executive_summary: {
    headline_verdict: string;
    whats_working_well: {
      tier: 'Strategic' | 'Tactical' | 'Operational';
      kpi_name: string;
      evidence: string;
      value_created: string;
    }[];
    needs_improvement: {
      tier: 'Strategic' | 'Tactical' | 'Operational';
      kpi_name: string;
      gap_summary: string;
      business_impact: string;
      cost_impact: string;
      risk_impact: string;
    }[];
  };
  brutal_debrief?: {
    watermelon_effects: {
      area: string;
      surface_metric: string;
      brutal_reality: string;
      divergence_ratio?: string;
      evidence: string;
    }[];
    ghost_ownership_and_orphans: string[];
    silent_duplication_and_drift: string[];
    knowledge_and_itsm_blind_spots: string[];
  };
  admin_governance_debrief?: {
    administrator_verdict: string;
    table_reachability_gaps: string[];
    exception_audit_warnings: string[];
    rbac_and_ai_guardrails: string[];
    azure_pdi_operational_risks: string[];
  };
  persona_insights: {
    governance_tier: 'Strategic' | 'Tactical' | 'Operational';
    persona: string;
    domain_pillar: string;
    kpi_name: string;
    current_value: number | string | null;
    benchmark_status: 'Below Crawl' | 'Crawl' | 'Walk' | 'Run' | 'Fly' | 'Insufficient Data';
    whats_good: string;
    needs_improvement: string;
    missing_fields_and_relationships: {
      target_object: string;
      missing_items: string[];
      why_it_matters_for_ai_and_governance: string;
    }[];
    impact_assessment: {
      business_impact: string;
      cost_impact: string;
      risk_impact: string;
    };
    recommended_path_forward: {
      immediate_actions: string[];
      governance_and_siam_actions: string[];
      ai_implementation_guardrail: string;
    };
    confidence: 'High' | 'Medium' | 'Low';
  }[];
  ai_product_readiness_roadmap: {
    blockers_to_clean_ai_product: string[];
    priority_remediation_sequence: {
      priority: number;
      workstream: string;
      target_tables_or_relationships: string[];
      outcome: string;
    }[];
    guardrails_enforced: string[];
  };
}

// ==========================================
// DUAL-MODE TELEMETRY: SCAN PDI VS STATELESS ZERO-COPY
// ==========================================
export type PdiExecutionMode = 'cached_scan' | 'stateless_zero_copy';

export type ZeroCopyTaskCategory =
  | 'all'
  | 'dedup'
  | 'cert'
  | 'incidents'
  | 'unowned'
  | 'stale'
  | 'incomplete';

export interface PdiModeBenchmarkMetrics {
  mode: PdiExecutionMode;
  measuredAt: string;
  durationMs: number;
  apiCallsCount: number;
  rowsTransferred: number;
  approxPayloadKb: number;
  cachedInMemoryRows: number;
  totalCisEvaluated: number;
  totalRelationshipsEvaluated: number;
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
  scopeNote: string;
}

export interface ZeroCopyTaskItem {
  id: string;
  category: Exclude<ZeroCopyTaskCategory, 'all'>;
  sourceTable: string;
  recordNumber?: string;
  ciSysId?: string;
  ciName: string;
  ciClass: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  summary: string;
  recommendedAction: string;
  state?: string;
  updatedOn?: string;
}

export interface ZeroCopyBlastRadiusNode {
  sysId: string;
  id: string;
  name: string;
  ciClass: string;
  tier: number;
  relType: string;
  hop: number;
}

export interface ZeroCopyBlastRadiusResult {
  rootCiSysId: string;
  rootCiId: string;
  rootCiName: string;
  ciClass: string;
  criticality: string;
  owner?: string;
  supportGroup?: string;
  affectedCisCount: number;
  maxCascadeDepth: number;
  upstreamCis: ZeroCopyBlastRadiusNode[];
  downstreamCis: ZeroCopyBlastRadiusNode[];
  activeIncidents: ServiceNowIncident[];
  openAlerts: ServiceNowAlert[];
  scheduledChanges: ServiceNowChange[];
  knowledgeArticles: ServiceNowKnowledgeArticle[];
  recommendedActions: string[];
  telemetry: {
    durationMs: number;
    apiCallsCount: number;
    rowsTransferred: number;
    cachedInMemoryRows: 0;
  };
}

export interface ZeroCopyKpiSnapshot {
  totalCis: number;
  totalRelationships: number;
  completeCisCount: number;
  completenessPercent: number;
  missingOwnerCount: number;
  inactiveOwnerCount: number;
  missingSupportGroupCount: number;
  missingManagedByGroupCount: number;
  staleOver90dCount: number;
  lifeCyclePopulatedCount: number;
  lifeCycleCoveragePercent: number;
  discoveryPopulatedCount: number;
  discoveryCoveragePercent: number;
  openDedupTasksCount: number;
  openCertTasksCount: number;
  openIncidentsCount: number;
  openMajorIncidentsCount: number;
  openProblemsCount: number;
  openChangesCount: number;
  openAlertsCount: number;
  knowledgeArticlesCount: number;
  locationsCount: number;
  subscribersCount: number;
  assetsCount: number;
  softwareInstallsCount: number;
  licensesCount: number;
  tableReachabilityRawPercent: number;
  tableReachabilityAdjustedPercent: number;
  catalogReachableCount: number;
  catalogTotalCount: number;
  exemptedTablesCount: number;
  discoverySources: { source: string; count: number }[];
}

export interface ZeroCopySnapshotResponse {
  success: boolean;
  mode: 'stateless_zero_copy';
  message?: string;
  instanceUrl?: string;
  version?: string;
  buildTag?: string;
  evaluatedAt: string;
  activeCsdmVersion: CsdmVersion;
  frameworkDetection: CsdmFrameworkDetection;
  benchmark: PdiModeBenchmarkMetrics;
  kpis: ZeroCopyKpiSnapshot;
  ingestedTables: PdiIngestedTable[];
  tasks: ZeroCopyTaskItem[];
  taskCounts: Record<Exclude<ZeroCopyTaskCategory, 'all'>, number>;
  totalTasksOpen: number;
  ciSearchOptions: Array<{
    sysId: string;
    id: string;
    name: string;
    ciClass: string;
    tier: number;
  }>;
  accuracyNotes: string[];
}
