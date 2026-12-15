/**
 * Enterprise Multi-Tenant CMDB/CSDM Platform Types
 * Covers RBAC, Microsoft Entra ID SSO, TOTP 2FA, Customers, Projects,
 * SDLC (Charter, Plans, Scrum, Kanban, Stories), Audit Logs and Azure PostgreSQL Migration.
 */

export type EnterpriseRole = 'admin' | 'project_manager' | 'cmdb_consultant' | 'viewer';

export type ProjectRole = 'project_manager' | 'cmdb_consultant' | 'architect' | 'viewer';

export type UserAccountStatus = 'pending' | 'approved' | 'suspended' | 'rejected';

export interface RolePermissions {
  canManageUsers: boolean;
  canApproveRequests: boolean;
  canManageAzureAndDb: boolean;
  canCreateCustomer: boolean;
  canEditCustomer: boolean;
  canDeleteCustomer: boolean;
  canCreateProject: boolean;
  canEditProject: boolean;
  canAssignProjectRoles: boolean;
  canManageSdlc: boolean; // Charter, Plans, Scrum, Kanban, Stories
  canUpdateAssignedStories: boolean;
  canManageCmdbAndPdi: boolean;
  canRequestTableExceptions: boolean;
  canApproveTableExceptions: boolean;
  canProvisionPdi: boolean;
  canRemediateIre: boolean;
  canRunAiAdvisor: boolean;
  canRunChaos: boolean;
  canExportData: boolean;
  canViewAuditLogs: boolean;
  /** Switch app-to-ServiceNow writes on or off (admin only). */
  canManageServiceNowWrites: boolean;
  /** Add, edit, delete or bind ServiceNow instance connections and credentials (admin only). */
  canConfigureServiceNowInstances: boolean;
  /** Record whether a client's contract allows its anonymised scores to be pooled (admin only). */
  canManageBenchmarkConsent: boolean;
  /** Read and change the product backlog in the Admin section (admin only). */
  canManageBacklog: boolean;
  /** Internal engagement portfolio across customers and its PDF/Excel exports (admin and project manager). */
  canViewPortfolio: boolean;
}

export const ROLE_PERMISSIONS_MATRIX: Record<EnterpriseRole, RolePermissions> = {
  admin: {
    canManageUsers: true,
    canApproveRequests: true,
    canManageAzureAndDb: true,
    canCreateCustomer: true,
    canEditCustomer: true,
    canDeleteCustomer: true,
    canCreateProject: true,
    canEditProject: true,
    canAssignProjectRoles: true,
    canManageSdlc: true,
    canUpdateAssignedStories: true,
    canManageCmdbAndPdi: true,
    canRequestTableExceptions: true,
    canApproveTableExceptions: true,
    canProvisionPdi: true,
    canRemediateIre: true,
    canRunAiAdvisor: true,
    canRunChaos: true,
    canExportData: true,
    canViewAuditLogs: true,
    canManageServiceNowWrites: true,
    canConfigureServiceNowInstances: true,
    canManageBenchmarkConsent: true,
    canManageBacklog: true,
    canViewPortfolio: true,
  },
  project_manager: {
    canManageUsers: false,
    canApproveRequests: false,
    canManageAzureAndDb: false,
    canCreateCustomer: true,
    canEditCustomer: true,
    canDeleteCustomer: false,
    canCreateProject: true,
    canEditProject: true,
    canAssignProjectRoles: true,
    canManageSdlc: true,
    canUpdateAssignedStories: true,
    canManageCmdbAndPdi: false,
    canRequestTableExceptions: true,
    canApproveTableExceptions: false,
    canProvisionPdi: false,
    canRemediateIre: false,
    canRunAiAdvisor: true,
    canRunChaos: false,
    canExportData: true,
    canViewAuditLogs: false,
    canManageServiceNowWrites: false,
    canConfigureServiceNowInstances: false,
    canManageBenchmarkConsent: false,
    canManageBacklog: false,
    canViewPortfolio: true,
  },
  cmdb_consultant: {
    canManageUsers: false,
    canApproveRequests: false,
    canManageAzureAndDb: false,
    canCreateCustomer: false,
    canEditCustomer: false,
    canDeleteCustomer: false,
    canCreateProject: false,
    canEditProject: false,
    canAssignProjectRoles: false,
    canManageSdlc: false,
    canUpdateAssignedStories: true,
    canManageCmdbAndPdi: true,
    canRequestTableExceptions: true,
    canApproveTableExceptions: false,
    canProvisionPdi: false,
    canRemediateIre: true,
    canRunAiAdvisor: true,
    canRunChaos: true,
    canExportData: true,
    canViewAuditLogs: false,
    canManageServiceNowWrites: false,
    canConfigureServiceNowInstances: false,
    canManageBenchmarkConsent: false,
    canManageBacklog: false,
    canViewPortfolio: false,
  },
  viewer: {
    canManageUsers: false,
    canApproveRequests: false,
    canManageAzureAndDb: false,
    canCreateCustomer: false,
    canEditCustomer: false,
    canDeleteCustomer: false,
    canCreateProject: false,
    canEditProject: false,
    canAssignProjectRoles: false,
    canManageSdlc: false,
    canUpdateAssignedStories: false,
    canManageCmdbAndPdi: false,
    canRequestTableExceptions: false,
    canApproveTableExceptions: false,
    canProvisionPdi: false,
    canRemediateIre: false,
    canRunAiAdvisor: false,
    canRunChaos: false,
    canExportData: true,
    canViewAuditLogs: false,
    canManageServiceNowWrites: false,
    canConfigureServiceNowInstances: false,
    canManageBenchmarkConsent: false,
    canManageBacklog: false,
    canViewPortfolio: false,
  },
};

