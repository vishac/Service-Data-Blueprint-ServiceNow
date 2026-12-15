import {
  EnterpriseUser,
  EnterpriseRole,
  ImpersonatorInfo,
  ProjectRole,
  AccessRequestRecord,
  CustomerRecord,
  ProjectRecord,
  ProjectMemberRecord,
  ProjectCharterRecord,
  ProjectMilestoneRecord,
  SprintRecord,
  StoryRecord,
  ProjectRiskRecord,
  ActionPlanRecord,
  AzureEnvironmentConfig,
  AuditLogRecord,
  BacklogItemRecord,
  BacklogMetaRecord,
  CmdbSnapshotRecord,
  CustomerTableExceptionRecord,
  CustomerScenarioRecord,
  ExceptionReasonCategory,
  PgTableSchemaMeta,
  ProjectValueCaseRecord,
  CiOverrideRecord,
} from '../types/enterprise';

/**
 * In-memory Bearer session token store (never persisted to localStorage/sessionStorage for XSS safety).
 */
let activeBearerToken: string | null = null;

export function setAuthToken(token: string | null) {
  activeBearerToken = token;
}

export function getAuthToken(): string | null {
  return activeBearerToken;
}

/**
 * Error from an API call. `status` is the HTTP status (0 when the request never reached the
 * server) and `field` names the form field the server rejected, when it says so, so forms can
 * show the message next to that input.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly field: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Options autosave adds to a write: an Idempotency-Key for creates. */
export interface WriteOptions {
  idempotencyKey?: string;
}

/** Called once when the server refuses the current session (8-hour limit reached or revoked). */
let sessionEndedHandler: ((message: string) => void) | null = null;
export function onSessionEnded(handler: ((message: string) => void) | null) {
  sessionEndedHandler = handler;
}
export function reportSessionEnded(message = 'Your session has ended after 8 hours without activity. Please sign in again.') {
  if (!activeBearerToken) return;
  activeBearerToken = null;
  sessionEndedHandler?.(message);
}

