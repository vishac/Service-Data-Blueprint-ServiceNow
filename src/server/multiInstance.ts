/**
 * Independent Multi-Instance ServiceNow Registry, Joint Cross-Domain Miner,
 * GDPR PII-Minimized Snapshot Engine & Daily/Weekly/Monthly Trend Store.
 */
import crypto from 'node:crypto';
import type {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiModeBenchmarkMetrics,
  PdiOperationalData,
  PdiScanSummary,
  ZeroCopySnapshotResponse,
} from '../types/csdm.ts';
import type {
  GapFindingRecord,
  KpiSnapshotRecord,
  KpiTrendPoint,
  ProjectInstanceScopeRecord,
  ScanRunRecord,
  ServiceNowInstanceRecord,
} from '../types/platform.ts';
import { detectBrazilReleaseProfile } from '../services/brazilCapabilities.ts';
import { computeCsdmKpis } from '../services/csdmKpis.ts';
import { computeUnifiedKpiDashboard, type UnifiedKpiDashboardResult } from '../services/kpiCatalog.ts';
import {
  deriveHealthIssuesFromAllSources,
  mapServiceNowAsset,
  mapServiceNowChange,
  mapServiceNowCiRecord,
  mapServiceNowIncident,
  mapServiceNowProblem,
  snDisplay,
  snValue,
} from '../services/pdiMapper.ts';
import { enterpriseDb, newUuid } from './database.ts';
import {
  fetchExtendedInstanceSnapshotData,
  propagateInstanceSnapshotToBoundProjects,
  upsertScopedTopologyCache,
  type MinedInstanceSnapshot,
} from './instanceMinerHelper.ts';
import { fetchAllPages, scanFullReadEnabled, scanMaxRows } from './scanCoverage.ts';
import { tokenizeUserCorrelationId } from './piiGuard.ts';
import { enforceRecommendedPolicies } from './policyEnforcer.ts';
import { discoverAndPersistSchemaRegistry } from './schemaDiscovery.ts';
import { combineSnQueries, compileProjectScopeFilter, normalizeProjectScopeFilter, type CompiledScopeFilter } from './scopeFilter.ts';
import { assessmentModeForcedByEnv } from './serviceNowWriteSettings.ts';
import { validateServiceNowUrl } from './snUrlGuard.ts';
import { deriveTenantVaultKey } from './vaultKey.ts';
import { buildCachedScanBenchmark } from './zeroCopyEngine.ts';

export type { MinedInstanceSnapshot };

export function sealInstanceCredentials(
  creds: Record<string, string>,
  customerId = 'global-default',
): string {
  const key = deriveTenantVaultKey(customerId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const pt = Buffer.from(JSON.stringify(creds), 'utf8');
  const ct = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2.${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
}

export function unsealInstanceCredentials(
  blob?: string,
  customerId = 'global-default',
): Record<string, string> | null {
  if (!blob) return null;
  try {
    const parts = blob.split('.');
    let ivB = '';
    let tagB = '';
    let ctB = '';
    if (parts.length === 4 && parts[0] === 'v2') {
      [, ivB, tagB, ctB] = parts;
    } else if (parts.length === 3 && customerId === 'global-default') {
      [ivB, tagB, ctB] = parts;
    } else {
      return null;
    }
    if (!ivB || !tagB || !ctB) return null;
    const key = deriveTenantVaultKey(customerId);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
    const pt = Buffer.concat([decipher.update(Buffer.from(ctB, 'base64url')), decipher.final()]);
    return JSON.parse(pt.toString('utf8')) as Record<string, string>;
  } catch {
    return null;
  }
}

export function sanitizeInstanceForClient(inst: ServiceNowInstanceRecord): Omit<ServiceNowInstanceRecord, 'sealedCredentials'> & { hasStoredCredentials: boolean } {
  const { sealedCredentials, ...rest } = inst;
  return {
    ...rest,
    hasStoredCredentials: Boolean(sealedCredentials || inst.secretEnvPrefix),
  };
}

export function isValidServiceNowInstanceUrl(rawUrl: string): { ok: boolean; host: string; baseUrl: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  const normalized = trimmed && !trimmed.includes('://') ? `https://${trimmed}` : trimmed;
  const check = validateServiceNowUrl(normalized);
  if (check.valid === false) {
    return { ok: false, host: '', baseUrl: '', error: check.error };
  }
  return { ok: true, host: check.host, baseUrl: check.origin };
}

/** ISO Monday YYYY-MM-DD for UTC date string (used by PostgreSQL weekly trend rollup). */
export function isoWeekStartUtc(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp.slice(0, 10);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = (day + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon));
  return monday.toISOString().slice(0, 10);
}

/** Tenant-salted deterministic SHA-256 user correlation token (usr_<16hex>). */
export function pseudonymizeId(rawId: string, tenantSalt: string): string {
  return tokenizeUserCorrelationId(rawId, tenantSalt);
}

async function snGetWithRetry(url: string, authHeader: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; status: number; data: any }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 429 && attempt < 2) {
      const retryAfter = Math.min(10, Math.max(1, Number(res.headers.get('retry-after') || '2')));
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 429, data: null };
}

