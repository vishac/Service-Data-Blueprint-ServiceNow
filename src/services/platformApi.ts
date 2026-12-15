import { getAuthToken } from './enterpriseApi';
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
  PdiOperationalData,
  PdiScanSummary,
  ZeroCopySnapshotResponse,
} from '../types/csdm';
import type { EnterpriseRole } from '../types/enterprise';
import type { UnifiedKpiDashboardResult } from './kpiCatalog';
import type {
  AiDebateSessionRecord,
  AiHumanDecisionRecord,
  DiscoveredSchemaRegistryRecord,
  GapFindingRecord,
  KpiTrendPoint,
  LearningBestPracticeRecord,
  PolicyEnforcementLogRecord,
  ProjectInstanceScopeRecord,
  ProjectScopeFilter,
  RemediationWorkflowRecord,
  ScanJobRecord,
  ScanRunRecord,
  SchemaTelemetryProfileRecord,
  ServiceNowInstanceRecord,
} from '../types/platform';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(url, { ...init, headers: { ...headers, ...(init?.headers as any) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data as T;
}

export type SafeServiceNowInstance = Omit<ServiceNowInstanceRecord, 'sealedCredentials'> & {
  hasStoredCredentials: boolean;
};

export interface UnifiedKpiApiResponse {
  success: boolean;
  scope: 'overall' | 'project';
  projectId: string | null;
  projectName: string | null;
  role: EnterpriseRole;
  dashboard: UnifiedKpiDashboardResult;
  instances: SafeServiceNowInstance[];
  recentScanRuns: ScanRunRecord[];
  dailyTrends: KpiTrendPoint[];
  schemaSummary?: {
    totalDiscoveredTables: number;
    customTableCount: number;
    foundationTableCount: number;
    piiFieldsProtected: number;
  };
  policySummary?: {
    enabledOnConnect: number;
    alreadyActive: number;
    blocked: number;
    total: number;
  };
}

export function fetchUnifiedKpiDashboard(params: {
  projectId?: string | null;
  customerId?: string;
  instanceId?: string;
  csdmVersion?: CsdmVersion;
}): Promise<UnifiedKpiApiResponse> {
  const q = new URLSearchParams();
  if (params.projectId) q.set('projectId', params.projectId);
  if (params.customerId) q.set('customerId', params.customerId);
  if (params.instanceId) q.set('instanceId', params.instanceId);
  if (params.csdmVersion) q.set('csdmVersion', params.csdmVersion);
  return apiJson(`/api/v1/kpis/dashboard?${q.toString()}`);
}

export function snapshotCurrentKpis(params: {
  projectId?: string | null;
  customerId?: string;
  instanceId?: string;
}): Promise<{ success: boolean; scanRun: ScanRunRecord; gapsCreated: number; dashboard: UnifiedKpiDashboardResult }> {
  return apiJson('/api/v1/kpis/snapshot', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function fetchKpiTrends(params: {
  granularity: 'daily' | 'weekly' | 'monthly';
  projectId?: string | null;
  customerId?: string;
  instanceId?: string;
}): Promise<{ success: boolean; granularity: 'daily' | 'weekly' | 'monthly'; points: KpiTrendPoint[] }> {
  const q = new URLSearchParams({ granularity: params.granularity });
  if (params.projectId) q.set('projectId', params.projectId);
  if (params.customerId) q.set('customerId', params.customerId);
  if (params.instanceId) q.set('instanceId', params.instanceId);
  return apiJson(`/api/v1/kpis/trends?${q.toString()}`);
}

export function registerServiceNowInstance(payload: {
  customerId: string;
  projectId?: string | null;
  name: string;
  instanceUrl: string;
  environmentType: 'prod' | 'subprod' | 'dev' | 'pdi';
  authMethod: 'oauth_client_credentials' | 'oauth_password' | 'basic';
  username?: string;
  password?: string;
  clientId?: string;
  clientSecret?: string;
  pollSchedule?: 'manual' | 'daily' | 'weekly' | 'monthly';
  gdprPiiMinimization?: boolean;
}): Promise<{ success: boolean; data: SafeServiceNowInstance }> {
  return apiJson('/api/v1/instances', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateServiceNowInstance(
  instanceId: string,
  payload: {
    name?: string;
    instanceUrl?: string;
    environmentType?: 'prod' | 'subprod' | 'dev' | 'pdi';
    authMethod?: 'oauth_client_credentials' | 'oauth_password' | 'basic';
    username?: string;
    password?: string;
    clientId?: string;
    clientSecret?: string;
    pollSchedule?: 'manual' | 'daily' | 'weekly' | 'monthly';
    gdprPiiMinimization?: boolean;
  },
): Promise<{ success: boolean; data: SafeServiceNowInstance }> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchRegisteredInstances(customerId?: string): Promise<{
  success: boolean;
  data: SafeServiceNowInstance[];
}> {
  const qs = customerId ? `?customerId=${encodeURIComponent(customerId)}` : '';
  return apiJson(`/api/v1/instances${qs}`);
}

export function scanRegisteredInstance(instanceId: string): Promise<{
  success: boolean;
  scanRun: ScanRunRecord;
  gapsCreated: number;
  dashboard: UnifiedKpiDashboardResult;
}> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}/scan`, { method: 'POST' });
}

export function testRegisteredInstance(
  instanceId: string,
  projectId?: string | null,
): Promise<{
  success: boolean;
  message?: string;
  latencyMs: number;
  buildName?: string;
  releaseFamily?: string;
  totalCis?: number;
  policyActionsCount?: number;
  mined?: boolean;
  instance?: SafeServiceNowInstance;
}> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}/test`, {
    method: 'POST',
    body: JSON.stringify(projectId ? { projectId } : {}),
  });
}

export function deleteRegisteredInstance(instanceId: string): Promise<{ success: boolean }> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}`, { method: 'DELETE' });
}

export function fetchInstanceSchemaRegistry(instanceId: string): Promise<{
  success: boolean;
  tables: DiscoveredSchemaRegistryRecord[];
  profiles: SchemaTelemetryProfileRecord[];
}> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}/schema-registry`);
}