/** Seconds since epoch when the current session token expires (read from its payload), or null. */
export function getSessionExpiry(token: string | null = activeBearerToken): number | null {
  try {
    const body = token?.split('.')[1];
    if (!body) return null;
    const json = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp === 'number' ? json.exp : null;
  } catch {
    return null;
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}, write: WriteOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (activeBearerToken) {
    headers['Authorization'] = `Bearer ${activeBearerToken}`;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (write.idempotencyKey) headers['Idempotency-Key'] = write.idempotencyKey;
  // keepalive lets a save started while the page is closing still reach the server.
  const keepalive = typeof options.body === 'string' && options.body.length < 60_000;
  let res: Response;
  try {
    res = await fetch(url, { ...options, headers, ...(keepalive ? { keepalive: true } : {}) });
  } catch (err) {
    throw new ApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text();
    throw new ApiError(text || `HTTP ${res.status}`, res.ok ? 502 : res.status);
  }
  const json = await res.json();
  if (res.status === 401 && activeBearerToken && (json?.code === 'SESSION_EXPIRED' || json?.code === 'SESSION_INVALID')) {
    reportSessionEnded(json?.message);
  }
  if (!res.ok) {
    throw new ApiError(
      json?.message || json?.error || `Request failed (HTTP ${res.status})`,
      res.status,
      typeof json?.field === 'string' ? json.field : null,
    );
  }
  return json as T;
}

// ---------- Auth & SSO + 2FA ----------

export interface AuthConfigResponse {
  success: boolean;
  /** entra = Microsoft sign-in; demo = dev-only email + code; disabled = no sign-in configured. */
  authMode: 'entra' | 'demo' | 'disabled';
  appEnv: 'development' | 'test' | 'staging' | 'production';
  /** True while the testing-only demo login is on (may be alongside Entra outside production). */
  demoLoginActive: boolean;
  entraLiveConfigured: boolean;
  tenantId: string;
  enforce2fa: boolean;
  environmentName: string;
  allowedDomains: string[];
  directoryAccounts: {
    email: string;
    fullName: string;
    role: EnterpriseRole;
    jobTitle: string;
    department: string;
  }[];
}

export function fetchAuthConfig() {
  return apiFetch<AuthConfigResponse>('/api/v1/auth/config');
}

export interface InitiateSsoResponse {
  success: boolean;
  challengeId: string;
  mfaRequired: boolean;
  userPreview: {
    email: string;
    fullName: string;
    role: EnterpriseRole;
    department: string;
  };
  totpSetup: {
    issuer: string;
    secretFormatted?: string;
    otpauthUri?: string;
    sandboxLiveCode?: string;
  };
}

export function initiateMicrosoftSso(email: string) {
  return apiFetch<InitiateSsoResponse>('/api/v1/auth/microsoft/initiate', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function verifyMfaCode(challengeId: string, code: string) {
  return apiFetch<{ success: boolean; token: string; user: EnterpriseUser }>('/api/v1/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });
}

export function submitAccessRequest(payload: {
  email: string;
  fullName: string;
  department: string;
  jobTitle: string;
  requestedRole: EnterpriseRole;
  businessJustification: string;
}) {
  return apiFetch<{ success: boolean; message: string; data: AccessRequestRecord }>('/api/v1/auth/request-access', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** Full-page navigation: the server redirects to Entra with state, nonce and PKCE. */
export const ENTRA_LOGIN_PATH = '/api/v1/auth/microsoft/login';

/** After the Entra callback, trade the one-shot HttpOnly handoff cookie for the session token. */
export function resumeMicrosoftSession() {
  return apiFetch<{ success: boolean; token: string; user: EnterpriseUser }>('/api/v1/auth/microsoft/session', {
    method: 'POST',
    credentials: 'same-origin',
  });
}

export function fetchEntraLogoutUrl() {
  return apiFetch<{ success: boolean; url: string }>('/api/v1/auth/microsoft/logout-url');
}

/** Renew the session for another 8 hours from now (sliding). Updates the in-memory token. */
export async function extendSession(): Promise<{
  token: string;
  expiresAt: number;
  impersonatedBy?: ImpersonatorInfo | null;
}> {
  const r = await apiFetch<{
    success: boolean;
    token: string;
    expiresAt: number;
    impersonatedBy?: ImpersonatorInfo | null;
  }>('/api/v1/auth/session/extend', { method: 'POST' });
  activeBearerToken = r.token;
  return r;
}

export function impersonateUser(targetUserId: string) {
  return apiFetch<{
    success: boolean;
    token: string;
    user: EnterpriseUser;
    impersonatedBy: ImpersonatorInfo;
  }>('/api/v1/auth/impersonate', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export function stopImpersonating() {
  return apiFetch<{
    success: boolean;
    token: string;
    user: EnterpriseUser;
    impersonatedBy: null;
  }>('/api/v1/auth/stop-impersonate', { method: 'POST' });
}

export function logoutSession() {
  return apiFetch<{ success: boolean }>('/api/v1/auth/logout', { method: 'POST' });
}

// ---------- Users & Admin Approvals ----------

export function fetchUsersDirectory() {
  return apiFetch<{ success: boolean; data: EnterpriseUser[] }>('/api/v1/users');
}

export function fetchAccessRequests() {
  return apiFetch<{ success: boolean; data: AccessRequestRecord[] }>('/api/v1/admin/access-requests');
}

export function reviewAccessRequest(
  id: string,
  payload: {
    decision: 'approved' | 'rejected';
    assignedRole?: EnterpriseRole;
    projectIds?: string[];
    projectRole?: ProjectRole;
  },
) {
  return apiFetch<{ success: boolean; data: AccessRequestRecord; user: EnterpriseUser | null }>(
    `/api/v1/admin/access-requests/${id}/review`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
}

export function updateUserAdmin(
  id: string,
  payload: { role?: EnterpriseRole; status?: string; reset2fa?: boolean; department?: string; jobTitle?: string },
) {
  return apiFetch<{ success: boolean; data: EnterpriseUser }>(`/api/v1/admin/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchAuditLogs() {
  return apiFetch<{ success: boolean; data: AuditLogRecord[] }>('/api/v1/admin/audit-logs');
}

// ---------- Customers & Projects ----------

export interface CustomerWithStats extends CustomerRecord {
  projectCount: number;
}

export function fetchCustomers() {
  return apiFetch<{ success: boolean; data: CustomerWithStats[] }>('/api/v1/customers');
}

export function createCustomer(payload: Partial<CustomerRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: CustomerRecord }>('/api/v1/customers', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateCustomer(id: string, payload: Partial<CustomerRecord>) {
  return apiFetch<{ success: boolean; data: CustomerRecord }>(`/api/v1/customers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export interface ProjectSummary extends ProjectRecord {
  customerName: string;
  customerCode: string;
  memberCount: number;
  storyCount: number;
  completedStoryCount: number;
  openRiskCount: number;
}

export function fetchProjects() {
  return apiFetch<{ success: boolean; data: ProjectSummary[] }>('/api/v1/projects');
}

export function createProject(payload: Partial<ProjectRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: ProjectRecord }>('/api/v1/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateProject(id: string, payload: Partial<ProjectRecord>) {
  return apiFetch<{ success: boolean; data: ProjectRecord }>(`/api/v1/projects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export interface ProjectWorkspaceData {
  project: ProjectRecord;
  customer: CustomerRecord | null;
  members: Array<ProjectMemberRecord & { user: EnterpriseUser | null }>;
  charter: ProjectCharterRecord | null;
  milestones: ProjectMilestoneRecord[];
  sprints: SprintRecord[];
  stories: StoryRecord[];
  risks: ProjectRiskRecord[];
  actionPlans: ActionPlanRecord[];
  snapshots: CmdbSnapshotRecord[];
  auditLogs: AuditLogRecord[];
}

export function fetchProjectWorkspace(projectId: string) {
  return apiFetch<{ success: boolean; data: ProjectWorkspaceData }>(`/api/v1/projects/${projectId}/workspace`);
}

export function assignProjectMember(projectId: string, userId: string, projectRole: ProjectRole) {
  return apiFetch<{ success: boolean }>(`/api/v1/projects/${projectId}/members`, {
    method: 'POST',
    body: JSON.stringify({ userId, projectRole }),
  });
}

export function removeProjectMember(projectId: string, memberId: string) {
  return apiFetch<{ success: boolean }>(`/api/v1/projects/${projectId}/members/${memberId}`, {
    method: 'DELETE',
  });
}

// ---------- Charter, Milestones, Sprints, Stories, Risks, Action Plans ----------

export function saveProjectCharter(projectId: string, payload: Partial<ProjectCharterRecord>) {
  return apiFetch<{ success: boolean; data: ProjectCharterRecord }>(`/api/v1/projects/${projectId}/charter`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function createProjectMilestone(projectId: string, payload: Partial<ProjectMilestoneRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: ProjectMilestoneRecord }>(`/api/v1/projects/${projectId}/milestones`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateMilestone(id: string, payload: Partial<ProjectMilestoneRecord>) {
  return apiFetch<{ success: boolean; data: ProjectMilestoneRecord }>(`/api/v1/milestones/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createSprint(projectId: string, payload: Partial<SprintRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: SprintRecord }>(`/api/v1/projects/${projectId}/sprints`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateSprint(id: string, payload: Partial<SprintRecord>) {
  return apiFetch<{ success: boolean; data: SprintRecord }>(`/api/v1/sprints/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchAllStories() {
  return apiFetch<{ success: boolean; data: StoryRecord[] }>('/api/v1/stories');
}

export function createStory(projectId: string, payload: Partial<StoryRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: StoryRecord }>(`/api/v1/projects/${projectId}/stories`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateStory(id: string, payload: Partial<StoryRecord>) {
  return apiFetch<{ success: boolean; data: StoryRecord }>(`/api/v1/stories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteStory(id: string) {
  return apiFetch<{ success: boolean }>(`/api/v1/stories/${id}`, { method: 'DELETE' });
}

export function fetchAllRisks() {
  return apiFetch<{ success: boolean; data: ProjectRiskRecord[] }>('/api/v1/risks');
}

export function createRisk(projectId: string, payload: Partial<ProjectRiskRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: ProjectRiskRecord }>(`/api/v1/projects/${projectId}/risks`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateRisk(id: string, payload: Partial<ProjectRiskRecord>) {
  return apiFetch<{ success: boolean; data: ProjectRiskRecord }>(`/api/v1/risks/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchAllActionPlans() {
  return apiFetch<{ success: boolean; data: ActionPlanRecord[] }>('/api/v1/action-plans');
}

export function createActionPlan(projectId: string, payload: Partial<ActionPlanRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: ActionPlanRecord }>(`/api/v1/projects/${projectId}/action-plans`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, write);
}

export function updateActionPlan(id: string, payload: Partial<ActionPlanRecord>) {
  return apiFetch<{ success: boolean; data: ActionPlanRecord }>(`/api/v1/action-plans/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// ---------- Assurance score records (counts and percentages only) ----------

export function fetchAssuranceScores() {
  return apiFetch<{
    success: boolean;
    instance: string;
    history: import('./assurance').AssuranceScoreRecord[];
    benchmark: import('./assurance').Benchmark;
    consent: BenchmarkConsentView | null;
  }>('/api/v1/assurance/scores');
}

export interface BenchmarkConsentView {
  instance: string;
  pooling: boolean;
  contractReference: string;
  recordedAt: string;
  recordedBy: string;
}

export function updateBenchmarkConsent(pooling: boolean, contractReference: string) {
  return apiFetch<{ success: boolean; instance: string; consent: BenchmarkConsentView }>('/api/v1/assurance/consent', {
    method: 'PUT',
    body: JSON.stringify({ pooling, contractReference }),
  });
}

export function recordAssuranceScore() {
  return apiFetch<{ success: boolean; record: import('./assurance').AssuranceScoreRecord }>('/api/v1/assurance/scores', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// ---------- Database Explorer, PostgreSQL 16 Exports & Azure Config ----------

export interface DatabaseSchemaResponse {
  success: boolean;
  meta: {
    schemaVersion: string;
    currentEngine: string;
    targetEngine: string;
    totalTables: number;
    totalRecords: number;
    databaseUrlConfigured: boolean;
  };
  tables: PgTableSchemaMeta[];
  previews: Record<string, unknown[]>;
}

export function fetchDatabaseSchema() {
  return apiFetch<DatabaseSchemaResponse>('/api/v1/database/schema');
}

export async function downloadDatabaseArtifact(endpoint: string, fallbackFilename: string) {
  const headers: Record<string, string> = {};
  if (activeBearerToken) {
    headers['Authorization'] = `Bearer ${activeBearerToken}`;
  }
  const res = await fetch(endpoint, { headers });
  if (!res.ok) {
    throw new Error(`Export failed (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface AzureConfigResponse {
  success: boolean;
  data: AzureEnvironmentConfig | null;
  runtimeEnv: {
    nodeVersion: string;
    entraIdSecretBound: boolean;
    databaseUrlBound: boolean;
    aiEngineBound: boolean;
    servicenowCredsBound: boolean;
  };
}

export function fetchAzureConfig() {
  return apiFetch<AzureConfigResponse>('/api/v1/azure/config');
}

export function saveAzureConfig(payload: Partial<AzureEnvironmentConfig>) {
  return apiFetch<{ success: boolean; data: AzureEnvironmentConfig }>('/api/v1/azure/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

// ---------- Customer Table Exceptions & Scenarios ----------

export function fetchTableExceptions(params?: { customerId?: string; status?: string }) {
  const qs = new URLSearchParams();
  if (params?.customerId) qs.set('customerId', params.customerId);
  if (params?.status) qs.set('status', params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ success: boolean; data: CustomerTableExceptionRecord[] }>(
    `/api/v1/governance/table-exceptions${suffix}`,
  );
}

export function createTableException(payload: {
  customerId: string;
  projectId?: string | null;
  tableName: string;
  reachabilityStatus: 'reachable_empty' | 'acl_restricted' | 'table_unavailable' | 'error';
  csdmVersion?: 'csdm4' | 'csdm5' | 'both';
  reasonCategory: ExceptionReasonCategory;
  justification: string;
  affectedKpiIds?: string[];
  autoApprove?: boolean;
}) {
  return apiFetch<{ success: boolean; data: CustomerTableExceptionRecord }>(
    '/api/v1/governance/table-exceptions',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function reviewTableException(
  id: string,
  payload: { status: 'approved' | 'rejected' | 'pending'; justification?: string; affectedKpiIds?: string[] },
) {
  return apiFetch<{ success: boolean; data: CustomerTableExceptionRecord }>(
    `/api/v1/governance/table-exceptions/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function deleteTableException(id: string) {
  return apiFetch<{ success: boolean }>(`/api/v1/governance/table-exceptions/${id}`, {
    method: 'DELETE',
  });
}

export function fetchCustomerScenarios(customerId?: string) {
  const qs = customerId ? `?customerId=${encodeURIComponent(customerId)}` : '';
  return apiFetch<{ success: boolean; data: CustomerScenarioRecord[] }>(
    `/api/v1/customers/scenarios${qs}`,
  );
}

export function createCustomerScenario(
  customerId: string,
  payload: Partial<CustomerScenarioRecord>,
  write: WriteOptions = {},
) {
  return apiFetch<{ success: boolean; data: CustomerScenarioRecord }>(
    `/api/v1/customers/${customerId}/scenarios`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    write,
  );
}

export function updateCustomerScenario(
  id: string,
  payload: Partial<CustomerScenarioRecord>,
) {
  return apiFetch<{ success: boolean; data: CustomerScenarioRecord }>(
    `/api/v1/customers/scenarios/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

// ---------------------------------------------------------------- lifecycle & cloning

export interface DeleteImpact {
  canDelete: boolean;
  counts: Record<string, number>;
  customer?: { id: string; code: string; name: string };
  project?: { id: string; code: string; name: string };
  projects?: { id: string; code: string; name: string }[];
}

export function fetchCustomerDeleteImpact(id: string) {
  return apiFetch<{ success: boolean; data: DeleteImpact }>(`/api/v1/customers/${id}/delete-impact`);
}

export function deleteCustomer(id: string, confirmCode: string) {
  return apiFetch<{ success: boolean; data: { projectsRemoved: number; rowsRemoved: number } }>(`/api/v1/customers/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirmCode }),
  });
}

export function fetchProjectDeleteImpact(id: string) {
  return apiFetch<{ success: boolean; data: DeleteImpact }>(`/api/v1/projects/${id}/delete-impact`);
}

export function deleteProject(id: string, confirmCode: string) {
  return apiFetch<{ success: boolean; data: { rowsRemoved: number } }>(`/api/v1/projects/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirmCode }),
  });
}

export type ClonePart = 'charter' | 'milestones' | 'sprints' | 'stories' | 'risks' | 'actionPlans';

export function cloneProjectPlan(targetProjectId: string, sourceProjectId: string, parts: ClonePart[]) {
  return apiFetch<{ success: boolean; data: { counts: Record<string, number> } }>(`/api/v1/projects/${targetProjectId}/clone`, {
    method: 'POST',
    body: JSON.stringify({ sourceProjectId, parts }),
  });
}

export function cloneCustomerScenarios(targetCustomerId: string, scenarioIds: string[]) {
  return apiFetch<{ success: boolean; data: CustomerScenarioRecord[] }>(`/api/v1/customers/${targetCustomerId}/scenarios/clone`, {
    method: 'POST',
    body: JSON.stringify({ scenarioIds }),
  });
}

export function fetchProjectValueCase(projectId: string) {
  return apiFetch<{ success: boolean; data: ProjectValueCaseRecord | null }>(`/api/v1/projects/${projectId}/value-case`);
}

export function saveProjectValueCase(projectId: string, inputs: Partial<ProjectValueCaseRecord['inputs']>) {
  return apiFetch<{ success: boolean; data: ProjectValueCaseRecord }>(`/api/v1/projects/${projectId}/value-case`, {
    method: 'PUT',
    body: JSON.stringify(inputs),
  });
}

export function fetchCiOverrides(projectId: string) {
  return apiFetch<{ success: boolean; data: CiOverrideRecord[] }>(`/api/v1/projects/${projectId}/ci-overrides`);
}

export function saveCiOverride(
  projectId: string,
  ciId: string,
  payload: Partial<Pick<CiOverrideRecord, 'ciName' | 'owner' | 'criticality'>>,
) {
  return apiFetch<{ success: boolean; data: CiOverrideRecord }>(
    `/api/v1/projects/${projectId}/ci-overrides/${encodeURIComponent(ciId)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
  );
}

// ---------- ServiceNow write control (admin switch for every write from this app to ServiceNow) ----------
export interface ServiceNowWriteSettings {
  tenantId: string;
  writesEnabled: boolean;
  writeMode: 'ire';
  nonCmdbTableWrites: boolean;
  ireDataSource: string;
  /** Assessment workspace: writes and provisioning locked off; an admin can clear it with a reason (audited). */
  assessmentMode: boolean;
  assessmentModeSource: 'env' | 'setting' | null;
  assessmentModeSince: string | null;
  assessmentModeHistory?: Array<{ on: boolean; at: string; by: string; reason?: string }>;
  updatedAt: string | null;
  updatedBy: string | null;
}

export function fetchServiceNowWriteSettings() {
  return apiFetch<{ success: boolean; settings: ServiceNowWriteSettings }>('/api/v1/admin/servicenow-write-settings');
}

export function saveServiceNowWriteSettings(
  patch: Partial<Pick<ServiceNowWriteSettings, 'writesEnabled' | 'nonCmdbTableWrites' | 'ireDataSource' | 'assessmentMode'>> & { reason?: string },
) {
  return apiFetch<{ success: boolean; settings: ServiceNowWriteSettings }>('/api/v1/admin/servicenow-write-settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

// ---------- Admin product backlog (admins only) ----------

export function fetchBacklog() {
  return apiFetch<{ success: boolean; data: BacklogItemRecord[]; meta: BacklogMetaRecord | null; seededNow: number }>(
    '/api/v1/admin/backlog',
  );
}

export function createBacklogItem(payload: Partial<BacklogItemRecord>, write: WriteOptions = {}) {
  return apiFetch<{ success: boolean; data: BacklogItemRecord }>(
    '/api/v1/admin/backlog',
    { method: 'POST', body: JSON.stringify(payload) },
    write,
  );
}

export function updateBacklogItem(id: string, payload: Partial<BacklogItemRecord>) {
  return apiFetch<{ success: boolean; data: BacklogItemRecord }>(`/api/v1/admin/backlog/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteBacklogItem(id: string) {
  return apiFetch<{ success: boolean; data: { id: string } }>(`/api/v1/admin/backlog/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** Downloads the server's full export (audit-logged). Returns the file body as a Blob. */
export async function downloadBacklogExport(format: 'csv' | 'json'): Promise<Blob> {
  const headers: Record<string, string> = {};
  if (activeBearerToken) headers['Authorization'] = `Bearer ${activeBearerToken}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1/admin/backlog/export?format=${format}`, { headers });
  } catch (err) {
    throw new ApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  if (!res.ok) {
    let msg = `Export failed (HTTP ${res.status})`;
    try {
      msg = (await res.json())?.message || msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status);
  }
  return res.blob();
}

// ---------- Regulatory evidence pack (built and hashed on the server) ----------

export interface EvidencePackDownload {
  blob: Blob;
  filename: string;
  status: 'complete' | 'incomplete';
  sha256: string;
}

export async function downloadEvidencePack(format: 'csv' | 'json', framework?: 'DORA' | 'NIS2'): Promise<EvidencePackDownload> {
  const headers: Record<string, string> = {};
  if (activeBearerToken) headers['Authorization'] = `Bearer ${activeBearerToken}`;
  const q = new URLSearchParams({ format });
  if (framework) q.set('framework', framework);
  let res: Response;
  try {
    res = await fetch(`/api/v1/assurance/evidence-pack?${q}`, { headers });
  } catch (err) {
    throw new ApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  if (!res.ok) {
    let msg = `Export failed (HTTP ${res.status})`;
    try {
      msg = (await res.json())?.message || msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status);
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const filename = /filename="([^"]+)"/.exec(cd)?.[1] || `ci-compass-evidence.${format}`;
  return {
    blob: await res.blob(),
    filename,
    status: res.headers.get('X-Evidence-Status') === 'complete' ? 'complete' : 'incomplete',
    sha256: res.headers.get('X-Evidence-Sha256') || '',
  };
}

// ---------- Engagement portfolio (admin and project manager) ----------

export interface PortfolioQuery {
  status?: string;
  customerId?: string;
  rag?: string;
  includeDemo?: boolean;
}

function portfolioParams(q: PortfolioQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.status) p.set('status', q.status);
  if (q.customerId) p.set('customerId', q.customerId);
  if (q.rag) p.set('rag', q.rag);
  if (q.includeDemo === false) p.set('includeDemo', 'false');
  return p;
}

export function fetchPortfolio(q: PortfolioQuery) {
  return apiFetch<{
    success: boolean;
    data: import('./portfolioReport').PortfolioReport;
    meta: { generatedAt: string; demoLogin: boolean };
  }>(`/api/v1/portfolio?${portfolioParams(q).toString()}`);
}

/** Downloads the server-built PDF or Excel file for the same filters (audit-logged). */
export async function downloadPortfolioExport(format: 'pdf' | 'xlsx', q: PortfolioQuery): Promise<{ blob: Blob; fileName: string }> {
  const headers: Record<string, string> = {};
  if (activeBearerToken) headers['Authorization'] = `Bearer ${activeBearerToken}`;
  const params = portfolioParams(q);
  params.set('format', format);
  let res: Response;
  try {
    res = await fetch(`/api/v1/portfolio/export?${params.toString()}`, { headers });
  } catch (err) {
    throw new ApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  if (!res.ok) {
    let msg = `Export failed (HTTP ${res.status})`;
    try {
      msg = (await res.json())?.message || msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status);
  }
  const cd = res.headers.get('content-disposition') || '';
  const fileName = /filename="([^"]+)"/.exec(cd)?.[1] || `engagement-portfolio.${format}`;
  return { blob: await res.blob(), fileName };
}