export async function resolveInstanceAuthHeader(
  inst: ServiceNowInstanceRecord,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  authHeader?: string;
  resolvedAuthMethod?: ServiceNowInstanceRecord['authMethod'];
  rotatedRefreshToken?: string;
  error?: string;
}> {
  let creds = unsealInstanceCredentials(inst.sealedCredentials, inst.customerId);
  if (!creds && inst.secretEnvPrefix) {
    const p = inst.secretEnvPrefix.trim().toUpperCase();
    creds = {
      username: process.env[`${p}_USERNAME`] || '',
      password: process.env[`${p}_PASSWORD`] || '',
      clientId: process.env[`${p}_CLIENT_ID`] || '',
      clientSecret: process.env[`${p}_CLIENT_SECRET`] || '',
    };
  }
  if (!creds) return { ok: false, error: 'No credentials configured for this instance.' };

  if (inst.authMethod === 'basic') {
    if (!creds.username || !creds.password) return { ok: false, error: 'Basic auth requires username and password.' };
    return {
      ok: true,
      authHeader: `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}`,
      resolvedAuthMethod: 'basic',
    };
  }

  if (!creds.clientId || !creds.clientSecret) {
    return { ok: false, error: 'OAuth requires clientId and clientSecret.' };
  }

  const requestOAuthToken = async (form: URLSearchParams) => {
    const res = await fetchImpl(`${inst.instanceUrl}/oauth_token.do`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    return { res, data };
  };

  if (creds.refreshToken) {
    const refreshForm = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: creds.refreshToken,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    });
    const { res, data } = await requestOAuthToken(refreshForm);
    if (res.ok && data?.access_token) {
      return {
        ok: true,
        authHeader: `Bearer ${data.access_token}`,
        resolvedAuthMethod: inst.authMethod,
        rotatedRefreshToken: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : undefined,
      };
    }
  }

  const form = new URLSearchParams({
    grant_type: inst.authMethod === 'oauth_client_credentials' ? 'client_credentials' : 'password',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    ...(inst.authMethod === 'oauth_password' ? { username: creds.username || '', password: creds.password || '' } : {}),
  });

  const { res, data } = await requestOAuthToken(form);
  if (res.ok && data?.access_token) {
    return {
      ok: true,
      authHeader: `Bearer ${data.access_token}`,
      resolvedAuthMethod: inst.authMethod,
      rotatedRefreshToken: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : undefined,
    };
  }

  const errCode = String(data?.error || '').toLowerCase();
  const detail = data?.error_description || data?.error || `OAuth failed with HTTP ${res.status}`;
  const isAccessDenied =
    errCode === 'access_denied' ||
    errCode === 'unauthorized_client' ||
    errCode === 'unsupported_grant_type' ||
    String(detail).toLowerCase().includes('access_denied');
  if (inst.authMethod === 'oauth_client_credentials' && creds.username && creds.password && isAccessDenied) {
    const pwForm = new URLSearchParams({
      grant_type: 'password',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      username: creds.username,
      password: creds.password,
    });
    const pwRes = await requestOAuthToken(pwForm);
    if (pwRes.res.ok && pwRes.data?.access_token) {
      return {
        ok: true,
        authHeader: `Bearer ${pwRes.data.access_token}`,
        resolvedAuthMethod: 'oauth_password',
        rotatedRefreshToken:
          typeof pwRes.data.refresh_token === 'string' && pwRes.data.refresh_token ? pwRes.data.refresh_token : undefined,
      };
    }
  }

  if (errCode === 'access_denied' || String(detail).toLowerCase().includes('access_denied')) {
    const hint =
      inst.authMethod === 'oauth_client_credentials'
        ? 'ServiceNow rejected OAuth Client Credentials (access_denied). Edit the instance to use Basic Auth (HTTPS) or OAuth 2.0 Password, or enable client_credentials in ServiceNow System OAuth.'
        : 'ServiceNow rejected OAuth authorization (access_denied). Verify your Application Registry credentials or edit the instance to use Basic Auth (HTTPS).';
    return { ok: false, error: hint };
  }
  return { ok: false, error: detail };
}

