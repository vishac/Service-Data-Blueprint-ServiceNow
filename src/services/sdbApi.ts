import type { SdbAuditRun, SdbAuditTask, SdbDataBlueprint } from '../types/sdb';
import type { SdbAiBriefResponse } from '../server/sdbAiAdvisor';
import type { PluginManifestInfo } from '../server/servicenowXmlPackager';
import { ApiError, getAuthToken } from './enterpriseApi';

async function sdbFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new ApiError(json?.error || `Request failed (${res.status})`, res.status);
  }
  return json as T;
}

export async function fetchSdbBlueprints(params?: {
  customerId?: string;
  projectId?: string | null;
}): Promise<SdbDataBlueprint[]> {
  const qs = new URLSearchParams();
  if (params?.customerId) qs.set('customerId', params.customerId);
  if (params?.projectId) qs.set('projectId', params.projectId);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const res = await sdbFetch<{ data: SdbDataBlueprint[] }>(`/api/v1/sdb/blueprints${query}`);
  return res.data || [];
}

export async function createSdbBlueprint(
  payload: Partial<SdbDataBlueprint>,
): Promise<SdbDataBlueprint> {
  const res = await sdbFetch<{ data: SdbDataBlueprint }>('/api/v1/sdb/blueprints', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data;
}

export async function updateSdbBlueprint(
  id: string,
  payload: Partial<SdbDataBlueprint>,
): Promise<SdbDataBlueprint> {
  const res = await sdbFetch<{ data: SdbDataBlueprint }>(`/api/v1/sdb/blueprints/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return res.data;
}

export async function deleteSdbBlueprint(id: string): Promise<void> {
  await sdbFetch<{ deleted: boolean }>(`/api/v1/sdb/blueprints/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function runSdbBlueprintAudit(payload: {
  blueprintId: string;
  customerId?: string;
  projectId?: string | null;
}): Promise<{ auditRun: SdbAuditRun; tasksCreated: number }> {
  const res = await sdbFetch<{ data: SdbAuditRun; tasksCreated: number }>('/api/v1/sdb/audits/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return { auditRun: res.data, tasksCreated: res.tasksCreated || 0 };
}

export async function fetchSdbAuditRuns(projectId?: string | null): Promise<SdbAuditRun[]> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await sdbFetch<{ data: SdbAuditRun[] }>(`/api/v1/sdb/audits${query}`);
  return res.data || [];
}

export async function fetchSdbTasks(params?: {
  projectId?: string | null;
  owner?: string;
  status?: string;
}): Promise<SdbAuditTask[]> {
  const qs = new URLSearchParams();
  if (params?.projectId) qs.set('projectId', params.projectId);
  if (params?.owner) qs.set('owner', params.owner);
  if (params?.status) qs.set('status', params.status);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const res = await sdbFetch<{ data: SdbAuditTask[] }>(`/api/v1/sdb/tasks${query}`);
  return res.data || [];
}

export async function updateSdbTaskStatus(
  id: string,
  status: SdbAuditTask['status'],
): Promise<{ task: SdbAuditTask; assessmentModeLocked: boolean }> {
  const res = await sdbFetch<{ data: SdbAuditTask; assessmentModeLocked: boolean }>(
    `/api/v1/sdb/tasks/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
  return { task: res.data, assessmentModeLocked: Boolean(res.assessmentModeLocked) };
}

export async function fetchSdbAiBrief(auditRunId: string): Promise<SdbAiBriefResponse> {
  const res = await sdbFetch<{ data: SdbAiBriefResponse }>('/api/v1/sdb/ai-brief', {
    method: 'POST',
    body: JSON.stringify({ auditRunId }),
  });
  return res.data;
}

export async function fetchServiceNowPluginManifest(): Promise<PluginManifestInfo> {
  const res = await sdbFetch<{ data: PluginManifestInfo }>('/api/v1/servicenow-plugin/manifest');
  return res.data;
}

export async function downloadServiceNowUpdateSetXml(): Promise<string> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch('/api/v1/servicenow-plugin/update-set.xml', { headers });
  if (!res.ok) {
    throw new ApiError(`Failed to generate Update Set XML (${res.status})`, res.status);
  }
  const xmlText = await res.text();
  const blob = new Blob([xmlText], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'x_1900530_ci_compa_update_set.xml';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return xmlText;
}
