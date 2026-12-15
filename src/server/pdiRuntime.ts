import express from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { INITIAL_PDI_CONFIG } from '../data/cmdbGovernanceData.ts';
import {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  HistoricalEvent,
  PdiConfig,
  PdiIngestedTable,
  PdiOperationalData,
  PdiScanSummary,
  ServiceNowDuplicateAuditRow,
  ServiceNowLiveAggregates,
  TableReachabilityStatus,
} from '../types/csdm.ts';
import {
  ServiceNowRawRecord,
  SERVICENOW_CORE_TABLES,
  SERVICENOW_SCAN_CATALOG,
  TableCatalogEntry,
  buildTableSampleRows,
  deriveHealthIssuesFromAllSources,
  detectCsdmFrameworkFromTables,
  formatServiceNowVersion,
  inferModuleForTable,
  mapServiceNowAlert,
  mapServiceNowAsset,
  mapServiceNowChange,
  mapServiceNowCiRecord,
  mapServiceNowDataPolicy,
  mapServiceNowDedupTask,
  mapServiceNowDiscoveryStatus,
  mapServiceNowDuplicateAuditResult,
  mapServiceNowIncident,
  mapServiceNowIreIdentifiers,
  mapServiceNowKnowledgeArticle,
  mapServiceNowLicense,
  mapServiceNowLifeCycleMapping,
  mapServiceNowLocation,
  mapServiceNowProblem,
  mapServiceNowReconciliationRule,
  mapServiceNowRelType,
  mapServiceNowRelationship,
  mapServiceNowSoftwareInstall,
  mapServiceNowSubscriber,
  snDisplay,
  snValue,
} from '../services/pdiMapper.ts';
import {
  TABLE_DISCOVERY_MAX,
  TABLE_DISCOVERY_QUERY,
  TABLE_READ_PARAMS,
  fetchAllPages,
  scanFullReadEnabled,
  scanMaxRows,
  tableCoverage,
} from './scanCoverage.ts';
import { detectBrazilReleaseProfile } from '../services/brazilCapabilities.ts';
import { enterpriseDb } from './database.ts';
import { sealInstanceCredentials, unsealInstanceCredentials } from './multiInstance.ts';
import type { MinedInstanceSnapshot } from './instanceMinerHelper.ts';
import { sanitizeRawRecordForPii, tokenizeUserCorrelationId } from './piiGuard.ts';
import { enforceRecommendedPolicies } from './policyEnforcer.ts';
import { discoverAndPersistSchemaRegistry } from './schemaDiscovery.ts';
import { assertSafeServiceNowUrl, validateServiceNowUrl } from './snUrlGuard.ts';

export interface ActivePdiAuth {
  baseUrl: string;
  username: string;
  authHeader: string;
  authMethod: 'oauth' | 'basic';
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface PendingOAuthState {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  syncMode: 'merge' | 'replace';
  createdAt: number;
}

export interface ChaosScenarioState {
  id: string;
  targetCiId: string;
  description: string;
  startTime: string;
}

export function emptyOperationalData(): PdiOperationalData {
  return {
    incidents: [],
    changes: [],
    problems: [],
    alerts: [],
    discoveryStatuses: [],
    assets: [],
    softwareInstalls: [],
    licenses: [],
    relTypes: [],
    knowledgeArticles: [],
    locations: [],
    subscribers: [],
    duplicateAuditResults: [],
    ireIdentifiers: [],
    reconciliationRules: [],
    lifeCycleMappings: [],
  };
}

export function getAppBaseUrl(req: express.Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}`;
}

export function isAllowedServiceNowHost(url: URL): boolean {
  return validateServiceNowUrl(url.toString()).valid;
}

export function normalizeServiceNowOrigin(instanceUrl: string): URL {
  const raw = String(instanceUrl || '').trim().replace(/\/+$/, '');
  const candidate = raw && !raw.includes('://') ? `https://${raw}` : raw;
  const safeOrigin = assertSafeServiceNowUrl(candidate);
  return new URL(safeOrigin);
}