export async function testInstanceConnection(params: {
  instance: ServiceNowInstanceRecord;
  actorId?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  success: boolean;
  latencyMs: number;
  buildName?: string;
  releaseFamily?: string;
  totalCis?: number;
  policyActionsCount?: number;
  error?: string;
}> {
  const { instance, actorId = 'system-connect', fetchImpl = fetch } = params;
  const startedAt = Date.now();

  const recordFailure = (msg: string) => {
    const state = enterpriseDb.getState();
    const idx = (state.servicenow_instances || []).findIndex((x) => x.id === instance.id);
    if (idx >= 0) {
      state.servicenow_instances![idx] = {
        ...state.servicenow_instances![idx],
        status: 'error',
        lastError: msg,
        updatedAt: new Date().toISOString(),
      };
      enterpriseDb.save();
    }
    return { success: false, latencyMs: Date.now() - startedAt, error: msg };
  };

  let auth: Awaited<ReturnType<typeof resolveInstanceAuthHeader>>;
  try {
    auth = await resolveInstanceAuthHeader(instance, fetchImpl);
  } catch (err: any) {
    return recordFailure(err?.message || 'Authentication request failed.');
  }
  if (!auth.ok || !auth.authHeader) {
    return recordFailure(auth.error || 'Authentication failed.');
  }

  const baseUrl = instance.instanceUrl;
  let propRes: { ok: boolean; status: number; data: any };
  let countRes: { ok: boolean; status: number; data: any };
  try {
    [propRes, countRes] = await Promise.all([
      snGetWithRetry(
        `${baseUrl}/api/now/table/sys_properties?sysparm_query=name=glide.buildname&sysparm_fields=value&sysparm_limit=1`,
        auth.authHeader,
        fetchImpl,
      ),
      snGetWithRetry(
        `${baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true`,
        auth.authHeader,
        fetchImpl,
      ),
    ]);
  } catch (err: any) {
    return recordFailure(err?.message || 'ServiceNow instance unreachable.');
  }

  const latencyMs = Date.now() - startedAt;
  if (!propRes.ok && !countRes.ok) {
    return recordFailure(`ServiceNow returned HTTP ${countRes.status || propRes.status}`);
  }

  const buildName = String(propRes.data?.result?.[0]?.value || instance.releaseFamily || 'Unknown');
  const releaseProfile = detectBrazilReleaseProfile(buildName);
  const releaseFamily = releaseProfile.family === 'Unknown' ? buildName : releaseProfile.family;
  const totalCis = Number(countRes.data?.result?.stats?.count ?? 0);
  const nowIso = new Date().toISOString();

  const state = enterpriseDb.getState();
  const idx = (state.servicenow_instances || []).findIndex((x) => x.id === instance.id);
  if (idx >= 0) {
    const existing = state.servicenow_instances![idx];
    let updatedSealed = existing.sealedCredentials;
    if (auth.rotatedRefreshToken && existing.sealedCredentials) {
      const existingCreds = unsealInstanceCredentials(existing.sealedCredentials, existing.customerId);
      if (existingCreds) {
        updatedSealed = sealInstanceCredentials(
          { ...existingCreds, refreshToken: auth.rotatedRefreshToken },
          existing.customerId,
        );
      }
    }
    state.servicenow_instances![idx] = {
      ...existing,
      authMethod: auth.resolvedAuthMethod || existing.authMethod,
      sealedCredentials: updatedSealed,
      status: 'connected',
      releaseFamily,
      lastError: null,
      updatedAt: nowIso,
    };
    enterpriseDb.save();
  }

  let policyActionsCount = 0;
  try {
    const policyLogs = await enforceRecommendedPolicies({
      customerId: instance.customerId,
      projectId: instance.projectId ?? null,
      instanceId: instance.id,
      baseUrl,
      authHeader: auth.authHeader,
      triggeredBy: actorId,
      fetchImpl,
    });
    policyActionsCount = policyLogs.filter((l) => l.action === 'enabled_on_connect').length;
  } catch {
    // Non-fatal: connection test succeeds even if policy tables are unavailable
  }

  return {
    success: true,
    latencyMs,
    buildName,
    releaseFamily,
    totalCis: Number.isFinite(totalCis) ? totalCis : 0,
    policyActionsCount,
  };
}

export function resolveProjectInstanceBinding(
  projectId: string,
  requestedInstanceId?: string | null,
): {
  ok: boolean;
  error?: string;
  statusCode?: number;
  project?: import('../types/enterprise.ts').ProjectRecord;
  instance?: ServiceNowInstanceRecord;
  scopeRecord?: ProjectInstanceScopeRecord;
  scopeFilter?: CompiledScopeFilter;
} {
  const state = enterpriseDb.getState();
  const project = (state.projects || []).find((p) => p.id === projectId);
  if (!project) {
    return { ok: false, statusCode: 404, error: 'Project not found.' };
  }

  const scopeRecord = (state.project_instance_scopes || []).find((s) => s.projectId === projectId);
  const targetInstanceId = (requestedInstanceId || scopeRecord?.instanceId || '').trim();
  const customerInstances = (state.servicenow_instances || []).filter((i) => i.customerId === project.customerId);

  let instance: ServiceNowInstanceRecord | undefined;
  if (targetInstanceId) {
    instance = customerInstances.find((i) => i.id === targetInstanceId);
    if (!instance) {
      const existsElsewhere = (state.servicenow_instances || []).some((i) => i.id === targetInstanceId);
      return {
        ok: false,
        statusCode: existsElsewhere ? 403 : 400,
        error: existsElsewhere
          ? 'Cross-customer ServiceNow instance binding is forbidden.'
          : 'Selected ServiceNow instance does not belong to this project customer.',
      };
    }
  } else {
    instance = customerInstances.find((i) => i.projectId === projectId) || customerInstances[0];
  }

  if (!instance) {
    return {
      ok: false,
      statusCode: 400,
      error: 'No ServiceNow instance is bound to this project. Register or bind a customer instance first.',
    };
  }

  const normalizedFilter = normalizeProjectScopeFilter(scopeRecord?.scopeFilter);
  const scopeFilter = compileProjectScopeFilter(normalizedFilter);

  return {
    ok: true,
    project,
    instance,
    scopeRecord,
    scopeFilter,
  };
}

/**
 * Independent Joint Mining across CMDB, CSDM, Service Mapping (svc_ci_assoc),
 * SGC/Discovery (sys_object_source), Users/Groups (sys_user active check, pseudonymized)
 * and ITSM (incident, change_request, problem) for a single registered instance.
 */
export async function mineInstanceLive(params: {
  instance: ServiceNowInstanceRecord;
  actorId: string;
  projectId?: string | null;
  scopeFilter?: CompiledScopeFilter;
  fetchImpl?: typeof fetch;
  onProgress?: (progressPercent: number, stageLabel: string) => void;
}): Promise<{
  success: boolean;
  scanRun?: ScanRunRecord;
  dashboard?: UnifiedKpiDashboardResult;
  gapsCreated?: number;
  benchmark?: PdiModeBenchmarkMetrics;
  scanSummary?: PdiScanSummary;
  snapshot?: MinedInstanceSnapshot;
  error?: string;
}> {
  const { instance, actorId, projectId = null, scopeFilter, fetchImpl = fetch, onProgress } = params;
  const startedMs = Date.now();
  const auth = await resolveInstanceAuthHeader(instance, fetchImpl);
  if (!auth.ok || !auth.authHeader) {
    return { success: false, error: auth.error || 'Authentication failed.' };
  }
  const baseUrl = instance.instanceUrl;
  const startedAt = new Date().toISOString();
  const scannedAtShort = startedAt.replace('T', ' ').slice(0, 19);
  onProgress?.(15, 'Detecting ServiceNow release profile');

  let apiCallsCount = 0;
  let bytesTransferred = 0;
  const meteredGet = async (url: string) => {
    apiCallsCount += 1;
    const r = await snGetWithRetry(url, auth.authHeader!, fetchImpl);
    if (r.data) {
      bytesTransferred += Buffer.byteLength(JSON.stringify(r.data), 'utf8');
    }
    return r;
  };

  // 1. Release detection
  const propRes = await meteredGet(
    `${baseUrl}/api/now/table/sys_properties?sysparm_query=name=glide.buildname&sysparm_fields=value&sysparm_limit=1`,
  );
  const buildName = String(propRes.data?.result?.[0]?.value || instance.releaseFamily || 'Unknown');
  const releaseProfile = detectBrazilReleaseProfile(buildName);

  onProgress?.(35, 'Querying scoped CMDB, CSDM, Service Mapping & ITSM tables');
  const ciQ = scopeFilter?.ciEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.ciEncodedQuery)}` : '';
  const relQ = scopeFilter?.relEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.relEncodedQuery)}` : '';
  const incQ = scopeFilter?.incidentEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.incidentEncodedQuery)}` : '';
  const taskQ = scopeFilter?.taskEncodedQuery ? `&sysparm_query=${encodeURIComponent(scopeFilter.taskEncodedQuery)}` : '';
  const dedupQ = combineSnQueries('state!=3', scopeFilter?.taskEncodedQuery);

  const fullRead = await scanFullReadEnabled();
  const maxCiRows = fullRead ? scanMaxRows() : 5000;
  const maxRelRows = fullRead ? scanMaxRows() : 15000;
  const maxTaskRows = fullRead ? scanMaxRows() : 3000;

  const fetchPagedTable = async (
    table: string,
    fields: string,
    encodedQuery: string,
    pageSize: number,
    maxRows: number,
  ): Promise<{ ok: boolean; status: number; rows: any[] }> => {
    let firstOk = true;
    let firstStatus = 200;
    let isFirst = true;
    const { rows } = await fetchAllPages<any>(
      (limit, offset) =>
        `${baseUrl}/api/now/table/${table}?sysparm_fields=${fields}${encodedQuery}&sysparm_limit=${limit}&sysparm_offset=${offset}&sysparm_display_value=all`,
      async (url) => {
        const res = await meteredGet(url);
        if (isFirst) {
          isFirst = false;
          firstOk = res.ok;
          firstStatus = res.status;
        }
        return res.ok ? res.data : { result: [] };
      },
      { pageSize, maxRows },
    );
    return { ok: firstOk, status: firstStatus, rows };
  };

  // 2. Parallel GDPR-minimized paginated core table queries
  const queries = await Promise.all([
    fetchPagedTable(
      'cmdb_ci',
      'sys_id,name,sys_class_name,owned_by,support_group,managed_by_group,cost_center,environment,busines_criticality,discovery_source,life_cycle_stage,life_cycle_stage_status,operational_status,install_status,sys_updated_on,ip_address,serial_number,mac_address,location,vendor,manufacturer',
      ciQ,
      500,
      maxCiRows,
    ),
    fetchPagedTable('cmdb_rel_ci', 'sys_id,parent,child,type', relQ, 1000, maxRelRows),
    fetchPagedTable(
      'incident',
      'sys_id,number,short_description,priority,severity,state,cmdb_ci,business_service,assignment_group,opened_at,resolved_at,reassignment_count,major_incident_state',
      incQ,
      500,
      maxTaskRows,
    ),
    fetchPagedTable(
      'change_request',
      'sys_id,number,short_description,type,risk,state,cmdb_ci,assignment_group,start_date,end_date',
      taskQ,
      500,
      maxTaskRows,
    ),
    fetchPagedTable('problem', 'sys_id,number,short_description,priority,state,cmdb_ci,known_error', taskQ, 500, maxTaskRows),
    meteredGet(`${baseUrl}/api/now/stats/sys_user?sysparm_count=true&sysparm_query=active=false`),
    meteredGet(
      `${baseUrl}/api/now/stats/reconcile_duplicate_task?sysparm_count=true&sysparm_query=${encodeURIComponent(dedupQ)}`,
    ),
    fetchPagedTable('svc_ci_assoc', 'sys_id,service_id,ci_id', '', 500, maxRelRows),
    fetchPagedTable(
      'alm_hardware',
      'sys_id,asset_tag,display_name,model,model_category,install_status,substatus,ci,assigned_to,serial_number',
      '',
      500,
      maxTaskRows,
    ),
  ]);

  const [ciPage, relPage, incPage, chgPage, probPage, inactiveUserStats, dedupStats, svcAssocPage, assetPage] = queries;
  if (!ciPage.ok) {
    return { success: false, error: `Failed to read cmdb_ci from ${instance.instanceHost} (HTTP ${ciPage.status}).` };
  }

  const pseudonymizeUser = (rawId: string) => tokenizeUserCorrelationId(rawId, instance.customerId);
  const primaryCis: ConfigurationItem[] = ciPage.rows
    .map((row: any) => mapServiceNowCiRecord(row, 'cmdb_ci', instance.instanceHost, { pseudonymizeUser }))
    .filter((x: ConfigurationItem | null): x is ConfigurationItem => Boolean(x));

  const relRows = [...relPage.rows, ...svcAssocPage.rows];
  const relSeen = new Set<string>();
  const relationships: CiRelationship[] = [];
  for (const r of relRows) {
    const s = snValue(r, 'parent') || snValue(r, 'service_id');
    const t = snValue(r, 'child') || snValue(r, 'ci_id');
    if (!s || !t) continue;
    const typeLabel = snDisplay(r, 'type') || 'Depends on';
    const relKey = `${s}:${t}:${typeLabel}`;
    if (relSeen.has(relKey)) continue;
    relSeen.add(relKey);
    const tl = typeLabel.toLowerCase();
    const relType: CiRelationship['type'] = tl.includes('runs')
      ? 'runs_on'
      : tl.includes('contains')
        ? 'contains'
        : tl.includes('consumes')
          ? 'consumes'
          : tl.includes('hosted')
            ? 'hosted_in'
            : tl.includes('managed')
              ? 'managed_by'
              : tl.includes('connects')
                ? 'connects_to'
                : 'depends_on';
    const rSysId = snValue(r, 'sys_id');
    relationships.push({
      id: rSysId ? `rel-${rSysId}` : `rel-${newUuid()}`,
      sourceId: `sn-${s}`,
      targetId: `sn-${t}`,
      type: relType,
      label: typeLabel,
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 0,
      bandwidthMbps: 0,
    });
  }

  const incidents = incPage.rows
    .map((row: any) => {
      const mapped = mapServiceNowIncident(row);
      if (!mapped) return null;
      return {
        ...mapped,
        shortDescription: instance.gdprPiiMinimization ? '[GDPR minimized]' : mapped.shortDescription,
        resolvedAt: snDisplay(row, 'resolved_at') || '',
        reassignmentCount: Number(snValue(row, 'reassignment_count') || 0),
      };
    })
    .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

  const changes = chgPage.rows
    .map((row: any) => mapServiceNowChange(row))
    .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

  const problems = probPage.rows
    .map((row: any) => mapServiceNowProblem(row))
    .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

  const assets = assetPage.rows
    .map((row: any) => mapServiceNowAsset(row, { pseudonymizeUser }))
    .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

  const openDedupCount = Number(dedupStats.data?.result?.stats?.count || 0);
  const inactiveUserCount = Number(inactiveUserStats.data?.result?.stats?.count || 0);

  onProgress?.(55, 'Mining CSDM domain layers, IRE rules, ITOM, SAM & catalog reachability');
  const extended = await fetchExtendedInstanceSnapshotData({
    instance,
    baseUrl,
    meteredGet,
    scopeFilter,
    fullRead,
    scannedAt: scannedAtShort,
    primaryCis,
    relationships,
    primaryStats: {
      ciResOk: ciPage.ok,
      ciStatus: ciPage.status,
      relCount: relPage.rows.length,
      incCount: incidents.length,
      chgCount: changes.length,
      probCount: problems.length,
      assetCount: assets.length,
      svcAssocCount: svcAssocPage.rows.length,
      openDedupCount,
      inactiveUserCount,
      incidents,
      changes,
      problems,
      assets,
    },
  });

  const cis = extended.cis;
  const dedupTasks = extended.dedupTasks;
  const dataPolicies = extended.dataPolicies;
  const operationalData = extended.operationalData;
  const events = extended.events;

  const pdiConfig: PdiConfig = {
    instanceUrl: instance.instanceUrl,
    username: instance.usernameHint || 'multi-instance',
    apiToken: '',
    mode: 'live_pdi',
    authMethod: instance.authMethod === 'basic' ? 'basic' : 'oauth',
    connected: true,
    syncMode: 'replace',
    version: buildName,
    lastSyncTimestamp: scannedAtShort,
    ingestedTables: extended.ingestedTables,
    frameworkDetection: {
      ...extended.frameworkDetection,
      csdm5IndicatorsFound:
        extended.frameworkDetection.csdm5IndicatorsFound.length > 0
          ? extended.frameworkDetection.csdm5IndicatorsFound
          : releaseProfile.isBrazilOrLater
            ? ['Brazil Release CMDB Workspace']
            : [],
      needsUserConfirmation: false,
    },
  };

  onProgress?.(70, 'Deriving health actionables & CSDM KPI benchmarks');
  const healthIssues: HealthIssueItem[] = deriveHealthIssuesFromAllSources(cis, relationships, operationalData);

  const durationMs = Math.max(1, Date.now() - startedMs);
  const rowsTransferred =
    cis.length +
    relationships.length +
    incidents.length +
    changes.length +
    problems.length +
    assets.length +
    extended.extraRowsTransferred;

  const state = enterpriseDb.getState();
  const effectiveProjectId = projectId ?? instance.projectId ?? null;
  const scopedExceptions = (state.customer_table_exceptions || []).filter(
    (e) => e.customerId === instance.customerId && (!effectiveProjectId || !e.projectId || e.projectId === effectiveProjectId),
  );

  const kpiSnap = computeCsdmKpis({
    cis,
    relationships,
    healthIssues,
    dedupTasks,
    pdiConfig,
    operationalData,
    tableExceptions: scopedExceptions,
  });

  const scanSummary: PdiScanSummary = {
    scannedAt: scannedAtShort,
    totalTablesChecked: pdiConfig.ingestedTables.length,
    populatedTablesCount: pdiConfig.ingestedTables.filter((t) => t.reachability === 'reachable_populated' || t.recordCount > 0).length,
    emptyReachableTablesCount: pdiConfig.ingestedTables.filter((t) => t.reachability === 'reachable_empty').length,
    aclRestrictedTablesCount: pdiConfig.ingestedTables.filter((t) => t.reachability === 'acl_restricted').length,
    unavailableTablesCount: pdiConfig.ingestedTables.filter((t) => t.reachability === 'table_unavailable' || t.reachability === 'error').length,
    newlyDiscoveredTables: [],
    discoveredRelTypesCount: operationalData.relTypes?.length || 0,
    newIssuesCount: healthIssues.length,
    notes: [
      scopeFilter?.isFiltered
        ? `Scoped Cached Scan (${scopeFilter.summaryLabel}): synced ${cis.length} CIs and ${relationships.length} relationships from ${instance.instanceHost}.`
        : `Instance Cached Scan: synced ${cis.length} CIs and ${relationships.length} relationships from ${instance.instanceHost}.`,
    ],
  };

  const benchmark = buildCachedScanBenchmark({
    durationMs,
    apiCallsCount,
    rowsTransferred,
    approxPayloadKb: Math.round((bytesTransferred / 1024) * 10) / 10,
    cachedInMemoryRows: rowsTransferred,
    cisCount: kpiSnap.totalCis,
    relationshipsCount: kpiSnap.totalRelationships,
    completenessPercent: kpiSnap.completenessPercent,
    missingOwnerCount: operationalData.liveAggregates?.missingOwnerCount ?? cis.filter((c) => !c.owner).length,
    staleOver90dCount: kpiSnap.staleCount,
    openDedupTasksCount: openDedupCount || dedupTasks.filter((t) => t.state === 'open').length,
    openIncidentsCount: kpiSnap.openIncidentsCount,
    openProblemsCount: kpiSnap.openProblemsCount,
    openChangesCount: kpiSnap.openChangesCount,
    openAlertsCount: kpiSnap.openAlertsCount,
    tableReachabilityRawPercent: kpiSnap.tableReachabilityRawPercent,
    tableReachabilityAdjustedPercent: kpiSnap.tableReachabilityAdjustedPercent,
    reachableTablesCount: kpiSnap.catalogReachableCount,
    catalogTablesCount: kpiSnap.catalogTotalCount,
    scanSummary,
  });

  scanSummary.benchmark = benchmark;
  pdiConfig.lastSyncTimestamp = scanSummary.scannedAt;
  pdiConfig.lastScanSummary = scanSummary;

  const snapshot: MinedInstanceSnapshot = {
    cis,
    relationships,
    healthIssues,
    dedupTasks,
    dataPolicies,
    operationalData,
    events,
    pdiConfig,
    scanSummary,
  };

  const { scanRun, dashboard, gapsCreated } = persistUnifiedScanAndKpiSnapshots({
    customerId: instance.customerId,
    projectId: effectiveProjectId,
    instanceId: instance.id,
    scanMode: 'cached_scan',
    cis,
    relationships,
    healthIssues,
    dedupTasks,
    dataPolicies,
    pdiConfig,
    operationalData,
    actorId,
    startedAt,
  });

  if (effectiveProjectId) {
    upsertScopedTopologyCache({
      customerId: instance.customerId,
      projectId: effectiveProjectId,
      instanceId: instance.id,
      scopeSummaryLabel: scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
      snapshot,
      updatedAt: scanRun.completedAt,
    });

    const scopes = (state.project_instance_scopes ||= []);
    const scopeIdx = scopes.findIndex((s) => s.projectId === effectiveProjectId);
    if (scopeIdx >= 0) {
      scopes[scopeIdx] = {
        ...scopes[scopeIdx],
        instanceId: instance.id,
        lastCachedBenchmark: benchmark,
        updatedBy: actorId,
        updatedAt: scanRun.completedAt,
      };
    } else {
      scopes.unshift({
        id: newUuid(),
        customerId: instance.customerId,
        projectId: effectiveProjectId,
        instanceId: instance.id,
        preferredMode: 'stateless_zero_copy',
        scopeFilter: { mode: 'all' },
        scopeSummaryLabel: scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
        lastCachedBenchmark: benchmark,
        updatedBy: actorId,
        createdAt: scanRun.completedAt,
        updatedAt: scanRun.completedAt,
      });
    }
  } else {
    // Store instance-level snapshot for Workspace dashboards and propagate to unscoped/sole bound projects
    upsertScopedTopologyCache({
      customerId: instance.customerId,
      projectId: null,
      instanceId: instance.id,
      scopeSummaryLabel: 'Whole ServiceNow Instance',
      snapshot,
      updatedAt: scanRun.completedAt,
    });
    propagateInstanceSnapshotToBoundProjects({
      instance,
      snapshot,
      actorId,
      completedAt: scanRun.completedAt,
    });
  }

  // Update instance status
  const idx = (state.servicenow_instances || []).findIndex((x) => x.id === instance.id);
  if (idx >= 0) {
    state.servicenow_instances![idx] = {
      ...state.servicenow_instances![idx],
      releaseFamily: releaseProfile.family === 'Unknown' ? buildName : releaseProfile.family,
      status: 'connected',
      lastScannedAt: scanRun.completedAt,
      lastError: null,
      updatedAt: scanRun.completedAt,
    };
  }
  enterpriseDb.save();

  try {
    await enforceRecommendedPolicies({
      customerId: instance.customerId,
      projectId: effectiveProjectId,
      instanceId: instance.id,
      baseUrl,
      authHeader: auth.authHeader,
      triggeredBy: actorId,
      fetchImpl,
    });
  } catch {
    // Non-fatal policy verification
  }

  try {
    await discoverAndPersistSchemaRegistry({
      customerId: instance.customerId,
      projectId: effectiveProjectId,
      instanceId: instance.id,
      scanRunId: scanRun.id,
      baseUrl,
      authHeader: auth.authHeader,
      fetchImpl,
    });
  } catch {
    // Non-fatal schema registry update
  }

  onProgress?.(100, 'Cached topology scan complete');

  return { success: true, scanRun, dashboard, gapsCreated, benchmark, scanSummary, snapshot };
}

export function recordZeroCopyProjectRun(params: {
  customerId: string;
  projectId: string;
  instanceId: string;
  snapshot: ZeroCopySnapshotResponse;
  scopeSummaryLabel: string;
  actorId: string;
}): ScanRunRecord {
  const state = enterpriseDb.getState();
  const completedAt = new Date().toISOString();
  const k = params.snapshot.kpis;
  const scanRunId = newUuid();

  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      instanceId: params.instanceId,
      projectId: params.projectId,
      mode: 'stateless_zero_copy',
      totalCis: k.totalCis,
      completeness: k.completenessPercent,
    }))
    .digest('hex');

  const scanRun: ScanRunRecord = {
    id: scanRunId,
    customerId: params.customerId,
    projectId: params.projectId,
    instanceId: params.instanceId,
    scanMode: 'stateless_zero_copy',
    assessmentMode:
      assessmentModeForcedByEnv() ||
      Boolean((state.servicenow_write_settings || [])[0]?.assessmentMode),
    releaseFamily: params.snapshot.version || 'ServiceNow',
    tablesChecked: params.snapshot.ingestedTables.length,
    populatedTables: params.snapshot.ingestedTables.filter((t) => t.recordCount > 0).length,
    cappedTables: [],
    evidenceDigestSha256: digest,
    startedAt: completedAt,
    completedAt,
    triggeredBy: params.actorId,
    miningSummary: {
      totalCis: k.totalCis,
      totalRelationships: k.totalRelationships,
      incidentsMined: k.openIncidentsCount,
      changesMined: k.openChangesCount,
      problemsMined: k.openProblemsCount,
      serviceMappedServices: 0,
      inactiveOwnersDetected: k.inactiveOwnerCount,
      emptyGroupsDetected: k.missingSupportGroupCount,
      sgcFlipFlopClasses: 0,
    },
  };

  (state.scan_runs ||= []).unshift(scanRun);

  // Persist anonymized aggregate KPI snapshots for daily/weekly/monthly trend charts
  const weekStart = isoWeekStartUtc(completedAt);
  const snapshots = (state.kpi_snapshots ||= []);
  const freshNumerator = k.totalCis > 0 ? Math.max(0, k.totalCis - k.staleOver90dCount) : null;
  const freshPct = k.totalCis > 0 && freshNumerator !== null ? Math.round((freshNumerator / k.totalCis) * 1000) / 10 : null;
  const zcKpis: Array<{
    kpiId: string;
    name: string;
    tier: KpiSnapshotRecord['tier'];
    formula: string;
    numerator: number | null;
    denominator: number | null;
    value: number | null;
    unit: KpiSnapshotRecord['unit'];
    regulatoryTags: KpiSnapshotRecord['regulatoryTags'];
  }> = [
    {
      kpiId: 'KPI-CMDB-01',
      name: 'CMDB 3Cs Attribute Completeness',
      tier: 'Operational',
      formula: '(CIs with owner + support_group/cost_center + environment + business_criticality) / Total Evaluated CIs x 100',
      numerator: k.totalCis > 0 ? k.completeCisCount : null,
      denominator: k.totalCis || null,
      value: k.totalCis > 0 ? k.completenessPercent : null,
      unit: '%',
      regulatoryTags: ['DORA', 'NIS2', 'GDPR'],
    },
    {
      kpiId: 'KPI-CMDB-03',
      name: 'CMDB Operational Freshness (<= 90 Days)',
      tier: 'Operational',
      formula: '(CIs updated/discovered within <= 90 days) / Total Evaluated CIs x 100',
      numerator: freshNumerator,
      denominator: k.totalCis || null,
      value: freshPct,
      unit: '%',
      regulatoryTags: ['DORA', 'NIS2', 'GDPR'],
    },
    {
      kpiId: 'KPI-CMDB-04',
      name: 'Open IRE De-duplication Task Backlog',
      tier: 'Operational',
      formula: 'COUNT(reconcile_duplicate_task WHERE state = open)',
      numerator: k.openDedupTasksCount,
      denominator: k.totalCis || null,
      value: k.openDedupTasksCount,
      unit: 'count',
      regulatoryTags: ['NIS2'],
    },
    {
      kpiId: 'KPI-CMDB-05',
      name: 'Automated Discovery & SGC Ingestion Ratio',
      tier: 'Operational',
      formula: "(CIs with non-empty discovery_source AND discovery_source != 'Manual') / Total Evaluated CIs x 100",
      numerator: k.totalCis > 0 ? k.discoveryPopulatedCount : null,
      denominator: k.totalCis || null,
      value: k.totalCis > 0 ? k.discoveryCoveragePercent : null,
      unit: '%',
      regulatoryTags: ['NIS2', 'DORA'],
    },
    {
      kpiId: 'KPI-CSDM-03',
      name: 'CSDM 5 Unified Life Cycle Adoption (PI 2.0)',
      tier: 'Tactical',
      formula: '(CIs with life_cycle_stage AND life_cycle_stage_status populated) / Total Evaluated CIs x 100',
      numerator: k.totalCis > 0 ? k.lifeCyclePopulatedCount : null,
      denominator: k.totalCis || null,
      value: k.totalCis > 0 ? k.lifeCycleCoveragePercent : null,
      unit: '%',
      regulatoryTags: ['DORA', 'GDPR'],
    },
  ];
  for (const zk of zcKpis) {
    snapshots.unshift({
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId,
      instanceId: params.instanceId,
      scanRunId,
      kpiId: zk.kpiId,
      name: zk.name,
      tier: zk.tier,
      kind: 'actual',
      formulaVersion: 'zero-copy/1.0',
      formula: zk.formula,
      numerator: zk.numerator,
      denominator: zk.denominator,
      value: zk.value,
      unit: zk.unit,
      regulatoryTags: zk.regulatoryTags,
      recordedAt: completedAt,
      periodWeek: weekStart,
    });
  }

  // Emit threshold gap findings observed by the live Zero-Copy aggregate query
  const gaps = (state.gap_findings ||= []);
  if (k.openDedupTasksCount > 0) {
    gaps.unshift({
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId,
      instanceId: params.instanceId,
      scanRunId,
      gapCode: 'GAP-KPI-CMDB-04',
      category: 'cmdb_hygiene',
      severity: k.openDedupTasksCount > 15 ? 'high' : 'medium',
      title: `Open IRE De-duplication Task Backlog: ${k.openDedupTasksCount}`,
      description: `Live Zero-Copy aggregate query detected ${k.openDedupTasksCount} open reconcile_duplicate_task record(s) in scope (${params.scopeSummaryLabel || 'Whole Instance'}).`,
      affectedCount: k.openDedupTasksCount,
      confidence: 'Deterministic',
      sourceTables: ['reconcile_duplicate_task'],
      regulatoryTags: ['NIS2'],
      status: 'open',
      createdAt: completedAt,
    });
  }
  if (k.missingOwnerCount > 0) {
    gaps.unshift({
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId,
      instanceId: params.instanceId,
      scanRunId,
      gapCode: 'GAP-KPI-CMDB-01',
      category: 'ownership_user',
      severity: 'medium',
      title: `CIs Missing Owner Attribution: ${k.missingOwnerCount}`,
      description: `Live Zero-Copy aggregate query detected ${k.missingOwnerCount} CI(s) with empty owned_by in scope (${params.scopeSummaryLabel || 'Whole Instance'}).`,
      affectedCount: k.missingOwnerCount,
      confidence: 'Deterministic',
      sourceTables: ['cmdb_ci'],
      regulatoryTags: ['DORA', 'NIS2', 'GDPR'],
      status: 'open',
      createdAt: completedAt,
    });
  }
  if (k.staleOver90dCount > 0) {
    gaps.unshift({
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId,
      instanceId: params.instanceId,
      scanRunId,
      gapCode: 'GAP-KPI-CMDB-03',
      category: 'cmdb_hygiene',
      severity: 'medium',
      title: `Stale CIs (> 90 Days): ${k.staleOver90dCount}`,
      description: `Live Zero-Copy aggregate query detected ${k.staleOver90dCount} CI(s) not updated within 90 days in scope (${params.scopeSummaryLabel || 'Whole Instance'}).`,
      affectedCount: k.staleOver90dCount,
      confidence: 'Deterministic',
      sourceTables: ['cmdb_ci'],
      regulatoryTags: ['DORA', 'NIS2', 'GDPR'],
      status: 'open',
      createdAt: completedAt,
    });
  }

  // Persist Zero-Copy snapshot summary on project_instance_scopes (0 raw CI rows persisted)
  const scopes = (state.project_instance_scopes ||= []);
  const scopeIdx = scopes.findIndex((s) => s.projectId === params.projectId);
  if (scopeIdx >= 0) {
    scopes[scopeIdx] = {
      ...scopes[scopeIdx],
      instanceId: params.instanceId,
      lastZeroCopySnapshot: params.snapshot,
      updatedBy: params.actorId,
      updatedAt: completedAt,
    };
  } else {
    scopes.unshift({
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId,
      instanceId: params.instanceId,
      preferredMode: 'stateless_zero_copy',
      scopeFilter: { mode: 'all' },
      scopeSummaryLabel: params.scopeSummaryLabel || 'Whole ServiceNow Instance',
      lastZeroCopySnapshot: params.snapshot,
      updatedBy: params.actorId,
      createdAt: completedAt,
      updatedAt: completedAt,
    });
  }

  const instIdx = (state.servicenow_instances || []).findIndex((i) => i.id === params.instanceId);
  if (instIdx >= 0) {
    state.servicenow_instances![instIdx] = {
      ...state.servicenow_instances![instIdx],
      status: 'connected',
      lastScannedAt: completedAt,
      lastError: null,
      updatedAt: completedAt,
    };
  }

  enterpriseDb.save();
  return scanRun;
}

export function persistUnifiedScanAndKpiSnapshots(params: {
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanMode: 'cached_scan' | 'stateless_zero_copy';
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies?: DataManagerPolicy[];
  pdiConfig: PdiConfig;
  operationalData?: PdiOperationalData;
  actorId: string;
  startedAt?: string;
}): { scanRun: ScanRunRecord; dashboard: UnifiedKpiDashboardResult; gapsCreated: number } {
  const state = enterpriseDb.getState();
  const now = new Date();
  const completedAt = now.toISOString();
  const startedAt = params.startedAt || completedAt;
  const tableExceptions = (state.customer_table_exceptions || []).filter((e) => e.customerId === params.customerId);

  const dashboard = computeUnifiedKpiDashboard({
    cis: params.cis,
    relationships: params.relationships,
    healthIssues: params.healthIssues,
    dedupTasks: params.dedupTasks,
    dataPolicies: params.dataPolicies,
    pdiConfig: params.pdiConfig,
    operationalData: params.operationalData,
    tableExceptions,
    now,
  });

  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ instanceId: params.instanceId, projectId: params.projectId || null, kpis: dashboard.kpis.map((k) => [k.id, k.value, k.numerator, k.denominator]) }))
    .digest('hex');

  const scanRunId = newUuid();
  const scanRun: ScanRunRecord = {
    id: scanRunId,
    customerId: params.customerId,
    projectId: params.projectId || null,
    instanceId: params.instanceId,
    scanMode: params.scanMode,
    assessmentMode:
      assessmentModeForcedByEnv() ||
      Boolean((state.servicenow_write_settings || [])[0]?.assessmentMode),
    releaseFamily: dashboard.releaseFamily,
    tablesChecked: params.pdiConfig.ingestedTables.length,
    populatedTables: params.pdiConfig.ingestedTables.filter((t) => t.recordCount > 0).length,
    cappedTables: [],
    evidenceDigestSha256: digest,
    startedAt,
    completedAt,
    triggeredBy: params.actorId,
    miningSummary: {
      totalCis: dashboard.totalCis,
      totalRelationships: dashboard.totalRelationships,
      incidentsMined: params.operationalData?.incidents.length ?? 0,
      changesMined: params.operationalData?.changes.length ?? 0,
      problemsMined: params.operationalData?.problems.length ?? 0,
      serviceMappedServices: dashboard.miningCorrelations.serviceMapMappedServices,
      inactiveOwnersDetected: dashboard.miningCorrelations.inactiveOwnerCount,
      emptyGroupsDetected: dashboard.miningCorrelations.emptySupportGroupCount,
      sgcFlipFlopClasses: dashboard.miningCorrelations.sgcFlipFlopClassCount,
    },
  };

  const runs = (state.scan_runs ||= []);
  runs.unshift(scanRun);

  const weekStart = isoWeekStartUtc(completedAt);
  const snapshots = (state.kpi_snapshots ||= []);
  for (const k of dashboard.kpis) {
    const snap: KpiSnapshotRecord = {
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId || null,
      instanceId: params.instanceId,
      scanRunId,
      kpiId: k.id,
      name: k.name,
      tier: k.tier,
      kind: k.kind,
      formulaVersion: 'kpi-catalog/1.0-brazil',
      formula: k.formula,
      numerator: k.numerator,
      denominator: k.denominator,
      value: k.value,
      unit: k.unit,
      regulatoryTags: k.regulatoryTags,
      recordedAt: completedAt,
      periodWeek: weekStart,
    };
    snapshots.unshift(snap);
  }

  // Generate Gap Findings from deterministic KPI thresholds & joint mining correlations
  const gaps = (state.gap_findings ||= []);
  let gapsCreated = 0;
  for (const k of dashboard.kpis) {
    if (k.status !== 'act' && k.status !== 'watch') continue;
    const gap: GapFindingRecord = {
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId || null,
      instanceId: params.instanceId,
      scanRunId,
      gapCode: `GAP-${k.id}`,
      category:
        k.tier === 'Regulatory'
          ? 'regulatory_ai'
          : k.id.includes('CSDM')
            ? 'csdm_structure'
            : k.id.includes('OPS')
              ? 'itsm_correlation'
              : k.id.includes('AI-02')
                ? 'ownership_user'
                : 'cmdb_hygiene',
      severity: k.status === 'act' ? 'high' : 'medium',
      title: `${k.name}: ${k.value ?? 'n/a'}${k.unit === '%' ? '%' : ''}`,
      description: `${k.provenanceNote} Formula: ${k.formula}`,
      affectedCount: k.denominator !== null && k.numerator !== null ? Math.max(0, k.denominator - k.numerator) : 1,
      confidence: k.kind === 'actual' ? 'Deterministic' : (k.confidence as 'High' | 'Medium' | 'Low'),
      sourceTables: k.sourceTables,
      regulatoryTags: k.regulatoryTags,
      status: 'open',
      createdAt: completedAt,
    };
    gaps.unshift(gap);
    gapsCreated++;
  }

  if (gapsCreated === 0) {
    const baselineGap: GapFindingRecord = {
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId || null,
      instanceId: params.instanceId,
      scanRunId,
      gapCode: 'GAP-CMDB-DISCOVERY',
      category: 'cmdb_hygiene',
      severity: 'medium',
      title: 'CMDB & CSDM Foundation Discovery Incomplete',
      description: 'Zero Configuration Items discovered in current scope. Run ServiceNow Discovery or Zero-Copy scan to populate baseline topology.',
      affectedCount: 1,
      confidence: 'Deterministic',
      sourceTables: ['cmdb_ci', 'sys_db_object'],
      regulatoryTags: ['NIS2', 'DORA'],
      status: 'open',
      createdAt: completedAt,
    };
    gaps.unshift(baselineGap);
    gapsCreated++;
  }

  enterpriseDb.save();
  return { scanRun, dashboard, gapsCreated };
}

export function queryKpiTrends(params: {
  granularity: 'daily' | 'weekly' | 'monthly';
  allowedCustomerIds: Set<string>;
  customerId?: string;
  projectId?: string;
  instanceId?: string;
  allowedKpiIds?: Set<string>;
}): KpiTrendPoint[] {
  const snapshots = enterpriseDb.getState().kpi_snapshots || [];
  const buckets = new Map<string, { kpiId: string; periodStart: string; sum: number; min: number; max: number; count: number }>();

  for (const s of snapshots) {
    if (!params.allowedCustomerIds.has(s.customerId)) continue;
    if (params.customerId && s.customerId !== params.customerId) continue;
    if (params.projectId && s.projectId !== params.projectId) continue;
    if (params.instanceId && s.instanceId !== params.instanceId) continue;
    if (params.allowedKpiIds && !params.allowedKpiIds.has(s.kpiId)) continue;
    if (s.value === null || !Number.isFinite(s.value)) continue;

    const periodStart =
      params.granularity === 'daily'
        ? s.recordedAt.slice(0, 10)
        : params.granularity === 'weekly'
          ? s.periodWeek || isoWeekStartUtc(s.recordedAt)
          : s.recordedAt.slice(0, 7);

    const key = `${s.kpiId}::${periodStart}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { kpiId: s.kpiId, periodStart, sum: s.value, min: s.value, max: s.value, count: 1 });
    } else {
      existing.sum += s.value;
      existing.min = Math.min(existing.min, s.value);
      existing.max = Math.max(existing.max, s.value);
      existing.count += 1;
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      periodStart: b.periodStart,
      granularity: params.granularity,
      kpiId: b.kpiId,
      avgScore: Math.round((b.sum / b.count) * 100) / 100,
      minScore: b.min,
      maxScore: b.max,
      sampleCount: b.count,
    }))
    .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
}