export const ROLE_LABELS: Record<EnterpriseRole, string> = {
  admin: 'System Administrator',
  project_manager: 'Project Manager',
  cmdb_consultant: 'CMDB Consultant',
  viewer: 'Viewer (Read-Only)',
};

export interface EnterpriseUser {
  id: string;
  email: string;
  fullName: string;
  jobTitle: string;
  department: string;
  azureOid: string;
  role: EnterpriseRole;
  status: UserAccountStatus;
  totpEnabled: boolean;
  mfaVerifiedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  permissions?: RolePermissions;
}

export interface ImpersonatorInfo {
  id: string;
  email: string;
  role: EnterpriseRole;
  fullName?: string;
}

export interface AccessRequestRecord {
  id: string;
  email: string;
  fullName: string;
  department: string;
  jobTitle: string;
  requestedRole: EnterpriseRole;
  businessJustification: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export type ComplianceSector =
  | 'financial_services'
  | 'healthcare'
  | 'energy_utilities'
  | 'telecom_digital'
  | 'public_sector'
  | 'retail_commerce'
  | 'general_enterprise';

export type CustomerIsolationTier = 'shared_rls' | 'dedicated_schema' | 'dedicated_database';

export interface CustomerRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  code: string;
  name: string;
  industry: string;
  region: string;
  tier: 'Enterprise' | 'Strategic' | 'Mid-Market';
  sector?: ComplianceSector;
  regulatoryFrameworks?: string[];
  isolationTier?: CustomerIsolationTier;
  dataResidencyRegion?: string;
  primaryContactName: string;
  primaryContactEmail: string;
  servicenowInstanceUrl: string;
  status: 'active' | 'onboarding' | 'archived';
  /** Fictional sample data loaded from Admin > Demo data; removable in one step. */
  isDemo?: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  customerId: string;
  code: string;
  name: string;
  description: string;
  methodology: 'Scrum' | 'Kanban' | 'Hybrid';
  status: 'planning' | 'active' | 'on_hold' | 'completed' | 'archived';
  targetCsdmStage: 'Crawl' | 'Walk' | 'Run' | 'Fly';
  health: 'green' | 'amber' | 'red';
  /** Fictional sample data loaded from Admin > Demo data. */
  isDemo?: boolean;
  /** Set when plan content was copied in from another project. */
  clonedFrom?: { projectId: string; at: string; by: string; parts: string[] }[];
  startDate: string;
  targetEndDate: string;
  budgetUsd: number;
  managerId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMemberRecord {
  id: string;
  projectId: string;
  userId: string;
  projectRole: ProjectRole;
  assignedBy: string;
  assignedAt: string;
}

export interface ProjectCharterRecord {
  id: string;
  projectId: string;
  executiveSummary: string;
  businessCase: string;
  objectives: string[];
  inScope: string[];
  outOfScope: string[];
  successCriteria: string[];
  sponsorName: string;
  signoffStatus: 'draft' | 'in_review' | 'approved';
  signedOffAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface ProjectMilestoneRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  updatedAt?: string;
  projectId: string;
  phaseNumber: 1 | 2 | 3 | 4;
  title: string;
  description: string;
  ownerId: string;
  startDate: string;
  dueDate: string;
  progressPct: number;
  status: 'not_started' | 'in_progress' | 'completed' | 'at_risk';
  deliverablesSummary: string;
}

export interface SprintRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  updatedAt?: string;
  projectId: string;
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  status: 'planned' | 'active' | 'completed';
  velocityTarget: number;
  createdAt: string;
}

export type StoryStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
export type StoryPriority = 'critical' | 'high' | 'medium' | 'low';
export type StoryType = 'story' | 'task' | 'bug' | 'spike' | 'deliverable';