export function readServiceNowEnvSecrets() {
  const instanceUrl = (
    process.env.SERVICENOW_INSTANCE_URL ||
    process.env.SN_INSTANCE_URL ||
    process.env.PDI_INSTANCE_URL ||
    INITIAL_PDI_CONFIG.instanceUrl
  ).trim();
  const clientId = (
    process.env.SERVICENOW_CLIENT_ID ||
    process.env.SN_CLIENT_ID ||
    process.env.PDI_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (
    process.env.SERVICENOW_CLIENT_SECRET ||
    process.env.SN_CLIENT_SECRET ||
    process.env.PDI_CLIENT_SECRET ||
    ''
  ).trim();
  const username = (
    process.env.SERVICENOW_USERNAME ||
    process.env.SN_USERNAME ||
    process.env.PDI_USERNAME ||
    ''
  ).trim();
  const password = (
    process.env.SERVICENOW_PASSWORD ||
    process.env.SERVICENOW_API_TOKEN ||
    process.env.SN_PASSWORD ||
    process.env.PDI_PASSWORD ||
    ''
  ).trim();

  const missingEnvKeys: string[] = [];
  if (!clientId) missingEnvKeys.push('SERVICENOW_CLIENT_ID');
  if (!clientSecret) missingEnvKeys.push('SERVICENOW_CLIENT_SECRET');
  if (!username) missingEnvKeys.push('SERVICENOW_USERNAME');
  if (!password) missingEnvKeys.push('SERVICENOW_PASSWORD');

  const hasOAuthPasswordGrant = Boolean(clientId && clientSecret && username && password);
  const hasOAuthClientCreds = Boolean(clientId && clientSecret);
  const hasBasicAuth = Boolean(username && password);
  const hasEnvCredentials = hasOAuthPasswordGrant || hasOAuthClientCreds || hasBasicAuth;

  return {
    instanceUrl,
    clientId,
    clientSecret,
    username,
    password,
    hasOAuthPasswordGrant,
    hasOAuthClientCreds,
    hasBasicAuth,
    hasEnvCredentials,
    missingEnvKeys,
  };
}

export function hasRegisteredInstancesInRegistry(): boolean {
  return enterpriseDb.hasAnyRegisteredInstances();
}

export function isLegacyEnvSecretsEnabled(): boolean {
  if (process.env.ALLOW_LEGACY_ENV_PDI_AUTOCONNECT === 'true') return true;
  return !hasRegisteredInstancesInRegistry();
}

export function envSecretsUsableFor(target: URL): boolean {
  if (!isLegacyEnvSecretsEnabled()) return false;
  const envUrl = readServiceNowEnvSecrets().instanceUrl;
  if (!envUrl) return false;
  try {
    const envOrigin = new URL(/^https?:\/\//i.test(envUrl) ? envUrl : `https://${envUrl}`).origin.toLowerCase();
    return envOrigin === target.origin.toLowerCase();
  } catch {
    return false;
  }
}

async function runBatched<T, R>(items: T[], batchSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const res = await Promise.all(chunk.map(fn));
    out.push(...res);
  }
  return out;
}

export class PdiRuntimeStore {
  cis: ConfigurationItem[] = [];
  relationships: CiRelationship[] = [];
  dedupTasks: DeDuplicationTask[] = [];
  dataPolicies: DataManagerPolicy[] = [];
  healthIssues: HealthIssueItem[] = [];
  events: HistoricalEvent[] = [];
  operationalData: PdiOperationalData = emptyOperationalData();
  pdiConfig: PdiConfig;
  autoConnectInProgress = false;
  private envAutoConnectBlockedAfterDisconnect = false;
  csdmConfirmation: {
    confirmedVersion: CsdmVersion | null;
    confirmedBy?: string;
    confirmedAt?: string;
  } = { confirmedVersion: null };
  activePdiAuth: ActivePdiAuth | null = null;
  readonly pendingOAuthStates = new Map<string, PendingOAuthState>();
  activeChaosScenario: ChaosScenarioState | null = null;

  readonly scanMeterStorage = new AsyncLocalStorage<{
    apiCallsCount: number;
    bytesTransferred: number;
    rowsTransferred: number;
  }>();

  private readonly broadcast: (type: string, payload: unknown) => void;

  constructor(broadcast: (type: string, payload: unknown) => void) {
    this.broadcast = broadcast;
    this.pdiConfig = JSON.parse(JSON.stringify(INITIAL_PDI_CONFIG));
    this.pdiConfig.instanceUrl = isLegacyEnvSecretsEnabled()
      ? (process.env.SERVICENOW_INSTANCE_URL || process.env.SN_INSTANCE_URL || process.env.PDI_INSTANCE_URL || '').trim()
      : '';
  }

  emitBroadcast(type: string, payload: unknown): void {
    this.broadcast(type, payload);
  }

  buildSafePdiConfig(): PdiConfig {
    const envAllowed = isLegacyEnvSecretsEnabled();
    const env = envAllowed
      ? readServiceNowEnvSecrets()
      : {
          instanceUrl: '',
          username: '',
          hasEnvCredentials: false,
          missingEnvKeys: [] as string[],
        };
    const authStatus: PdiConfig['authStatus'] = this.pdiConfig.connected
      ? 'authorized'
      : this.autoConnectInProgress
        ? 'authorizing'
        : this.pdiConfig.authStatus === 'auth_failed'
          ? 'auth_failed'
          : env.hasEnvCredentials
            ? 'auth_failed'
            : 'missing_secrets';

    const frameworkDetection =
      this.pdiConfig.ingestedTables.length > 0
        ? detectCsdmFrameworkFromTables(this.pdiConfig.ingestedTables, this.csdmConfirmation)
        : undefined;

    return {
      ...this.pdiConfig,
      instanceUrl: this.pdiConfig.connected
        ? this.pdiConfig.instanceUrl
        : envAllowed
          ? env.instanceUrl
          : '',
      username: this.pdiConfig.connected
        ? this.pdiConfig.username
        : envAllowed
          ? env.username || this.pdiConfig.username
          : this.pdiConfig.username || '',
      apiToken: this.pdiConfig.connected ? '••••••••' : '',
      authStatus,
      authError: this.pdiConfig.connected ? undefined : this.pdiConfig.authError,
      hasEnvCredentials: env.hasEnvCredentials,
      missingEnvKeys: env.missingEnvKeys,
      frameworkDetection,
    };
  }

  disconnect(): void {
    this.envAutoConnectBlockedAfterDisconnect = true;
    this.cis = [];
    this.relationships = [];
    this.dedupTasks = [];
    this.dataPolicies = [];
    this.healthIssues = [];
    this.events = [];
    this.operationalData = emptyOperationalData();
    this.activePdiAuth = null;
    this.pdiConfig = {
      ...INITIAL_PDI_CONFIG,
      instanceUrl: '',
      connected: false,
      authStatus: 'missing_secrets',
      ingestedTables: [],
    };
    this.emitBroadcast('PDI_SYNCED', {
      pdiConfig: this.buildSafePdiConfig(),
      cis: [],
      relationships: [],
      events: [],
      dedupTasks: [],
      dataPolicies: [],
      healthIssues: [],
      operationalData: emptyOperationalData(),
    });
  }

  hydrateFromInstanceSnapshot(
    snapshot: MinedInstanceSnapshot,
    auth?: { authHeader: string; username?: string; authMethod?: 'oauth' | 'basic' },
  ): void {
    this.envAutoConnectBlockedAfterDisconnect = false;
    this.cis = Array.isArray(snapshot.cis) ? [...snapshot.cis] : [];
    this.relationships = Array.isArray(snapshot.relationships) ? [...snapshot.relationships] : [];
    this.healthIssues = Array.isArray(snapshot.healthIssues) ? [...snapshot.healthIssues] : [];
    this.dedupTasks = Array.isArray(snapshot.dedupTasks) ? [...snapshot.dedupTasks] : [];
    this.dataPolicies = Array.isArray(snapshot.dataPolicies) ? [...snapshot.dataPolicies] : [];
    this.operationalData = snapshot.operationalData || emptyOperationalData();
    this.events = Array.isArray(snapshot.events) ? [...snapshot.events] : [];

    const confirmed = snapshot.pdiConfig?.frameworkDetection?.confirmedVersion;
    if (confirmed) {
      this.csdmConfirmation = {
        confirmedVersion: confirmed,
        confirmedBy: auth?.username || 'instance-sync',
        confirmedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      };
    }

    this.pdiConfig = {
      ...this.pdiConfig,
      ...snapshot.pdiConfig,
      connected: true,
      mode: 'live_pdi',
      authStatus: 'authorized',
      authError: undefined,
      lastScanSummary: snapshot.scanSummary || snapshot.pdiConfig?.lastScanSummary,
    };

    if (auth?.authHeader && snapshot.pdiConfig?.instanceUrl) {
      this.activePdiAuth = {
        baseUrl: snapshot.pdiConfig.instanceUrl,
        username: auth.username || snapshot.pdiConfig.username || 'instance-user',
        authHeader: auth.authHeader,
        authMethod: auth.authMethod || (snapshot.pdiConfig.authMethod === 'basic' ? 'basic' : 'oauth'),
      };
    }

    this.emitBroadcast('PDI_SYNCED', {
      pdiConfig: this.buildSafePdiConfig(),
      cis: this.cis,
      relationships: this.relationships,
      events: this.events,
      dedupTasks: this.dedupTasks,
      dataPolicies: this.dataPolicies,
      healthIssues: this.healthIssues,
      operationalData: this.operationalData,
      scanSummary: snapshot.scanSummary,
    });
  }

  clearIfHostMatches(instanceHost: string): void {
    const currentUrl = this.pdiConfig?.instanceUrl || '';
    if (!currentUrl || !instanceHost) return;
    try {
      const currentHost = new URL(currentUrl).host.toLowerCase();
      if (currentHost === instanceHost.toLowerCase()) {
        this.disconnect();
      }
    } catch {
      // Ignore invalid URL during cleanup
    }
  }

  async fetchServiceNowJson(url: string, authHeader: string, timeoutMs = 10000) {
    const meter = this.scanMeterStorage.getStore();
    if (meter) meter.apiCallsCount += 1;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    if (meter) meter.bytesTransferred += Buffer.byteLength(text, 'utf8');

    if (response.status === 401 || response.status === 403) {
      throw Object.assign(
        new Error(`Authentication failed (HTTP ${response.status}). Verify username and password/API token.`),
        { statusCode: response.status },
      );
    }

    if (
      text.toLowerCase().includes('hibernating') ||
      text.toLowerCase().includes('waking up instance') ||
      response.status === 503
    ) {
      throw Object.assign(
        new Error('ServiceNow PDI instance is currently hibernating. Wake it on developer.servicenow.com and retry.'),
        { statusCode: 503 },
      );
    }

    if (!response.ok) {
      throw Object.assign(
        new Error(`ServiceNow API returned HTTP ${response.status}: ${text.slice(0, 180)}`),
        { statusCode: response.status },
      );
    }

    if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
      throw Object.assign(
        new Error('Received HTML instead of JSON from ServiceNow. Instance may require SSO or be hibernating.'),
        { statusCode: 502 },
      );
    }

    const parsed = JSON.parse(text);
    if (meter && !url.includes('/api/now/stats/') && Array.isArray(parsed?.result)) {
      meter.rowsTransferred += parsed.result.length;
    }
    return parsed;
  }

  async detectServiceNowRelease(baseUrl: string, authHeader: string) {
    let buildName = '';
    let buildTag = '';
    let war = '';

    try {
      const propsData = await this.fetchServiceNowJson(
        `${baseUrl}/api/now/table/sys_properties?sysparm_query=nameINglide.buildname,glide.buildtag,glide.war&sysparm_fields=name,value`,
        authHeader,
      );
      const props: ServiceNowRawRecord[] = Array.isArray(propsData?.result) ? propsData.result : [];
      for (const p of props) {
        const key = snDisplay(p, 'name');
        const val = snDisplay(p, 'value');
        if (key === 'glide.buildname') buildName = val;
        if (key === 'glide.buildtag') buildTag = val;
        if (key === 'glide.war') war = val;
      }
    } catch (err: any) {
      if (err?.statusCode === 401 || err?.statusCode === 403 || err?.statusCode === 503 || err?.statusCode === 502) {
        throw err;
      }
    }

    if (!buildName && !buildTag) {
      await this.fetchServiceNowJson(
        `${baseUrl}/api/now/table/cmdb_ci?sysparm_limit=1&sysparm_fields=sys_id,name`,
        authHeader,
      );
    }

    if (!buildName || !buildTag) {
      try {
        const statsRes = await fetch(`${baseUrl}/stats.do`, {
          headers: { Authorization: authHeader },
          signal: AbortSignal.timeout(7000),
        });
        if (statsRes.ok) {
          const statsText = await statsRes.text();
          const nameMatch = statsText.match(/Build name:\s*([^\r\n<]+)/i);
          const tagMatch = statsText.match(/Build tag:\s*([^\r\n<]+)/i);
          if (!buildName && nameMatch?.[1]) buildName = nameMatch[1].trim();
          if (!buildTag && tagMatch?.[1]) buildTag = tagMatch[1].trim();
        }
      } catch {
        // stats.do optional
      }
    }

    const version = formatServiceNowVersion({ buildName, buildTag, war });
    return { version, buildName, buildTag };
  }

  private async fetchSnStatsCount(
    baseUrl: string,
    authHeader: string,
    table: string,
    query?: string,
  ): Promise<number> {
    try {
      const q = query ? `&sysparm_query=${encodeURIComponent(query)}` : '';
      const json = await this.fetchServiceNowJson(
        `${baseUrl}/api/now/stats/${table}?sysparm_count=true${q}`,
        authHeader,
        10000,
      );
      const val = Number(json?.result?.stats?.count ?? 0);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  async fetchServiceNowLiveAggregates(baseUrl: string, authHeader: string): Promise<ServiceNowLiveAggregates> {
    const [
      totalCisInInstance,
      totalRelsInInstance,
      missingOwnerCount,
      inactiveOwnerCount,
      missingSupportGroupCount,
      missingManagedByGroupCount,
      lifeCyclePopulatedCount,
      lifeCycleEmptyCount,
      consumesRelCount,
      usesRelCount,
      reconcileDuplicateTaskTotal,
      reconcileDuplicateTaskOpen,
      duplicateAuditResultTotal,
      businessProcessM2mCount,
      discGroupsRes,
      activeGroupsRes,
      groupMemberStatsRes,
    ] = await Promise.all([
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_rel_ci'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'owned_byISEMPTY'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'owned_byISNOTEMPTY^owned_by.active=false'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'support_groupISEMPTY'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'managed_by_groupISEMPTY'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'life_cycle_stageISNOTEMPTY'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_ci', 'life_cycle_stageISEMPTY'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_rel_ci', 'type.nameLIKEConsumes'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_rel_ci', 'type.name=Uses::Used by'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'reconcile_duplicate_task'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'reconcile_duplicate_task', 'state=1'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'duplicate_audit_result'),
      this.fetchSnStatsCount(baseUrl, authHeader, 'cmdb_m2m_business_process_ci'),
      this.fetchServiceNowJson(
        `${baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true&sysparm_group_by=discovery_source`,
        authHeader,
        10000,
      ).catch(() => null),
      this.fetchServiceNowJson(
        `${baseUrl}/api/now/table/sys_user_group?sysparm_query=active=true&sysparm_fields=sys_id,name&sysparm_limit=500`,
        authHeader,
        10000,
      ).catch(() => null),
      this.fetchServiceNowJson(
        `${baseUrl}/api/now/stats/sys_user_grmember?sysparm_count=true&sysparm_group_by=group`,
        authHeader,
        10000,
      ).catch(() => null),
    ]);

    const discoverySourceCounts: { source: string; count: number }[] = [];
    const groups: any[] = Array.isArray(discGroupsRes?.result) ? discGroupsRes.result : [];
    for (const grp of groups) {
      const count = Number(grp?.stats?.count ?? 0);
      const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
      const src = String(gb?.display_value || gb?.value || '').trim() || '(empty)';
      if (count > 0) discoverySourceCounts.push({ source: src, count });
    }
    discoverySourceCounts.sort((a, b) => b.count - a.count);

    const populatedGroupIds = new Set<string>();
    const gmGroups: any[] = Array.isArray(groupMemberStatsRes?.result) ? groupMemberStatsRes.result : [];
    for (const grp of gmGroups) {
      const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
      const gid = String(gb?.value || '').trim();
      if (gid && Number(grp?.stats?.count ?? 0) > 0) populatedGroupIds.add(gid);
    }

    const activeGroupRows: ServiceNowRawRecord[] = Array.isArray(activeGroupsRes?.result)
      ? activeGroupsRes.result
      : [];
    const emptyGroupNames: string[] = [];
    if (populatedGroupIds.size > 0) {
      for (const g of activeGroupRows) {
        const gid = snValue(g, 'sys_id');
        const gname = snDisplay(g, 'name');
        if (gid && !populatedGroupIds.has(gid) && gname) {
          emptyGroupNames.push(gname);
        }
      }
    }

    return {
      totalCisInInstance,
      totalRelsInInstance,
      missingOwnerCount,
      inactiveOwnerCount,
      missingSupportGroupCount,
      missingManagedByGroupCount,
      lifeCyclePopulatedCount,
      lifeCycleEmptyCount,
      consumesRelCount,
      usesRelCount,
      emptySupportGroupsCount: emptyGroupNames.length,
      emptySupportGroupNames: emptyGroupNames.slice(0, 25),
      discoverySourceCounts,
      reconcileDuplicateTaskTotal,
      reconcileDuplicateTaskOpen,
      duplicateAuditResultTotal,
      businessProcessM2mCount,
    };
  }

  async syncCatalogTablesFromPdi(
    baseUrl: string,
    authHeader: string,
    _syncMode: 'merge' | 'replace',
    catalog: TableCatalogEntry[],
    discoveredViaScan = false,
    knownCountsMap?: Map<string, number>,
  ) {
    const instanceHost = new URL(baseUrl).hostname;
    const nowTimestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const curatedCatalogNames = new Set(SERVICENOW_SCAN_CATALOG.map((c) => c.name));
    const fullRead = await scanFullReadEnabled();

    const tableResults = await runBatched(catalog, 12, async (meta): Promise<{
      meta: TableCatalogEntry;
      tableMeta: PdiIngestedTable;
      records: ServiceNowRawRecord[];
    }> => {
      const classifyErrorReachability = (err: any): {
        reachability: TableReachabilityStatus;
        httpStatus?: number;
        missingReason: string;
      } => {
        const code = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
        const msg = String(err?.message || '').toLowerCase();
        if (code === 403 || msg.includes('403') || msg.includes('not authorized')) {
          return {
            reachability: 'acl_restricted',
            httpStatus: code || 403,
            missingReason: 'ACL Restricted: ServiceNow role lacks read permission on this table.',
          };
        }
        if (
          code === 400 ||
          code === 404 ||
          msg.includes('invalid table') ||
          msg.includes('does not exist')
        ) {
          return {
            reachability: 'table_unavailable',
            httpStatus: code || 404,
            missingReason: `Table Unavailable (HTTP ${code || 404}): CSDM/Plugin table not installed on this PDI.`,
          };
        }
        return {
          reachability: 'error',
          httpStatus: code,
          missingReason: err?.message || 'Table query failed.',
        };
      };

      try {
        let totalCount = 0;
        let statsSucceeded = false;
        let probeSucceeded = false;
        let statsError: any = null;
        const precomputedCount = knownCountsMap?.get(meta.name);
        if (typeof precomputedCount === 'number') {
          totalCount = precomputedCount;
          statsSucceeded = true;
        } else {
          try {
            const statsJson = await this.fetchServiceNowJson(
              `${baseUrl}/api/now/stats/${meta.name}?sysparm_count=true`,
              authHeader,
              12000,
            );
            totalCount = Number(statsJson?.result?.stats?.count ?? 0);
            statsSucceeded = true;
          } catch (sErr: any) {
            statsError = sErr;
          }
        }

        if (!statsSucceeded && statsError) {
          try {
            const probeJson = await this.fetchServiceNowJson(
              `${baseUrl}/api/now/table/${meta.name}?sysparm_limit=1&sysparm_fields=sys_id&sysparm_display_value=all`,
              authHeader,
              12000,
            );
            const probeRows: ServiceNowRawRecord[] = Array.isArray(probeJson?.result) ? probeJson.result : [];
            totalCount = probeRows.length;
            probeSucceeded = true;
          } catch (probeErr: any) {
            const info = classifyErrorReachability(probeErr);
            return {
              meta,
              tableMeta: {
                name: meta.name,
                label: meta.label,
                module: meta.module,
                recordCount: 0,
                status: 'error',
                reachability: info.reachability,
                httpStatus: info.httpStatus,
                csdmVersions: meta.csdmVersions,
                csdmStage: meta.csdmStage,
                csdm4Domain: meta.csdm4Domain,
                csdm5Domain: meta.csdm5Domain,
                missingReason: info.missingReason,
                discoveredViaScan,
                lastUpdated: nowTimestamp,
                errorMessage: info.missingReason,
                sampleRecords: [],
              },
              records: [],
            };
          }
        }

        const isCore = SERVICENOW_CORE_TABLES.some((c) => c.name === meta.name);
        if (discoveredViaScan && !isCore && (statsSucceeded || probeSucceeded) && totalCount === 0) {
          return {
            meta,
            tableMeta: {
              name: meta.name,
              label: meta.label,
              module: meta.module,
              recordCount: 0,
              status: 'synced',
              reachability: 'reachable_empty',
              httpStatus: 200,
              csdmVersions: meta.csdmVersions,
              csdmStage: meta.csdmStage,
              csdm4Domain: meta.csdm4Domain,
              csdm5Domain: meta.csdm5Domain,
              discoveredViaScan,
              lastUpdated: nowTimestamp,
              sampleRecords: [],
              coverage: tableCoverage({
                table: meta.name,
                rowsRead: 0,
                totalCount: statsSucceeded ? 0 : null,
                countSource: statsSucceeded ? 'stats' : 'probe',
                rowCap: null,
                fullRead,
              }),
            },
            records: [],
          };
        }

        const isGenericParent =
          meta.name === 'cmdb_ci' ||
          meta.name === 'cmdb_ci_hardware' ||
          meta.name === 'cmdb_ci_server' ||
          meta.name === 'cmdb_ci_appl' ||
          meta.name === 'cmdb_ci_database' ||
          meta.name === 'cmdb_ci_netgear' ||
          meta.name === 'cmdb_ci_service';
        const isCuratedCatalog = curatedCatalogNames.has(meta.name);
        const sampledMaxRows =
          meta.kind === 'rel'
            ? 2500
            : !isCuratedCatalog
              ? 20
              : meta.kind === 'ci'
                ? isGenericParent
                  ? 400
                  : 800
                : meta.kind === 'dedup_audit' ||
                    meta.name === 'cmdb_reconciliation_definition' ||
                    meta.name === 'life_cycle_mapping'
                  ? 500
                  : meta.name === 'cmdb_identifier' ||
                      meta.name === 'cmdb_identifier_entry'
                    ? 1000
                    : 200;
        const maxRows = fullRead ? scanMaxRows() : sampledMaxRows;
        const pageSize = 250;
        const targetTotal = statsSucceeded && totalCount > 0 ? Math.min(totalCount, maxRows) : maxRows;
        const records: ServiceNowRawRecord[] = [];
        let offset = 0;
        let partialFetchError: string | undefined;

        try {
          while (records.length < targetTotal) {
            const batchLimit = Math.min(pageSize, targetTotal - records.length);
            const tableJson = await this.fetchServiceNowJson(
              `${baseUrl}/api/now/table/${meta.name}?${TABLE_READ_PARAMS}&sysparm_limit=${batchLimit}&sysparm_offset=${offset}`,
              authHeader,
              22000,
            );
            const batch: ServiceNowRawRecord[] = Array.isArray(tableJson?.result)
              ? tableJson.result
              : [];
            records.push(...batch);
            if (batch.length < batchLimit) break;
            offset += batch.length;
          }
        } catch (fetchErr: any) {
          if (statsSucceeded || probeSucceeded) {
            partialFetchError = fetchErr?.message || 'Partial batch timeout while paging table rows.';
          } else {
            throw fetchErr;
          }
        }

        const hostForScope = new URL(baseUrl).host.toLowerCase();
        const matchedInstance = (enterpriseDb.getState().servicenow_instances || []).find(
          (inst) => inst.instanceHost.toLowerCase() === hostForScope
        );
        const tenantScope = matchedInstance?.customerId || 'global-runtime';
        const sanitizedRecords = records.map((raw) => sanitizeRawRecordForPii(raw, tenantScope));
        const mapperSecurity = {
          pseudonymizeUser: (rawId: string) => tokenizeUserCorrelationId(rawId, tenantScope),
        };

        const resolvedCount = Math.max(statsSucceeded ? totalCount : 0, sanitizedRecords.length);
        const reachability: TableReachabilityStatus =
          resolvedCount > 0 ? 'reachable_populated' : 'reachable_empty';
        const coverage = tableCoverage({
          table: meta.name,
          rowsRead: sanitizedRecords.length,
          totalCount: statsSucceeded ? totalCount : null,
          countSource: statsSucceeded ? 'stats' : probeSucceeded ? 'probe' : 'none',
          rowCap: maxRows,
          fullRead,
          partialError: partialFetchError,
        });

        return {
          meta,
          tableMeta: {
            name: meta.name,
            label: meta.label,
            module: meta.module,
            recordCount: resolvedCount,
            status: 'synced',
            reachability,
            httpStatus: 200,
            csdmVersions: meta.csdmVersions,
            csdmStage: meta.csdmStage,
            csdm4Domain: meta.csdm4Domain,
            csdm5Domain: meta.csdm5Domain,
            discoveredViaScan,
            lastUpdated: nowTimestamp,
            errorMessage: partialFetchError,
            sampleRecords: buildTableSampleRows(meta.name, sanitizedRecords, mapperSecurity),
            coverage,
          },
          records: sanitizedRecords,
        };
      } catch (err: any) {
        const info = classifyErrorReachability(err);
        return {
          meta,
          tableMeta: {
            name: meta.name,
            label: meta.label,
            module: meta.module,
            recordCount: 0,
            status: 'error',
            reachability: info.reachability,
            httpStatus: info.httpStatus,
            csdmVersions: meta.csdmVersions,
            csdmStage: meta.csdmStage,
            csdm4Domain: meta.csdm4Domain,
            csdm5Domain: meta.csdm5Domain,
            missingReason: info.missingReason,
            discoveredViaScan,
            lastUpdated: nowTimestamp,
            errorMessage: err?.message || 'Failed to query table',
            sampleRecords: [],
          },
          records: [],
        };
      }
    });

    const ingestedCisMap = new Map<string, ConfigurationItem>();
    const ingestedRelsMap = new Map<string, CiRelationship>();
    const ingestedDedupMap = new Map<string, DeDuplicationTask>();
    const rawDedupRecords: ServiceNowRawRecord[] = [];
    const duplicateAuditRows: ServiceNowDuplicateAuditRow[] = [];
    const identifierRows: ServiceNowRawRecord[] = [];
    const identifierEntryRows: ServiceNowRawRecord[] = [];
    const reconciliationRows: ServiceNowRawRecord[] = [];
    const lifeCycleMappingRows: ServiceNowRawRecord[] = [];
    const ingestedPoliciesMap = new Map<string, DataManagerPolicy>();
    const relTypesMap = new Map<string, PdiOperationalData['relTypes'][number]>();
    const incidentsMap = new Map<string, PdiOperationalData['incidents'][number]>();
    const changesMap = new Map<string, PdiOperationalData['changes'][number]>();
    const problemsMap = new Map<string, PdiOperationalData['problems'][number]>();
    const alertsMap = new Map<string, PdiOperationalData['alerts'][number]>();
    const discoveryStatusesMap = new Map<string, PdiOperationalData['discoveryStatuses'][number]>();
    const assetsMap = new Map<string, PdiOperationalData['assets'][number]>();
    const softwareInstallsMap = new Map<string, PdiOperationalData['softwareInstalls'][number]>();
    const licensesMap = new Map<string, PdiOperationalData['licenses'][number]>();
    const knowledgeArticlesMap = new Map<string, PdiOperationalData['knowledgeArticles'][number]>();
    const locationsMap = new Map<string, PdiOperationalData['locations'][number]>();
    const subscribersMap = new Map<string, PdiOperationalData['subscribers'][number]>();
    const opData: PdiOperationalData = emptyOperationalData();
    const genericParentTables = new Set([
      'cmdb_ci',
      'cmdb_ci_hardware',
      'cmdb_ci_server',
      'cmdb_ci_appl',
      'cmdb_ci_app_server',
      'cmdb_ci_database',
      'cmdb_ci_db_instance',
      'cmdb_ci_vm_instance',
      'cmdb_ci_netgear',
      'cmdb_ci_service',
      'cmdb_ci_service_auto',
      'alm_asset',
    ]);

    const runtimeHost = new URL(baseUrl).host.toLowerCase();
    const runtimeInstance = (enterpriseDb.getState().servicenow_instances || []).find(
      (inst) => inst.instanceHost.toLowerCase() === runtimeHost
    );
    const runtimeTenant = runtimeInstance?.customerId || 'global-runtime';
    const mapperSec = {
      pseudonymizeUser: (rawId: string) => tokenizeUserCorrelationId(rawId, runtimeTenant),
    };

    for (const res of tableResults) {
      const { meta, records } = res;
      if (meta.kind === 'ci') {
        for (const rec of records) {
          const ci = mapServiceNowCiRecord(rec, meta.name, instanceHost, mapperSec);
          if (ci) {
            const existing = ingestedCisMap.get(ci.id);
            if (!existing || !genericParentTables.has(meta.name)) {
              ingestedCisMap.set(ci.id, ci);
            }
          }
        }
      } else if (meta.kind === 'rel') {
        for (const rec of records) {
          const rel = mapServiceNowRelationship(rec);
          if (rel && !ingestedRelsMap.has(rel.id)) ingestedRelsMap.set(rel.id, rel);
        }
      } else if (meta.kind === 'rel_type') {
        for (const rec of records) {
          const rt = mapServiceNowRelType(rec);
          if (rt && !relTypesMap.has(rt.sysId || rt.name)) {
            relTypesMap.set(rt.sysId || rt.name, rt);
          }
        }
      } else if (meta.kind === 'dedup') {
        rawDedupRecords.push(...records);
      } else if (meta.kind === 'dedup_audit') {
        for (const rec of records) {
          const aud = mapServiceNowDuplicateAuditResult(rec);
          if (aud) duplicateAuditRows.push(aud);
        }
      } else if (meta.kind === 'policy') {
        for (const rec of records) {
          const pol = mapServiceNowDataPolicy(rec);
          if (pol && !ingestedPoliciesMap.has(pol.id)) ingestedPoliciesMap.set(pol.id, pol);
        }
      } else if (meta.kind === 'incident') {
        for (const rec of records) {
          const inc = mapServiceNowIncident(rec);
          if (inc && !incidentsMap.has(inc.sysId || inc.number)) {
            incidentsMap.set(inc.sysId || inc.number, inc);
          }
        }
      } else if (meta.kind === 'change') {
        for (const rec of records) {
          const chg = mapServiceNowChange(rec);
          if (chg && !changesMap.has(chg.sysId || chg.number)) {
            changesMap.set(chg.sysId || chg.number, chg);
          }
        }
      } else if (meta.kind === 'problem') {
        for (const rec of records) {
          const prb = mapServiceNowProblem(rec);
          if (prb && !problemsMap.has(prb.sysId || prb.number)) {
            problemsMap.set(prb.sysId || prb.number, prb);
          }
        }
      } else if (meta.kind === 'alert') {
        for (const rec of records) {
          const alt = mapServiceNowAlert(rec);
          if (alt && !alertsMap.has(alt.sysId || alt.number)) {
            alertsMap.set(alt.sysId || alt.number, alt);
          }
        }
      } else if (meta.kind === 'discovery') {
        for (const rec of records) {
          const d = mapServiceNowDiscoveryStatus(rec);
          if (d && !discoveryStatusesMap.has(d.sysId || d.name)) {
            discoveryStatusesMap.set(d.sysId || d.name, d);
          }
        }
      } else if (meta.kind === 'asset') {
        for (const rec of records) {
          const a = mapServiceNowAsset(rec, mapperSec);
          if (a) {
            const key = a.sysId || a.assetTag || a.displayName;
            if (!assetsMap.has(key) || !genericParentTables.has(meta.name)) {
              assetsMap.set(key, a);
            }
          }
        }
      } else if (meta.kind === 'sw_install') {
        for (const rec of records) {
          const sw = mapServiceNowSoftwareInstall(rec);
          if (sw && !softwareInstallsMap.has(sw.sysId || sw.displayName)) {
            softwareInstallsMap.set(sw.sysId || sw.displayName, sw);
          }
        }
      } else if (meta.kind === 'license') {
        for (const rec of records) {
          const lic = mapServiceNowLicense(rec);
          if (lic && !licensesMap.has(lic.sysId || lic.displayName)) {
            licensesMap.set(lic.sysId || lic.displayName, lic);
          }
        }
      } else if (meta.kind === 'knowledge') {
        for (const rec of records) {
          const kb = mapServiceNowKnowledgeArticle(rec, mapperSec);
          if (kb && !knowledgeArticlesMap.has(kb.sysId || kb.number)) {
            knowledgeArticlesMap.set(kb.sysId || kb.number, kb);
          }
        }
      } else if (meta.kind === 'location') {
        for (const rec of records) {
          const loc = mapServiceNowLocation(rec);
          if (loc && !locationsMap.has(loc.sysId || loc.name)) {
            locationsMap.set(loc.sysId || loc.name, loc);
          }
        }
      } else if (meta.kind === 'subscriber') {
        for (const rec of records) {
          const sub = mapServiceNowSubscriber(rec, meta.name, mapperSec);
          if (sub && !subscribersMap.has(`${meta.name}:${sub.sysId}`)) {
            subscribersMap.set(`${meta.name}:${sub.sysId}`, sub);
          }
        }
      } else if (meta.name === 'cmdb_identifier') {
        identifierRows.push(...records);
      } else if (meta.name === 'cmdb_identifier_entry') {
        identifierEntryRows.push(...records);
      } else if (meta.name === 'cmdb_reconciliation_definition') {
        reconciliationRows.push(...records);
      } else if (meta.name === 'life_cycle_mapping') {
        lifeCycleMappingRows.push(...records);
      } else if (meta.name === 'cmdb_health_scorecard' && records.length > 0) {
        const scores = records
          .map((rec) => Number(snValue(rec, 'score')))
          .filter((n) => !Number.isNaN(n));
        opData.healthScorecardCount = records.length;
        if (scores.length > 0) {
          const avgFail = scores.reduce((acc, s) => acc + s, 0) / scores.length;
          opData.healthScorecard3CsAvg = Math.round((100 - avgFail) * 100) / 100;
        }
      }
    }

    const ingestedCis = Array.from(ingestedCisMap.values());
    const ingestedRels = Array.from(ingestedRelsMap.values());

    const relCountByCiId = new Map<string, number>();
    for (const r of ingestedRels) {
      relCountByCiId.set(r.sourceId, (relCountByCiId.get(r.sourceId) || 0) + 1);
      relCountByCiId.set(r.targetId, (relCountByCiId.get(r.targetId) || 0) + 1);
    }
    const auditByTaskSysId = new Map<string, ServiceNowDuplicateAuditRow[]>();
    for (const aud of duplicateAuditRows) {
      if (!aud.taskId) continue;
      const list = auditByTaskSysId.get(aud.taskId) || [];
      list.push(aud);
      auditByTaskSysId.set(aud.taskId, list);
    }
    for (const rec of rawDedupRecords) {
      const task = mapServiceNowDedupTask(rec, auditByTaskSysId, ingestedCisMap, relCountByCiId);
      if (task && !ingestedDedupMap.has(task.id)) ingestedDedupMap.set(task.id, task);
    }

    const ingestedDedup = Array.from(ingestedDedupMap.values());
    const ingestedPolicies = Array.from(ingestedPoliciesMap.values());
    opData.duplicateAuditResults = duplicateAuditRows;
    opData.ireIdentifiers = mapServiceNowIreIdentifiers(identifierRows, identifierEntryRows);
    opData.reconciliationRules = reconciliationRows
      .map(mapServiceNowReconciliationRule)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    opData.lifeCycleMappings = lifeCycleMappingRows
      .map(mapServiceNowLifeCycleMapping)
      .filter((m): m is NonNullable<typeof m> => m !== null);
    opData.relTypes = Array.from(relTypesMap.values());
    opData.incidents = Array.from(incidentsMap.values());
    opData.changes = Array.from(changesMap.values());
    opData.problems = Array.from(problemsMap.values());
    opData.alerts = Array.from(alertsMap.values());
    opData.discoveryStatuses = Array.from(discoveryStatusesMap.values());
    opData.assets = Array.from(assetsMap.values());
    opData.softwareInstalls = Array.from(softwareInstallsMap.values());
    opData.licenses = Array.from(licensesMap.values());
    opData.knowledgeArticles = Array.from(knowledgeArticlesMap.values());
    opData.locations = Array.from(locationsMap.values());
    opData.subscribers = Array.from(subscribersMap.values());

    const locById = new Map(opData.locations.map((l) => [l.sysId, l]));
    const locByName = new Map(opData.locations.map((l) => [l.name.toLowerCase(), l]));
    const kbCountByCi = new Map<string, number>();
    for (const kb of opData.knowledgeArticles) {
      if (kb.cmdbCiId) kbCountByCi.set(kb.cmdbCiId, (kbCountByCi.get(kb.cmdbCiId) || 0) + 1);
    }
    const subCountByTarget = new Map<string, number>();
    for (const sub of opData.subscribers) {
      if (sub.serviceId) subCountByTarget.set(sub.serviceId, (subCountByTarget.get(sub.serviceId) || 0) + sub.userCountEstimate);
      if (sub.offeringId) subCountByTarget.set(sub.offeringId, (subCountByTarget.get(sub.offeringId) || 0) + sub.userCountEstimate);
    }
    for (const ci of ingestedCis) {
      const locName = String(ci.attributes?.location || '').trim();
      const matchedLoc = locName ? locByName.get(locName.toLowerCase()) : undefined;
      if (matchedLoc) {
        ci.attributes.locationCity = matchedLoc.city || '';
        ci.attributes.locationCountry = matchedLoc.country || '';
        ci.attributes.locationId = matchedLoc.sysId;
      } else if (ci.attributes?.locationId && locById.has(String(ci.attributes.locationId))) {
        const l = locById.get(String(ci.attributes.locationId))!;
        ci.attributes.location = l.name;
        ci.attributes.locationCity = l.city || '';
        ci.attributes.locationCountry = l.country || '';
      }
      const kbCnt = kbCountByCi.get(ci.id);
      if (kbCnt) ci.attributes.knowledgeCount = kbCnt;
      const subCnt = subCountByTarget.get(ci.id);
      if (subCnt) ci.attributes.subscriberUsersCount = subCnt;
    }

    if (opData.relTypes.length > 0) {
      const countsByLabel = new Map<string, number>();
      for (const rel of ingestedRels) {
        const lbl = (rel.label || '').toLowerCase();
        countsByLabel.set(lbl, (countsByLabel.get(lbl) || 0) + 1);
      }
      opData.relTypes = opData.relTypes.map((rt) => ({
        ...rt,
        count: countsByLabel.get(rt.name.toLowerCase()) || 0,
      }));
    } else if (ingestedRels.length > 0) {
      const countsByLabel = new Map<string, number>();
      for (const rel of ingestedRels) {
        const lbl = rel.label || rel.type;
        countsByLabel.set(lbl, (countsByLabel.get(lbl) || 0) + 1);
      }
      opData.relTypes = Array.from(countsByLabel.entries()).map(([name, count], idx) => {
        const parts = name.split('::');
        return {
          sysId: `reltype-${idx}`,
          name,
          parentDescriptor: parts[0] || name,
          childDescriptor: parts[1] || '',
          count,
        };
      });
    }

    opData.liveAggregates = await this.fetchServiceNowLiveAggregates(baseUrl, authHeader);
    this.cis = ingestedCis;
    this.relationships = ingestedRels;
    this.dedupTasks = ingestedDedup;
    this.dataPolicies = ingestedPolicies;
    this.operationalData = opData;

    const derivedHealth = deriveHealthIssuesFromAllSources(this.cis, this.relationships, opData);
    this.healthIssues = derivedHealth;

    const nowMs = Date.now();
    const liveEvents: HistoricalEvent[] = [];
    const pushIfRecent = (evt: Omit<HistoricalEvent, 'timeOffsetMin'>, tsStr?: string) => {
      if (!tsStr) return;
      const ms = Date.parse(tsStr.replace(' ', 'T') + (tsStr.includes('Z') ? '' : 'Z'));
      if (Number.isNaN(ms)) return;
      const offsetMin = Math.round((ms - nowMs) / 60000);
      if (offsetMin >= -120 && offsetMin <= 0) {
        liveEvents.push({ ...evt, timeOffsetMin: offsetMin });
      }
    };
    for (const inc of opData.incidents) {
      pushIfRecent(
        {
          id: `evt-inc-${inc.sysId}`,
          timestamp: inc.openedAt,
          type: 'incident',
          title: `${inc.number}: ${inc.shortDescription}`,
          ciId: inc.cmdbCiId || '',
          ciName: inc.cmdbCiName || 'Unassigned CI',
          severity: inc.isMajorIncident ? 'critical' : 'warning',
          description: `ITSM Incident (${inc.state}, Priority ${inc.priority})`,
        },
        inc.openedAt,
      );
    }
    for (const chg of opData.changes) {
      pushIfRecent(
        {
          id: `evt-chg-${chg.sysId}`,
          timestamp: chg.startDate || '',
          type: 'change_request',
          title: `${chg.number}: ${chg.shortDescription}`,
          ciId: chg.cmdbCiId || '',
          ciName: chg.cmdbCiName || 'Unassigned CI',
          severity: 'info',
          description: `Change Request (${chg.type}, Risk ${chg.risk}, State ${chg.state})`,
        },
        chg.startDate,
      );
    }
    for (const alt of opData.alerts) {
      pushIfRecent(
        {
          id: `evt-alt-${alt.sysId}`,
          timestamp: alt.createdOn,
          type: 'incident',
          title: `${alt.number}: ${alt.description}`,
          ciId: alt.cmdbCiId || '',
          ciName: alt.cmdbCiName || 'Unassigned CI',
          severity: alt.severity.toLowerCase().includes('crit') ? 'critical' : 'warning',
          description: `ITOM Alert (${alt.state}, Source ${alt.source || 'Event Mgmt'})`,
        },
        alt.createdOn,
      );
    }
    this.events = liveEvents.sort((a, b) => a.timeOffsetMin - b.timeOffsetMin);

    const curatedNames = new Set(SERVICENOW_SCAN_CATALOG.map((c) => c.name));
    const ingestedTables = tableResults
      .map((r) => r.tableMeta)
      .filter((t) => {
        const isCore = SERVICENOW_CORE_TABLES.some((c) => c.name === t.name);
        return isCore || discoveredViaScan || curatedNames.has(t.name) || t.recordCount > 0;
      });

    return {
      ingestedTables,
      totalChecked: catalog.length,
      nowTimestamp,
      syncedCisCount: ingestedCis.length,
      syncedRelsCount: ingestedRels.length,
      syncedDedupCount: ingestedDedup.length,
      syncedPoliciesCount: ingestedPolicies.length,
      relTypesCount: opData.relTypes.length,
      issuesCount: this.healthIssues.length,
    };
  }

  async scanPdiForNewTablesAndRelations(
    baseUrl: string,
    authHeader: string,
    syncMode: 'merge' | 'replace',
  ) {
    const previousNames = new Set(
      this.pdiConfig.ingestedTables.filter((t) => t.status === 'synced').map((t) => t.name),
    );
    const catalogMap = new Map<string, TableCatalogEntry>();
    for (const entry of SERVICENOW_SCAN_CATALOG) {
      catalogMap.set(entry.name, entry);
    }

    const notes: string[] = [];
    const knownCountsMap = new Map<string, number>();

    try {
      const ciStatsJson = await this.fetchServiceNowJson(
        `${baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true&sysparm_group_by=sys_class_name`,
        authHeader,
        12000,
      );
      const groups: any[] = Array.isArray(ciStatsJson?.result) ? ciStatsJson.result : [];
      let discoveredClassesCount = 0;
      for (const grp of groups) {
        const count = Number(grp?.stats?.count ?? 0);
        const gb = Array.isArray(grp?.groupby_fields) ? grp.groupby_fields[0] : null;
        const clsName = String(gb?.value || '').trim();
        const clsLabel = String(gb?.display_value || clsName).trim();
        if (!clsName || count <= 0) continue;
        knownCountsMap.set(clsName, count);
        if (!catalogMap.has(clsName)) {
          const mod = inferModuleForTable(clsName);
          catalogMap.set(clsName, {
            name: clsName,
            label: clsLabel || clsName,
            module: mod,
            kind: 'ci',
            csdmVersions: ['csdm4', 'csdm5'],
            csdmStage: 'crawl',
            csdm4Domain: 'Operate',
            csdm5Domain: 'Operate',
          });
          discoveredClassesCount += 1;
        }
      }
      if (groups.length > 0) {
        notes.push(
          `Queried cmdb_ci class distribution (${groups.length} populated CI classes found, ${discoveredClassesCount} added dynamically).`,
        );
      }
    } catch {
      notes.push('cmdb_ci aggregate stats unavailable; falling back to sys_db_object and catalog scan.');
    }

    try {
      const { rows, complete: discoveryComplete } = await fetchAllPages(
        (limit, offset) =>
          `${baseUrl}/api/now/table/sys_db_object?sysparm_query=${encodeURIComponent(TABLE_DISCOVERY_QUERY)}&sysparm_fields=name,label,super_class&sysparm_limit=${limit}&sysparm_offset=${offset}&sysparm_display_value=all`,
        (url) => this.fetchServiceNowJson(url, authHeader, 12000),
        { pageSize: 500, maxRows: TABLE_DISCOVERY_MAX },
      );
      notes.push(
        discoveryComplete
          ? `Table discovery read ${rows.length} sys_db_object row(s), all pages.`
          : `Table discovery stopped at ${rows.length} sys_db_object row(s) (limit ${TABLE_DISCOVERY_MAX}); some tables may be missing.`,
      );
      for (const r of rows) {
        const tblName = snValue(r, 'name') || snDisplay(r, 'name');
        const tblLabel = snDisplay(r, 'label') || tblName;
        if (!tblName || catalogMap.has(tblName)) continue;
        if (
          tblName.includes('_m2m_') ||
          tblName.endsWith('_log') ||
          tblName.endsWith('_history') ||
          tblName.startsWith('cmdb_rel_') ||
          tblName.startsWith('cmdb_metric_')
        ) {
          continue;
        }
        const mod = inferModuleForTable(tblName);
        const kind: TableCatalogEntry['kind'] =
          mod === 'sam'
            ? tblName.includes('license')
              ? 'license'
              : 'sw_install'
            : mod === 'ham'
              ? 'asset'
              : tblName.startsWith('cmdb_ci') || tblName.startsWith('u_cmdb') || tblName.startsWith('sn_cmdb')
                ? 'ci'
                : 'info';
        catalogMap.set(tblName, {
          name: tblName,
          label: tblLabel,
          module: mod,
          kind,
          csdmVersions: ['csdm4', 'csdm5'],
          csdmStage: mod === 'csdm_foundation' ? 'foundation' : 'crawl',
          csdm4Domain: 'Custom / Discovered',
          csdm5Domain: 'Custom / Discovered',
        });
      }
      if (rows.length > 0) {
        notes.push(`Inspected sys_db_object schema dictionary (${rows.length} ServiceNow tables checked).`);
      }
    } catch {
      notes.push('sys_db_object ACL restricted; scanned cmdb_ci classes and curated ServiceNow module catalog.');
    }

    const catalogList = Array.from(catalogMap.values());
    const syncResult = await this.syncCatalogTablesFromPdi(
      baseUrl,
      authHeader,
      syncMode,
      catalogList,
      true,
      knownCountsMap,
    );

    const newlyDiscoveredTables = syncResult.ingestedTables
      .filter((t) => t.status === 'synced' && !previousNames.has(t.name))
      .map((t) => t.name);

    const frameworkDetection = detectCsdmFrameworkFromTables(
      syncResult.ingestedTables,
      this.csdmConfirmation,
    );

    const scanSummary: PdiScanSummary = {
      scannedAt: syncResult.nowTimestamp,
      newlyDiscoveredTables,
      totalTablesChecked: syncResult.totalChecked,
      populatedTablesCount: syncResult.ingestedTables.filter(
        (t) => t.reachability === 'reachable_populated' || t.recordCount > 0,
      ).length,
      emptyReachableTablesCount: syncResult.ingestedTables.filter(
        (t) => t.reachability === 'reachable_empty',
      ).length,
      aclRestrictedTablesCount: syncResult.ingestedTables.filter(
        (t) => t.reachability === 'acl_restricted',
      ).length,
      unavailableTablesCount: syncResult.ingestedTables.filter(
        (t) => t.reachability === 'table_unavailable' || t.reachability === 'error',
      ).length,
      discoveredRelTypesCount: syncResult.relTypesCount,
      newIssuesCount: syncResult.issuesCount,
      notes,
    };

    return { syncResult, scanSummary, frameworkDetection };
  }

  async requestServiceNowOAuthToken(baseUrl: string, params: URLSearchParams) {
    const tokenRes = await fetch(`${baseUrl}/oauth_token.do`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(12000),
    });

    const text = await tokenRes.text();
    if (
      text.toLowerCase().includes('hibernating') ||
      text.toLowerCase().includes('waking up instance') ||
      tokenRes.status === 503
    ) {
      throw Object.assign(
        new Error('ServiceNow PDI instance is currently hibernating. Wake it on developer.servicenow.com and retry.'),
        { statusCode: 503 },
      );
    }

    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Object.assign(
        new Error(`Unexpected non-JSON response from ${baseUrl}/oauth_token.do (HTTP ${tokenRes.status}).`),
        { statusCode: tokenRes.status || 502 },
      );
    }

    if (!tokenRes.ok || !parsed?.access_token) {
      const errDetail = parsed?.error_description || parsed?.error || `HTTP ${tokenRes.status}`;
      throw Object.assign(new Error(`ServiceNow OAuth error: ${errDetail}`), {
        statusCode: tokenRes.status >= 400 ? tokenRes.status : 401,
      });
    }

    return parsed as {
      access_token: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
      scope?: string;
    };
  }

  async finalizePdiConnection(options: {
    baseUrl: string;
    username: string;
    password?: string;
    authHeader: string;
    authMethod: 'oauth' | 'basic';
    oauthGrantType?: 'authorization_code' | 'client_credentials' | 'password';
    clientId?: string;
    clientSecret?: string;
    refreshToken?: string;
    syncMode: 'merge' | 'replace';
  }) {
    const releaseInfo = await this.detectServiceNowRelease(options.baseUrl, options.authHeader);
    const { syncResult, scanSummary, frameworkDetection } = await this.scanPdiForNewTablesAndRelations(
      options.baseUrl,
      options.authHeader,
      options.syncMode,
    );

    this.envAutoConnectBlockedAfterDisconnect = false;
    this.activePdiAuth = {
      baseUrl: options.baseUrl,
      username: options.username,
      authHeader: options.authHeader,
      authMethod: options.authMethod,
      refreshToken: options.refreshToken,
      clientId: options.clientId,
      clientSecret: options.clientSecret,
    };

    this.pdiConfig = {
      instanceUrl: options.baseUrl,
      username: options.username,
      apiToken: '',
      connected: true,
      mode: 'live_pdi',
      authMethod: options.authMethod,
      oauthGrantType: options.oauthGrantType,
      clientId: options.clientId,
      version: releaseInfo.version,
      buildTag: releaseInfo.buildTag || undefined,
      syncMode: options.syncMode,
      lastSyncTimestamp: syncResult.nowTimestamp,
      lastScanSummary: scanSummary,
      frameworkDetection,
      authStatus: 'authorized',
      authError: undefined,
      ingestedTables: syncResult.ingestedTables,
    };

    const safePdiConfig = this.buildSafePdiConfig();

    try {
      const host = new URL(options.baseUrl).host.toLowerCase();
      const matched = (enterpriseDb.getState().servicenow_instances || []).find(
        (inst) => inst.instanceHost.toLowerCase() === host,
      );
      if (matched) {
        const existingCreds = unsealInstanceCredentials(matched.sealedCredentials, matched.customerId) || {};
        const nextCreds: Record<string, string> = { ...existingCreds };
        if (options.username && options.username !== 'OAuth 2.0 User' && options.username !== 'OAuth Client') {
          nextCreds.username = options.username;
          matched.usernameHint = options.username;
        }
        if (options.password) nextCreds.password = options.password;
        if (options.clientId) nextCreds.clientId = options.clientId;
        if (options.clientSecret) nextCreds.clientSecret = options.clientSecret;
        if (options.refreshToken) nextCreds.refreshToken = options.refreshToken;
        if (Object.keys(nextCreds).length > 0) {
          matched.sealedCredentials = sealInstanceCredentials(nextCreds, matched.customerId);
        }
        matched.authMethod =
          options.authMethod === 'basic'
            ? 'basic'
            : options.oauthGrantType === 'password'
              ? 'oauth_password'
              : options.oauthGrantType === 'client_credentials'
                ? 'oauth_client_credentials'
                : matched.authMethod;
        const releaseProfile = detectBrazilReleaseProfile(releaseInfo.version);
        matched.releaseFamily =
          releaseProfile.family === 'Unknown'
            ? releaseInfo.version || matched.releaseFamily
            : releaseProfile.family;
        matched.status = 'connected';
        matched.lastError = null;
        matched.lastScannedAt = syncResult.nowTimestamp;
        matched.updatedAt = new Date().toISOString();
        enterpriseDb.save();

        await enforceRecommendedPolicies({
          customerId: matched.customerId,
          projectId: matched.projectId ?? null,
          instanceId: matched.id,
          baseUrl: options.baseUrl,
          authHeader: options.authHeader,
          triggeredBy: options.username || 'pdi-connect',
        });
        await discoverAndPersistSchemaRegistry({
          customerId: matched.customerId,
          projectId: matched.projectId ?? null,
          instanceId: matched.id,
          baseUrl: options.baseUrl,
          authHeader: options.authHeader,
        });
      }
    } catch {
      // Non-fatal governance & schema discovery
    }

    this.broadcast('PDI_SYNCED', {
      pdiConfig: safePdiConfig,
      cis: this.cis,
      relationships: this.relationships,
      events: this.events,
      dedupTasks: this.dedupTasks,
      dataPolicies: this.dataPolicies,
      healthIssues: this.healthIssues,
      operationalData: this.operationalData,
    });

    const syncedTablesCount = syncResult.ingestedTables.filter((t) => t.status === 'synced').length;
    const message = `Successfully connected to ServiceNow Instance (${options.baseUrl}) via ${
      options.authMethod === 'oauth' ? 'OAuth 2.0' : `Basic Auth ("${options.username}")`
    }. Synchronized ${syncedTablesCount}/${syncResult.ingestedTables.length} CMDB tables (${syncResult.syncedCisCount} CIs, ${syncResult.syncedRelsCount} relationships).`;

    return {
      success: true,
      message,
      version: releaseInfo.version,
      buildTag: releaseInfo.buildTag,
      pdiConfig: safePdiConfig,
      cis: this.cis,
      relationships: this.relationships,
      events: this.events,
      dedupTasks: this.dedupTasks,
      dataPolicies: this.dataPolicies,
      healthIssues: this.healthIssues,
      operationalData: this.operationalData,
    };
  }

  async attemptAutoConnectFromEnv(syncMode: 'merge' | 'replace' = 'replace') {
    if (!isLegacyEnvSecretsEnabled()) {
      const msg =
        'Environment PDI auto-connect is disabled while registered instances exist in PostgreSQL. Connect via a registered customer instance or enter credentials explicitly in PDI Settings.';
      this.pdiConfig = {
        ...this.pdiConfig,
        instanceUrl: '',
        connected: false,
        authStatus: 'missing_secrets',
        authError: msg,
      };
      return {
        success: false,
        message: msg,
        pdiConfig: this.buildSafePdiConfig(),
      };
    }

    this.autoConnectInProgress = true;
    try {
      const env = readServiceNowEnvSecrets();
      if (!env.hasEnvCredentials) {
        this.pdiConfig = {
          ...this.pdiConfig,
          connected: false,
          authStatus: 'missing_secrets',
          authError: `ServiceNow Secrets are not loaded in the server environment (${env.missingEnvKeys.join(', ')}).`,
        };
        return {
          success: false,
          message: this.pdiConfig.authError,
          pdiConfig: this.buildSafePdiConfig(),
        };
      }

      this.pdiConfig = {
        ...this.pdiConfig,
        authStatus: 'authorizing',
        authError: undefined,
      };

      const parsedUrl = normalizeServiceNowOrigin(env.instanceUrl);
      if (env.hasOAuthPasswordGrant) {
        const params = new URLSearchParams({
          grant_type: 'password',
          client_id: env.clientId,
          client_secret: env.clientSecret,
          username: env.username,
          password: env.password,
        });
        const tokenData = await this.requestServiceNowOAuthToken(parsedUrl.origin, params);
        return await this.finalizePdiConnection({
          baseUrl: parsedUrl.origin,
          username: env.username,
          authHeader: `Bearer ${tokenData.access_token}`,
          authMethod: 'oauth',
          oauthGrantType: 'password',
          clientId: env.clientId,
          clientSecret: env.clientSecret,
          refreshToken: tokenData.refresh_token,
          syncMode,
        });
      }

      if (env.hasBasicAuth) {
        const authHeader = `Basic ${Buffer.from(`${env.username}:${env.password}`).toString('base64')}`;
        return await this.finalizePdiConnection({
          baseUrl: parsedUrl.origin,
          username: env.username,
          authHeader,
          authMethod: 'basic',
          syncMode,
        });
      }

      const params = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env.clientId,
        client_secret: env.clientSecret,
      });
      const tokenData = await this.requestServiceNowOAuthToken(parsedUrl.origin, params);
      return await this.finalizePdiConnection({
        baseUrl: parsedUrl.origin,
        username: env.username || 'OAuth Client',
        authHeader: `Bearer ${tokenData.access_token}`,
        authMethod: 'oauth',
        oauthGrantType: 'client_credentials',
        clientId: env.clientId,
        clientSecret: env.clientSecret,
        refreshToken: tokenData.refresh_token,
        syncMode,
      });
    } catch (err: any) {
      const msg = err?.message || 'ServiceNow authorization failed using configured Secrets.';
      this.pdiConfig = {
        ...this.pdiConfig,
        connected: false,
        authStatus: 'auth_failed',
        authError: msg,
      };
      return {
        success: false,
        message: msg,
        pdiConfig: this.buildSafePdiConfig(),
      };
    } finally {
      this.autoConnectInProgress = false;
    }
  }

  async ensureValidPdiAuth(): Promise<ActivePdiAuth> {
    if (!this.activePdiAuth) {
      if (!isLegacyEnvSecretsEnabled() || this.envAutoConnectBlockedAfterDisconnect) {
        throw Object.assign(
          new Error('No ServiceNow instance is connected. Connect a registered instance or enter credentials in PDI Settings.'),
          { statusCode: 401 },
        );
      }
      const autoRes = await this.attemptAutoConnectFromEnv('replace');
      if (autoRes.success && this.activePdiAuth) {
        return this.activePdiAuth;
      }
      throw Object.assign(
        new Error(
          autoRes.message ||
            'ServiceNow PDI authorization is not available. Configure Secrets or authenticate in PDI Settings.',
        ),
        { statusCode: 401 },
      );
    }
    return this.activePdiAuth;
  }

  async refreshOAuthSessionIfPossible(): Promise<boolean> {
    if (
      !this.activePdiAuth ||
      this.activePdiAuth.authMethod !== 'oauth' ||
      !this.activePdiAuth.refreshToken ||
      !this.activePdiAuth.clientId ||
      !this.activePdiAuth.clientSecret
    ) {
      return false;
    }
    try {
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.activePdiAuth.refreshToken,
        client_id: this.activePdiAuth.clientId,
        client_secret: this.activePdiAuth.clientSecret,
      });
      const tokenData = await this.requestServiceNowOAuthToken(this.activePdiAuth.baseUrl, params);
      this.activePdiAuth = {
        ...this.activePdiAuth,
        authHeader: `Bearer ${tokenData.access_token}`,
        refreshToken: tokenData.refresh_token || this.activePdiAuth.refreshToken,
      };
      return true;
    } catch {
      return false;
    }
  }
}