export function fetchInstancePolicyLogs(instanceId: string): Promise<{
  success: boolean;
  logs: PolicyEnforcementLogRecord[];
}> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}/policy-logs`);
}

export function enforceInstancePolicies(instanceId: string): Promise<{
  success: boolean;
  logs: PolicyEnforcementLogRecord[];
}> {
  return apiJson(`/api/v1/instances/${encodeURIComponent(instanceId)}/policies/enforce`, {
    method: 'POST',
  });
}

export interface ProjectInstanceScopeResponse {
  success: boolean;
  scope: ProjectInstanceScopeRecord;
  instances: SafeServiceNowInstance[];
  cachedTopologySummary: {
    instanceId: string;
    scopeSummaryLabel: string;
    updatedAt: string;
    cisCount: number;
    relationshipsCount: number;
    healthIssuesCount: number;
    scanSummary: PdiScanSummary | null;
  } | null;
  scanJobs: ScanJobRecord[];
}

export function fetchProjectInstanceScope(projectId: string): Promise<ProjectInstanceScopeResponse> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/instance-scope`);
}

export function saveProjectInstanceScope(
  projectId: string,
  payload: {
    instanceId: string;
    preferredMode: PdiExecutionMode;
    scopeFilter: ProjectScopeFilter;
  },
): Promise<{ success: boolean; scope: ProjectInstanceScopeRecord }> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/instance-scope`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function previewProjectScopeCounts(
  projectId: string,
  payload: {
    instanceId?: string;
    scopeFilter?: ProjectScopeFilter;
  },
): Promise<{
  success: boolean;
  preview: {
    totalCis: number;
    totalRelationships: number;
    openIncidents: number;
    scopeLabel: string;
    durationMs: number;
  };
}> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/instance-scope/preview`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface ProjectScopedTopologyResponse {
  success: boolean;
  hasCachedTopology: boolean;
  instanceId?: string;
  scopeSummaryLabel?: string;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  operationalData: PdiOperationalData;
  events: HistoricalEvent[];
  pdiConfig: PdiConfig | null;
  scanSummary: PdiScanSummary | null;
  updatedAt: string | null;
}

