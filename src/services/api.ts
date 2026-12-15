import {
  ConfigurationItem,
  CiRelationship,
  BlastRadiusAnalysis,
  HistoricalEvent,
  PdiConfig,
  DeDuplicationTask,
  DataManagerPolicy,
  HealthIssueItem,
  DecisionIntelligenceTier,
  DecisionIntelligenceTargetStage,
  DecisionIntelligenceInput,
  DecisionIntelligenceReport,
  CsdmVersion,
  PdiModeBenchmarkMetrics,
  ZeroCopyBlastRadiusResult,
  ZeroCopySnapshotResponse,
  ZeroCopyTaskCategory,
  ZeroCopyTaskItem,
} from '../types/csdm';
import type {
  CiIntelChatRequest,
  CiIntelChatResponse,
  CiIntelContextResponse,
} from '../types/ciIntel';
import { getAuthToken, reportSessionEnded } from './enterpriseApi';

/**
 * fetch() that attaches the signed-in user's bearer token. The CMDB/PDI/AI routes now
 * require a session (they were previously open to anyone who could reach the server).
 */
function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers }).then(async (res) => {
    if (res.status === 401 && token) {
      const body = await res.clone().json().catch(() => null);
      if (body?.code === 'SESSION_EXPIRED' || body?.code === 'SESSION_INVALID') reportSessionEnded(body.message);
    }
    return res;
  });
}

export async function fetchCis(): Promise<ConfigurationItem[]> {
  try {
    const res = await authedFetch('/api/v1/cmdb/cis');
    const json = await res.json();
    return json.data || [];
  } catch (err) {
    console.error('Failed to fetch CIs:', err);
    return [];
  }
}

export async function fetchRelationships(): Promise<CiRelationship[]> {
  try {
    const res = await authedFetch('/api/v1/cmdb/relationships');
    const json = await res.json();
    return json.data || [];
  } catch (err) {
    console.error('Failed to fetch relationships:', err);
    return [];
  }
}

export async function fetchBlastRadius(
  ciId: string,
  projectId?: string | null,
): Promise<BlastRadiusAnalysis | null> {
  try {
    const url = projectId
      ? `/api/v1/projects/${encodeURIComponent(projectId)}/blast-radius/${encodeURIComponent(ciId)}`
      : `/api/v1/blast-radius/${encodeURIComponent(ciId)}`;
    const res = await authedFetch(url);
    const json = await res.json();
    return json.data || null;
  } catch (err) {
    console.error('Failed to calculate blast radius:', err);
    return null;
  }
}

export async function fetchHistory(): Promise<HistoricalEvent[]> {
  try {
    const res = await authedFetch('/api/v1/events/history');
    const json = await res.json();
    return json.data || [];
  } catch (err) {
    console.error('Failed to fetch history:', err);
    return [];
  }
}

export async function triggerChaosSimulation(targetCiId: string, scenario: string) {
  try {
    const res = await authedFetch('/api/v1/simulation/chaos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetCiId, scenario }),
    });
    return await res.json();
  } catch (err) {
    console.error('Failed to trigger chaos:', err);
    throw err;
  }
}

export async function resolveAllIncidents() {
  try {
    const res = await authedFetch('/api/v1/simulation/resolve', { method: 'POST' });
    return await res.json();
  } catch (err) {
    console.error('Failed to resolve incidents:', err);
    throw err;
  }
}