export interface StoryRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  projectId: string;
  sprintId: string | null;
  epic: string;
  storyKey: string;
  title: string;
  description: string;
  type: StoryType;
  status: StoryStatus;
  priority: StoryPriority;
  storyPoints: number;
  assigneeId: string | null;
  acceptanceCriteria: string[];
  csdmDomain: string;
  dueDate: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectRiskRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  updatedAt?: string;
  projectId: string;
  riskKey: string;
  title: string;
  category: 'CMDB Quality' | 'SIAM / Vendor' | 'Architecture' | 'Security / Compliance' | 'Schedule';
  likelihood: 1 | 2 | 3 | 4 | 5;
  impact: 1 | 2 | 3 | 4 | 5;
  severityScore: number;
  mitigationPlan: string;
  ownerId: string;
  status: 'open' | 'mitigating' | 'closed';
  createdAt: string;
}

export interface ActionPlanRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  updatedAt?: string;
  projectId: string;
  title: string;
  category: 'IRE Governance' | 'CSDM Alignment' | 'Discovery' | 'AI Readiness' | 'Regulatory Evidence' | 'SDLC Delivery';
  priority: StoryPriority;
  ownerId: string;
  dueDate: string;
  status: 'open' | 'in_progress' | 'completed';
  csdmTableRef: string;
  createdAt: string;
}

export interface AzureEnvironmentConfig {
  id: string;
  environmentName: 'Development' | 'Staging' | 'Production';
  subscriptionId: string;
  resourceGroup: string;
  appServiceName: string;
  linuxRuntime: string;
  region: string;
  postgresHost: string;
  postgresPort: number;
  postgresDb: string;
  postgresSslMode: 'require' | 'verify-full';
  entraTenantId: string;
  entraClientId: string;
  enforce2fa: boolean;
  allowedDomains: string[];
  updatedBy: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  ipAddress: string;
  createdAt: string;
}

export interface CmdbSnapshotRecord {
  id: string;
  projectId: string;
  instanceUrl: string;
  totalCis: number;
  totalRelationships: number;
  healthScore: number;
  capturedBy: string;
  capturedAt: string;
}

export interface PgColumnMeta {
  name: string;
  pgType: string;
  nullable: boolean;
  primaryKey?: boolean;
  unique?: boolean;
  foreignKey?: string; // e.g. 'customers(id)'
  defaultValue?: string;
}

export interface PgTableSchemaMeta {
  tableName: string;
  description: string;
  rowCount: number;
  columns: PgColumnMeta[];
  indexes: string[];
}

export type WorkspaceSectionView =
  // ASSURANCE (the product)
  | 'agent_readiness'
  | 'operations'
  | 'regulatory_evidence'
  | 'fix_work'
  | 'benchmarks'
  // ENGAGEMENTS
  | 'engagement_portfolio' // Internal portfolio across customers and projects (admin, PM)
  | 'home'
  | 'customers_projects'
  | 'upcoming_activities'
  | 'action_plans'
  // PORTFOLIO
  | 'unified_kpis' // Overall Consolidated RBAC KPI, Formulas, Multi-Instance, Workflows & Big-4 Debate
  | 'value_case' // Value & ROI business case
  | 'overview' // CMDB Command Center
  | 'pipeline_board'
  | 'risk_heatmap'
  | 'strategy' // CSDM Maturity
  // TRAINING & REFERENCE
  | 'training' // Training Center (long-form sourced material)
  | 'standards'
  | 'glossary'
  | 'governance' // IRE & Policies
  // ADMIN
  | 'admin_users'
  | 'admin_orgs'
  | 'admin_database'
  | 'admin_audit'
  | 'admin_ai_debrief'
  | 'intelligence' // Architecture AI Review
  | 'admin_azure'
  | 'admin_servicenow' // Single Admin-only ServiceNow connections, scope and E2E provisioning
  | 'admin_assessment' // Assessment mode + ServiceNow write control (admin only)
  | 'admin_backlog' // Product backlog (admin only)
  // SERVICE DATA BLUEPRINT & NATIVE SERVICENOW PLUGIN
  | 'sdb_blueprints'
  | 'sdb_tasks'
  | 'servicenow_plugin'
  // TOOLS & BUNDLE LATTICE
  | 'bundles'
  // GLOBAL CMDB MAP
  | 'visualizer';