export function fetchProjectScopedTopology(projectId: string): Promise<ProjectScopedTopologyResponse> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/topology`);
}

export function runProjectZeroCopy(
  projectId: string,
  payload?: { instanceId?: string; scopeFilter?: ProjectScopeFilter },
): Promise<ZeroCopySnapshotResponse> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/zero-copy`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
}

export function enqueueProjectScanJob(
  projectId: string,
  payload: {
    instanceId?: string;
    jobType: 'cached_scan' | 'zero_copy' | 'dual_benchmark';
  },
): Promise<{ success: boolean; job: ScanJobRecord }> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/scans/jobs`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchProjectScanJobs(projectId: string): Promise<{
  success: boolean;
  jobs: ScanJobRecord[];
}> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/scans/jobs`);
}

export function fetchProjectScanJob(
  projectId: string,
  jobId: string,
): Promise<{ success: boolean; job: ScanJobRecord }> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/scans/jobs/${encodeURIComponent(jobId)}`);
}

export function cancelProjectScanJobApi(
  projectId: string,
  jobId: string,
): Promise<{ success: boolean; job: ScanJobRecord }> {
  return apiJson(`/api/v1/projects/${encodeURIComponent(projectId)}/scans/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
}

export function fetchGapFindings(params: { projectId?: string | null; customerId?: string }): Promise<{
  success: boolean;
  data: GapFindingRecord[];
}> {
  const q = new URLSearchParams();
  if (params.projectId) q.set('projectId', params.projectId);
  if (params.customerId) q.set('customerId', params.customerId);
  return apiJson(`/api/v1/gaps?${q.toString()}`);
}

export function fetchRemediationWorkflows(projectId?: string | null): Promise<{
  success: boolean;
  data: RemediationWorkflowRecord[];
}> {
  const q = new URLSearchParams();
  if (projectId) q.set('projectId', projectId);
  return apiJson(`/api/v1/workflows?${q.toString()}`);
}

export function createRemediationWorkflowFromGap(params: {
  gapId: string;
  projectId?: string | null;
  targetSystem: 'in_app_sdlc' | 'servicenow_script' | 'servicenow_ire';
}): Promise<{ success: boolean; workflow: RemediationWorkflowRecord }> {
  return apiJson('/api/v1/workflows/from-gap', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function decideRemediationWorkflow(
  workflowId: string,
  decision: 'approved' | 'rejected',
): Promise<{ success: boolean; workflow: RemediationWorkflowRecord }> {
  return apiJson(`/api/v1/workflows/${encodeURIComponent(workflowId)}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  });
}

export function fetchMultiAgentDebates(projectId?: string | null): Promise<{
  success: boolean;
  sessions: AiDebateSessionRecord[];
  humanDecisions: AiHumanDecisionRecord[];
}> {
  const q = new URLSearchParams();
  if (projectId) q.set('projectId', projectId);
  return apiJson(`/api/v1/debates?${q.toString()}`);
}

export function runMultiAgentDebateApi(params: {
  projectId?: string | null;
  customerId?: string;
  instanceId?: string | null;
  topic?: string;
}): Promise<{ success: boolean; session: AiDebateSessionRecord }> {
  return apiJson('/api/v1/debates/run', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function recordHumanDebateDecisionApi(
  debateId: string,
  params: { decision: 'approved' | 'rejected' | 'modified'; rationale: string },
): Promise<{ success: boolean; decision: AiHumanDecisionRecord }> {
  return apiJson(`/api/v1/debates/${encodeURIComponent(debateId)}/decision`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function fetchLearningBestPractices(): Promise<{
  success: boolean;
  detectedRelease: string;
  practices: LearningBestPracticeRecord[];
}> {
  return apiJson('/api/v1/learning/best-practices');
}

export function addLearningBestPractice(payload: {
  csdmVersion: 'csdm4' | 'csdm5' | 'csdm6_preview' | 'brazil_release';
  category: 'release_delta' | 'csdm_modeling' | 'ai_governance' | 'cmdb_hygiene' | 'regulatory';
  title: string;
  summary: string;
  sourceLabel: string;
  sourceUrl: string;
}): Promise<{ success: boolean; practice: LearningBestPracticeRecord }> {
  return apiJson('/api/v1/learning/best-practices', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