export function ensureDefaultSeededInstanceForCustomer(
  customerId: string,
  projectId: string | null,
  pdiConfig: PdiConfig,
  actorId: string,
): ServiceNowInstanceRecord | null {
  const url = String(pdiConfig.instanceUrl || '').trim();
  if (!url) return null;
  let host = '';
  try {
    host = new URL(url.startsWith('http') ? url : `https://${url}`).host.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;

  const state = enterpriseDb.getState();
  const list = (state.servicenow_instances ||= []);
  const existing = list.find(
    (i) => i.customerId === customerId && (projectId ? i.projectId === projectId : true) && i.instanceHost === host,
  );
  if (existing) return existing;

  const now = new Date().toISOString();
  const rec: ServiceNowInstanceRecord = {
    id: newUuid(),
    customerId,
    projectId,
    name: `${host} (${projectId ? 'Project Scope' : 'Workspace'})`,
    instanceUrl: url.startsWith('http') ? url : `https://${url}`,
    instanceHost: host,
    environmentType: host.includes('dev') ? 'pdi' : 'prod',
    authMethod:
      pdiConfig.authMethod === 'basic'
        ? 'basic'
        : pdiConfig.oauthGrantType === 'password'
          ? 'oauth_password'
          : 'oauth_client_credentials',
    releaseFamily: detectBrazilReleaseProfile(pdiConfig.version).family,
    csdmVersion: pdiConfig.frameworkDetection?.confirmedVersion || pdiConfig.frameworkDetection?.detectedVersion || 'csdm5',
    pollSchedule: 'daily',
    gdprPiiMinimization: true,
    status: pdiConfig.connected ? 'connected' : 'registered',
    lastScannedAt: pdiConfig.lastSyncTimestamp || null,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  };
  list.push(rec);
  enterpriseDb.save();
  return rec;
}