export type ProjectPhaseView =
  // Phase 1: Project Setup
  | 'project_overview' // Charter & Summary
  | 'project_timeline' // Plans & Milestones
  | 'project_sdlc' // Stories, Scrum & Kanban
  | 'project_stakeholders' // Team RBAC
  // Phase 2: CMDB & Risk Analysis
  | 'project_kpis' // Project-Scoped KPIs, Formulas, Workflows & Debate
  | 'project_cmdb' // CMDB Command Center
  | 'project_operations' // ITSM Operations & Predictive Change Risk
  | 'project_topology' // Topology Map
  | 'project_ire' // IRE & Governance
  | 'project_risks' // Risk Register & Blast Radius
  // Phase 3: Planning & Improvement
  | 'project_ai_advisor' // Gap Analysis & AI Advisor
  | 'project_maturity' // Target State & Benchmarking
  | 'project_action_plan' // Action Plan & Roadmap
  // Phase 4: Continuity & Compliance
  | 'project_compliance' // Sign-Off & Standards
  | 'project_audit'; // Audit & Evidence

export type ExceptionReasonCategory =
  | 'Plugin Not Licensed'
  | 'ACL Restricted'
  | 'Out of Phase Scope'
  | 'Custom Architecture'
  | 'Decommissioned';

export interface CustomerTableExceptionRecord {
  id: string;
  customerId: string;
  projectId: string | null;
  tableName: string;
  reachabilityStatus: 'reachable_empty' | 'acl_restricted' | 'table_unavailable' | 'error';
  csdmVersion: 'csdm4' | 'csdm5' | 'both';
  reasonCategory: ExceptionReasonCategory;
  justification: string;
  affectedKpiIds: string[];
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerScenarioRecord {
  id: string;
  /** Set by autosave creates: `${userId}:${Idempotency-Key}`, so a retried POST returns this record. */
  idempotencyKey?: string;
  updatedAt?: string;
  customerId: string;
  projectId: string | null;
  scenarioCode: string;
  title: string;
  industryDomain: string;
  csdmFocus: string;
  targetStage: 'Crawl' | 'Walk' | 'Run' | 'Fly';
  description: string;
  expectedOutcome: string;
  primaryServiceName: string;
  linkedTables: string[];
  priority: StoryPriority;
  status: 'planned' | 'active' | 'validated';
  createdBy: string;
  createdAt: string;
}

/** Value & ROI inputs saved per project. Every figure on the page is computed from these. */
export interface ProjectValueCaseRecord {
  id: string;
  projectId: string;
  inputs: {
    currency: 'EUR' | 'GBP' | 'INR';
    blendedRate: number;
    remediationHoursPerMonth: number;
    remediationAutomationPct: number;
    incidentsPerMonth: number;
    incidentsWithCiIssuePct: number;
    minutesLostPerAffectedIncident: number;
    triageImprovementPct: number;
    migrationMappingHours: number;
    migrationAutomationPct: number;
    oneTimeCost: number;
    annualRunCost: number;
  };
  updatedBy: string;
  updatedAt: string;
}

/**
 * A CI attribute edit made in the CI inspector, saved per customer (tenant) and project. It is an
 * app-side annotation over the CMDB data read from ServiceNow and is never written to ServiceNow.
 */
export interface CiOverrideRecord {
  id: string;
  customerId: string;
  projectId: string | null;
  ciId: string;
  ciName: string;
  owner?: string;
  criticality?: 'mission_critical' | 'business_critical' | 'operational' | 'non_critical' | 'unspecified';
  updatedBy: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------
// Admin product backlog (src/server/backlog.ts, migration 006_admin_backlog)
// ---------------------------------------------------------------------------------------------
export const BACKLOG_TYPES = ['feature', 'bug', 'risk', 'decision', 'research'] as const;
export type BacklogType = (typeof BACKLOG_TYPES)[number];
export const BACKLOG_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type BacklogPriority = (typeof BACKLOG_PRIORITIES)[number];
export const BACKLOG_STATUSES = ['backlog', 'next', 'in_progress', 'blocked', 'done'] as const;
export type BacklogStatus = (typeof BACKLOG_STATUSES)[number];
export const BACKLOG_STATUS_LABELS: Record<BacklogStatus, string> = {
  backlog: 'Backlog',
  next: 'Next',
  in_progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
};

export interface BacklogItemRecord {
  id: string;
  title: string;
  description: string;
  type: BacklogType;
  priority: BacklogPriority;
  status: BacklogStatus;
  /** Free text: a person or a role. Empty = not assigned. */
  owner: string;
  /** YYYY-Qn, or empty. */
  targetQuarter: string;
  /** Grouping theme, free text (e.g. "Go-to-market"). */
  theme: string;
  tags: string[];
  /** Where the item comes from: a short label and an https link. */
  sourceLabel: string;
  sourceUrl: string;
  /** Set on items created by the one-time seed, so the seed never adds the same item twice. */
  seedKey?: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  idempotencyKey?: string;
}

/** One row: records that the one-time seed ran, so deleted seed items never come back. */
export interface BacklogMetaRecord {
  id: 'admin-backlog';
  seededAt: string;
  seededBy: string;
  seedVersion: number;
  seededCount: number;
}