export async function updateCiRecord(id: string, updates: Partial<ConfigurationItem>) {
  try {
    const res = await authedFetch(`/api/v1/cmdb/cis/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    return await res.json();
  } catch (err) {
    console.error('Failed to update CI:', err);
    throw err;
  }
}

export interface PdiSyncResponse {
  success: boolean;
  message?: string;
  version?: string;
  buildTag?: string;
  scanSummary?: import('../types/csdm').PdiScanSummary;
  benchmark?: PdiModeBenchmarkMetrics;
  pdiConfig?: PdiConfig;
  cis?: ConfigurationItem[];
  relationships?: CiRelationship[];
  events?: HistoricalEvent[];
  dedupTasks?: DeDuplicationTask[];
  dataPolicies?: DataManagerPolicy[];
  healthIssues?: HealthIssueItem[];
  operationalData?: import('../types/csdm').PdiOperationalData;
}

export async function fetchPdiStatus(): Promise<PdiConfig | null> {
  try {
    const res = await authedFetch('/api/v1/pdi/status');
    const json = await res.json();
    return json.pdiConfig || null;
  } catch (err) {
    console.error('Failed to fetch PDI status:', err);
    return null;
  }
}

export async function fetchGovernanceState(): Promise<{
  dedupTasks?: DeDuplicationTask[];
  dataPolicies?: DataManagerPolicy[];
  healthIssues?: HealthIssueItem[];
  operationalData?: import('../types/csdm').PdiOperationalData;
} | null> {
  try {
    const res = await authedFetch('/api/v1/governance/state');
    const json = await res.json();
    return json.success ? json : null;
  } catch (err) {
    console.error('Failed to fetch governance state:', err);
    return null;
  }
}

export async function autoConnectServiceNowPdi(
  syncMode: 'merge' | 'replace' = 'replace',
): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/auto-connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncMode }),
  });
  return await res.json();
}

export async function connectServiceNowPdi(payload: {
  instanceUrl: string;
  username: string;
  apiToken: string;
  syncMode?: 'merge' | 'replace';
}): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function testServiceNowPdiConnection(): Promise<{
  success: boolean;
  connected?: boolean;
  latencyMs?: number;
  totalCis?: number;
  version?: string;
  buildTag?: string;
  message?: string;
  pdiConfig?: PdiConfig;
}> {
  const res = await authedFetch('/api/v1/pdi/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return await res.json();
}

export async function disconnectServiceNowPdi(): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/disconnect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return await res.json();
}

export async function syncServiceNowTables(
  syncMode: 'merge' | 'replace' = 'replace',
): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncMode }),
  });
  return await res.json();
}

export async function scanServiceNowPdi(
  syncMode: 'merge' | 'replace' = 'replace',
): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncMode }),
  });
  return await res.json();
}

export async function runZeroCopyQuery(): Promise<ZeroCopySnapshotResponse> {
  const res = await authedFetch('/api/v1/pdi/zero-copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return await res.json();
}

export async function fetchZeroCopyTasksApi(params: {
  category?: ZeroCopyTaskCategory;
  limit?: number;
  offset?: number;
  search?: string;
  projectId?: string | null;
  instanceId?: string;
}): Promise<{
  success: boolean;
  message?: string;
  tasks?: ZeroCopyTaskItem[];
  totalMatching?: number;
  category?: ZeroCopyTaskCategory;
  limit?: number;
  offset?: number;
  telemetry?: { durationMs: number; apiCallsCount: number; rowsTransferred: number; cachedInMemoryRows: 0 };
}> {
  const qs = new URLSearchParams();
  if (params.category) qs.set('category', params.category);
  if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
  if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
  if (params.search) qs.set('search', params.search);
  if (params.instanceId) qs.set('instanceId', params.instanceId);
  const baseUrl = params.projectId
    ? `/api/v1/projects/${encodeURIComponent(params.projectId)}/zero-copy/tasks`
    : '/api/v1/pdi/zero-copy/tasks';
  const res = await authedFetch(`${baseUrl}?${qs.toString()}`);
  return await res.json();
}

export async function fetchZeroCopyBlastRadiusApi(
  ciIdOrSysId: string,
  projectId?: string | null,
  instanceId?: string,
): Promise<{
  success: boolean;
  message?: string;
  data?: ZeroCopyBlastRadiusResult;
}> {
  const qs = instanceId ? `?instanceId=${encodeURIComponent(instanceId)}` : '';
  const baseUrl = projectId
    ? `/api/v1/projects/${encodeURIComponent(projectId)}/zero-copy/blast-radius/${encodeURIComponent(ciIdOrSysId)}`
    : `/api/v1/pdi/zero-copy/blast-radius/${encodeURIComponent(ciIdOrSysId)}`;
  const res = await authedFetch(`${baseUrl}${qs}`);
  return await res.json();
}

export async function confirmPdiCsdmFramework(
  version: CsdmVersion,
  confirmedBy?: string,
): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/confirm-framework', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, confirmedBy }),
  });
  return await res.json();
}

export async function scanServiceNowDependencies(): Promise<{
  success: boolean;
  scan?: import('../types/csdm').ServiceNowDependencyScanResult;
  message?: string;
}> {
  const res = await authedFetch('/api/v1/pdi/scan-dependencies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return await res.json();
}

export interface PdiProvisionPreviewData {
  instanceUrl: string;
  checkedAt: string;
  servicesIncluded: Array<{
    key: string;
    industryDomain: string;
    businessServiceName: string;
    locationName: string;
    estimatedUsers: number;
  }>;
  tableChecks: Array<{
    tableName: string;
    label: string;
    layer: string;
    reachable: boolean;
    httpStatus?: number;
    existingTotalRows: number;
    plannedRecords: number;
    willCreateEstimate: number;
    statusNote: string;
  }>;
  totalPlannedRecords: number;
  writableTablesCount: number;
  blockedOrMissingTablesCount: number;
  warnings: string[];
}

export interface PdiProvisionExecuteData {
  success: boolean;
  instanceUrl: string;
  executedAt: string;
  createdCount: number;
  reusedCount: number;
  skippedCount: number;
  servicesProvisioned: string[];
  tableResults: Array<{
    tableName: string;
    created: number;
    reused: number;
    skipped: number;
    error?: string;
    via?: 'ire' | 'table_api';
  }>;
  warnings: string[];
  dryRun?: boolean;
  writeMode?: 'ire';
  writeLog?: { ireCalls: number; tableApiWrites: number; blockedTableApiWrites: number };
}

export async function previewPdiProvisioning(
  serviceKeys?: string[],
  scope: 'all' | 'target_7' = 'all',
): Promise<{ success: boolean; message?: string; preview?: PdiProvisionPreviewData }> {
  const token = getAuthToken();
  const res = await authedFetch('/api/v1/pdi/provision-preview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ serviceKeys, scope }),
  });
  return await res.json();
}

export async function executePdiProvisioning(
  serviceKeys?: string[],
  scope: 'all' | 'target_7' = 'all',
  dryRun = false,
): Promise<PdiSyncResponse & { provisionResult?: PdiProvisionExecuteData; dryRun?: boolean; code?: string }> {
  const token = getAuthToken();
  const res = await authedFetch('/api/v1/pdi/provision-execute', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ serviceKeys, scope, dryRun }),
  });
  return await res.json();
}

export async function remediateHealthIssueApi(
  issueId: string,
  status: 'remediated' | 'whitelisted' = 'remediated',
): Promise<{ success: boolean; healthIssues?: HealthIssueItem[] }> {
  const res = await authedFetch('/api/v1/governance/remediate-health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ issueId, status }),
  });
  return await res.json();
}

export async function remediateDedupTaskApi(
  taskId: string,
  masterId: string,
): Promise<{ success: boolean; dedupTasks?: DeDuplicationTask[] }> {
  const res = await authedFetch('/api/v1/governance/remediate-dedup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId, masterId }),
  });
  return await res.json();
}

export async function fetchServiceNowOAuthConfig(): Promise<{
  redirectUri: string;
  isDevPreview?: boolean;
  hasEnvClientId: boolean;
  hasEnvClientSecret: boolean;
  hasEnvUsername?: boolean;
  hasEnvPassword?: boolean;
  hasEnvCredentials?: boolean;
  missingEnvKeys?: string[];
} | null> {
  try {
    const res = await authedFetch('/api/v1/pdi/oauth/config');
    const json = await res.json();
    return json.success ? json : null;
  } catch (err) {
    console.error('Failed to fetch ServiceNow OAuth config:', err);
    return null;
  }
}

export async function createServiceNowOAuthUrl(payload: {
  instanceUrl: string;
  clientId: string;
  clientSecret: string;
  syncMode?: 'merge' | 'replace';
  customRedirectUri?: string;
}): Promise<{ success: boolean; url?: string; redirectUri?: string; message?: string }> {
  const res = await authedFetch('/api/v1/pdi/oauth/url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function exchangeServiceNowOAuthCode(payload: {
  instanceUrl: string;
  clientId: string;
  clientSecret: string;
  codeOrUrl: string;
  redirectUri?: string;
  syncMode?: 'merge' | 'replace';
}): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/oauth/exchange-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function connectServiceNowOAuthToken(payload: {
  instanceUrl: string;
  clientId: string;
  clientSecret: string;
  grantType: 'client_credentials' | 'password';
  username?: string;
  password?: string;
  syncMode?: 'merge' | 'replace';
}): Promise<PdiSyncResponse> {
  const res = await authedFetch('/api/v1/pdi/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function fetchDecisionIntelligencePayload(
  tier: DecisionIntelligenceTier = 'ALL',
  targetStage: DecisionIntelligenceTargetStage = 'Walk',
  csdmVersion?: CsdmVersion,
  customerId?: string,
): Promise<{ success: boolean; inputPayload?: DecisionIntelligenceInput; message?: string }> {
  try {
    const params = new URLSearchParams({ tier, targetStage });
    if (csdmVersion) params.set('csdmVersion', csdmVersion);
    if (customerId) params.set('customerId', customerId);
    const res = await authedFetch(`/api/v1/ai/decision-intelligence/payload?${params.toString()}`);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const text = await res.text();
      return {
        success: false,
        message: `Server returned non-JSON response (HTTP ${res.status}): ${text.slice(0, 140)}`,
      };
    }
    return await res.json();
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Failed to fetch Decision Intelligence payload.',
    };
  }
}

export async function evaluateLiveIrePayloadApi(payload: {
  ciClass?: string;
  serialNumber?: string;
  macAddress?: string;
  name?: string;
  ipAddress?: string;
  fqdn?: string;
}): Promise<{
  success: boolean;
  mode?: string;
  outcome?: string;
  message?: string;
  matches?: {
    sysId: string;
    name: string;
    ciClass: string;
    serialNumber?: string;
    macAddress?: string;
    ipAddress?: string;
    discoverySource: string;
  }[];
}> {
  const res = await authedFetch('/api/v1/pdi/ire-evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function fetchGovernanceReviewDecisionsApi(): Promise<{
  success: boolean;
  decisions?: import('../types/csdm').GovernanceReviewDecisionRecord[];
}> {
  try {
    const res = await authedFetch('/api/v1/governance/review-decisions');
    return await res.json();
  } catch {
    return { success: false, decisions: [] };
  }
}

export async function saveGovernanceReviewDecisionApi(payload: {
  itemKey: string;
  queueType: 'ownership' | 'semantic' | 'ba_rationalization';
  ciId: string;
  ciName: string;
  decision: 'approved' | 'rejected';
  proposedValue: string;
  reviewedBy?: string;
}): Promise<{
  success: boolean;
  decisions?: import('../types/csdm').GovernanceReviewDecisionRecord[];
}> {
  const res = await authedFetch('/api/v1/governance/review-decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export async function runDecisionIntelligenceAnalysis(
  requestedTier: DecisionIntelligenceTier = 'ALL',
  targetStage: DecisionIntelligenceTargetStage = 'Walk',
  csdmVersion?: CsdmVersion,
  customerId?: string,
): Promise<{
  success: boolean;
  message?: string;
  inputPayload?: DecisionIntelligenceInput;
  report?: DecisionIntelligenceReport;
}> {
  try {
    const res = await authedFetch('/api/v1/ai/decision-intelligence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestedTier, targetStage, csdmVersion, customerId }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const text = await res.text();
      if (res.status === 504 || text.includes('504') || text.toLowerCase().includes('gateway time-out')) {
        return {
          success: false,
          message: 'The Decision Intelligence analysis timed out on the gateway (Cloud Run 504). Please select a specific tier (Strategic, Tactical, or Operational) to evaluate faster, then retry.',
        };
      }
      if (res.status === 502 || res.status === 503) {
        return {
          success: false,
          message: `The evaluation service is temporarily unavailable (HTTP ${res.status}). Please try again in a few moments.`,
        };
      }
      return {
        success: false,
        message: `Server returned HTTP ${res.status}: ${text.slice(0, 160)}`,
      };
    }

    const data = await res.json();
    return data;
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Network error calling Decision Intelligence evaluation service.',
    };
  }
}

export async function fetchCiIntelContext(
  activeProjectId?: string | null,
): Promise<CiIntelContextResponse | null> {
  try {
    const qs = activeProjectId ? `?activeProjectId=${encodeURIComponent(activeProjectId)}` : '';
    const res = await authedFetch(`/api/v1/ai/ci-intel/context${qs}`);
    const data = await res.json();
    return res.ok ? data : null;
  } catch (err) {
    console.error('Failed to fetch CI Intel context:', err);
    return null;
  }
}

export async function askCiIntelChatbot(
  payload: CiIntelChatRequest,
): Promise<CiIntelChatResponse> {
  try {
    const res = await authedFetch('/api/v1/ai/ci-intel/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Network error reaching CI Intel service.',
    };
  }
}

