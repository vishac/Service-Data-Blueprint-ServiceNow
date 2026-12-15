/**
 * Modular Platform Routes (/api/v1):
 * - Multi-Instance ServiceNow Registry & Independent Joint Mining
 * - Unified KPI & Formula Dashboard (Per-Project + Overall Consolidated, RBAC-scoped)
 * - Daily / Weekly / Monthly KPI Trends
 * - Gap Findings & Remediation Workflows (SDLC + ServiceNow ES12 Scripts)
 * - McKinsey / Big-4 Multi-Agent Debate & EU AI Act Human Oversight
 * - GDPR Retention Policies & Brazil/CSDM 4/5/6+ Continuous Learning Feed
 */
import express from 'express';
import { ROLE_PERMISSIONS_MATRIX } from '../types/enterprise.ts';
import type {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm.ts';
import type {
  GdprRetentionPolicyRecord,
  LearningBestPracticeRecord,
  ProjectInstanceScopeRecord,
  ServiceNowInstanceRecord,
} from '../types/platform.ts';
import { computeUnifiedKpiDashboard, filterDashboardByRole } from '../services/kpiCatalog.ts';
import { detectBrazilReleaseProfile } from '../services/brazilCapabilities.ts';
import { computeBlastRadiusFromSnapshot } from './blastRadiusHelper.ts';
import { enterpriseDb, newUuid, type StoredUserRecord } from './database.ts';
import { canAccessProject, requireAuth, requirePermission, type AuthenticatedRequest } from './enterpriseRoutes.ts';
import {
  ensureDefaultSeededInstanceForCustomer,
  isValidServiceNowInstanceUrl,
  mineInstanceLive,
  persistUnifiedScanAndKpiSnapshots,
  queryKpiTrends,
  recordZeroCopyProjectRun,
  resolveInstanceAuthHeader,
  resolveProjectInstanceBinding,
  sanitizeInstanceForClient,
  sealInstanceCredentials,
  testInstanceConnection,
  unsealInstanceCredentials,
} from './multiInstance.ts';
import { upsertScopedTopologyCache, type MinedInstanceSnapshot } from './instanceMinerHelper.ts';
import { cancelProjectScanJob, enqueueProjectScanJob, getProjectScanJob, listProjectScanJobs } from './scanJobQueue.ts';
import { compileProjectScopeFilter, normalizeProjectScopeFilter } from './scopeFilter.ts';
import { enforceRecommendedPolicies } from './policyEnforcer.ts';
import { discoverAndPersistSchemaRegistry } from './schemaDiscovery.ts';
import { createWorkflowFromGap } from './workflowEngine.ts';
import { recordHumanDebateDecision, runMultiAgentDebate } from './multiAgentDebate.ts';
import {
  clampZeroCopyLimit,
  clampZeroCopyOffset,
  fetchZeroCopyBlastRadius,
  fetchZeroCopyTasks,
  normalizeCiSysId,
  previewZeroCopyScopeCounts,
  runStatelessZeroCopyAssessment,
  sanitizeSearchTerm,
  validateZeroCopyCategory,
} from './zeroCopyEngine.ts';

export interface PlatformCmdbProvider {
  getSnapshot: () => {
    cis: ConfigurationItem[];
    relationships: CiRelationship[];
    healthIssues: HealthIssueItem[];
    dedupTasks: DeDuplicationTask[];
    dataPolicies: DataManagerPolicy[];
    operationalData: PdiOperationalData;
    pdiConfig: PdiConfig;
  };
  onInstanceSynced?: (params: {
    instance: ServiceNowInstanceRecord;
    projectId?: string | null;
    snapshot: MinedInstanceSnapshot;
  }) => void | Promise<void>;
  onInstanceDeleted?: (instance: ServiceNowInstanceRecord) => void;
}

const DEFAULT_LEARNING_PRACTICES: Omit<LearningBestPracticeRecord, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'bp-brazil-otto-cmdb',
    csdmVersion: 'brazil_release',
    category: 'ai_governance',
    title: 'ServiceNow Brazil: Otto CMDB AI Agents & CMDB Workspace Consolidation',
    summary:
      'In Brazil, Service Graph Workspace is deprecated and absorbed into CMDB Workspace. ServiceNow Otto embeds CI Summarization, MCP multi-table CMDB Search, Duplicate CI Remediation, Dynamic IRE, SGC Diagnosis, Life Cycle / Ownership / Attestation Managers and the CSDM BA-to-Infra AI Specialist.',
    sourceLabel: 'Now Assist for CMDB Release Notes (ServiceNow Docs)',
    sourceUrl: 'https://www.servicenow.com/docs/r/zurich/release-notes/now-assist-cmdb-rn.html',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-brazil-sict',
    csdmVersion: 'brazil_release',
    category: 'regulatory',
    title: 'Super Intelligence Control Tower (SICT) & EU AI Act / NIST AI RMF',
    summary:
      'Brazil expands AI Control Tower into SICT with unified AI inventory (models, datasets, prompts, hyperscalers), AI Guardian guardrails and EU AI Act / NIST AI RMF compliance scoring alongside Agent Studio deny-by-default MCP/A2A ACLs.',
    sourceLabel: 'Understanding the AI Inventory Data Model (ServiceNow Community)',
    sourceUrl: 'https://www.servicenow.com/community/cmdb-blog/understanding-the-ai-inventory-data-model-in-servicenow-product/ba-p/3546771',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-brazil-service-instance',
    csdmVersion: 'csdm5',
    category: 'csdm_modeling',
    title: 'CSDM 5 Service Instances & Brazil Life Cycle Synchronization',
    summary:
      'Brazil introduces a guided wizard (CSDM > Manage Technology Management Services > Service Instance) and structured Life Cycle migration/sync across Asset, CI and IBI tables. Always scan legacy scripts/flows before enabling PI 2.0 cutover.',
    sourceLabel: 'Bi-directional Legacy Status & Life Cycle Updates (ServiceNow Community)',
    sourceUrl: 'https://www.servicenow.com/community/common-service-data-model-forum/bi-directional-updates-of-legacy-status-fields-and-new-life/m-p/2890700',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-csdm6-forward-compat',
    csdmVersion: 'csdm6_preview',
    category: 'release_delta',
    title: 'Forward Compatibility: CSDM 5 → CSDM 6+ Version-Parameterized Rules',
    summary:
      'Keep relationship mappings (Consumes vs Uses), product models and AI digital asset classes parameterized by release family so future CSDM 6 additions adopt cleanly without breaking operational Event Impact.',
    sourceLabel: 'CSDM 5.0 White Paper & Guidance (ServiceNow Community)',
    sourceUrl: 'https://www.servicenow.com/community/common-service-data-model/csdm-5-finally-get-the-csdm-5-white-paper-here/ta-p/3254967',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-csdm5-official-pdf',
    csdmVersion: 'csdm5',
    category: 'csdm_modeling',
    title: 'CSDM 5.0 Official Architecture White Paper (PDF with Links)',
    summary:
      'Authoritative ServiceNow CSDM 5 white paper by Scott Lemm & Mark Koeten detailing domain traversal, Service Instances, Product Models and AI digital assets.',
    sourceLabel: 'CSDM 5 White Paper PDF (ServiceNow KB)',
    sourceUrl: 'https://www.servicenow.com/community/s/cgfwn76974/attachments/cgfwn76974/common-service-data-model-kb/744/3/CSDM%205%20w%20links.pdf',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-ire-error-guide',
    csdmVersion: 'csdm5',
    category: 'cmdb_hygiene',
    title: 'Decoding IRE Errors & Multi-Source Identification Precedence Rules',
    summary:
      'Operational guide to resolving MISSING_MATCHING_ATTRIBUTES, MULTIPLE_DEPENDENCIES and attribute-level reconciliation precedence with Data Refresh rules.',
    sourceLabel: 'Decoding IRE Errors Practical Guide (ServiceNow Community)',
    sourceUrl: 'https://www.servicenow.com/community/itom-forum/decoding-ire-errors-a-practical-guide-to-cmdb-identification-amp/m-p/3585570',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-ai-cmdb-modeling',
    csdmVersion: 'csdm5',
    category: 'ai_governance',
    title: 'Best Practice for Modeling AI Assets in CMDB (cmdb_ci_function_ai)',
    summary:
      'Architecture guide for classifying externally hosted AI functions vs. internal LLM application services in CSDM 5 without breaking future upgrades.',
    sourceLabel: 'Modeling AI Assets in CMDB Guidance (ServiceNow Community)',
    sourceUrl: 'https://www.servicenow.com/community/cmdb-forum/best-practice-for-modeling-ai-assets-in-cmdb-when-ai-control/m-p/3572029',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-zero-copy-connectors',
    csdmVersion: 'brazil_release',
    category: 'release_delta',
    title: 'ServiceNow Zero Copy Connectors (ZCC) & Snowflake Data Sharing',
    summary:
      'ServiceNow official documentation on Zero Copy Connectors accessing enterprise data warehouses (Snowflake, BigQuery, Redshift) without raw row duplication.',
    sourceLabel: 'Exploring Zero Copy Connectors (ServiceNow Docs)',
    sourceUrl: 'https://www.servicenow.com/docs/r/integrate-applications/exploring-zcc.html',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
  {
    id: 'bp-rest-ratelimiting',
    csdmVersion: 'csdm4',
    category: 'release_delta',
    title: 'ServiceNow Inbound REST API Rate Limiting & 429 Handling',
    summary:
      'Official REST API Explorer documentation on HTTP 429 rate limit responses and reading the Retry-After response header.',
    sourceLabel: 'Inbound REST API Rate Limiting (ServiceNow Docs)',
    sourceUrl: 'https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/inbound-REST-API-rate-limiting.html',
    verifiedStatus: 'verified',
    addedBy: 'system',
  },
];

function ensureLearningSeeded() {
  const state = enterpriseDb.getState();
  const list = (state.learning_best_practices ||= []);
  const ts = new Date().toISOString();
  let changed = false;

  for (const item of DEFAULT_LEARNING_PRACTICES) {
    const existingIdx = list.findIndex((p) => p.id === item.id);
    if (existingIdx >= 0) {
      if (list[existingIdx].sourceUrl !== item.sourceUrl || list[existingIdx].sourceLabel !== item.sourceLabel) {
        list[existingIdx] = {
          ...list[existingIdx],
          title: item.title,
          summary: item.summary,
          sourceLabel: item.sourceLabel,
          sourceUrl: item.sourceUrl,
          category: item.category,
          csdmVersion: item.csdmVersion,
          updatedAt: ts,
        };
        changed = true;
      }
    } else {
      list.push({ ...item, createdAt: ts, updatedAt: ts });
      changed = true;
    }
  }

  if (changed) enterpriseDb.save();
}

function allowedCustomerIdsForUser(user: StoredUserRecord): Set<string> {
  const state = enterpriseDb.getState();
  if (user.role === 'admin') {
    return new Set((state.customers || []).map((c) => c.id));
  }
  const set = new Set<string>();
  for (const c of state.customers || []) {
    if (c.createdBy === user.id) set.add(c.id);
  }
  for (const p of state.projects || []) {
    if (canAccessProject(user, p.id)) set.add(p.customerId);
  }
  return set;
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export function createPlatformRouter(cmdbProvider: PlatformCmdbProvider) {
  const router = express.Router();

  const emptyScopedSnapshot = (): ReturnType<PlatformCmdbProvider['getSnapshot']> => ({
    cis: [],
    relationships: [],
    healthIssues: [],
    dedupTasks: [],
    dataPolicies: [],
    operationalData: {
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
    },
    pdiConfig: {
      instanceUrl: '',
      username: '',
      apiToken: '',
      mode: 'live_pdi',
      connected: false,
      syncMode: 'replace',
      version: 'ServiceNow',
      ingestedTables: [],
    },
  });

  const resolveAuthorizedSnapshot = (params: {
    user: StoredUserRecord;
    allowedCustomers: Set<string>;
    customerId?: string;
    projectId?: string;
    instanceId?: string;
  }): ReturnType<PlatformCmdbProvider['getSnapshot']> => {
    const state = enterpriseDb.getState();
    const runtimeSnap = cmdbProvider.getSnapshot();
    const runtimeUrl = runtimeSnap.pdiConfig?.instanceUrl || '';
    let runtimeHost = '';
    if (runtimeUrl) {
      try {
        runtimeHost = new URL(runtimeUrl).host.toLowerCase();
      } catch {
        runtimeHost = '';
      }
    }

    if (params.projectId) {
      const projectCache = (state.scoped_topology_cache || []).find(
        (c) =>
          c.projectId === params.projectId &&
          params.allowedCustomers.has(c.customerId) &&
          (!params.instanceId || c.instanceId === params.instanceId),
      );
      if (projectCache) {
        return {
          cis: projectCache.cis,
          relationships: projectCache.relationships,
          healthIssues: projectCache.healthIssues,
          dedupTasks: projectCache.dedupTasks,
          dataPolicies: projectCache.dataPolicies,
          operationalData: projectCache.operationalData,
          pdiConfig: projectCache.pdiConfig,
        };
      }

      const projectScope = (state.project_instance_scopes || []).find((s) => s.projectId === params.projectId);
      const isStructuredScope = projectScope?.scopeFilter?.mode === 'structured';
      if (!isStructuredScope) {
        const boundInst = (state.servicenow_instances || []).find(
          (i) =>
            params.allowedCustomers.has(i.customerId) &&
            (!params.customerId || i.customerId === params.customerId) &&
            (!params.instanceId || i.id === params.instanceId) &&
            (i.projectId === params.projectId || projectScope?.instanceId === i.id),
        );
        if (boundInst) {
          const instCache = (state.scoped_topology_cache || []).find(
            (c) => !c.projectId && c.instanceId === boundInst.id && params.allowedCustomers.has(c.customerId),
          );
          if (instCache) {
            return {
              cis: instCache.cis,
              relationships: instCache.relationships,
              healthIssues: instCache.healthIssues,
              dedupTasks: instCache.dedupTasks,
              dataPolicies: instCache.dataPolicies,
              operationalData: instCache.operationalData,
              pdiConfig: instCache.pdiConfig,
            };
          }
          if (
            runtimeSnap.pdiConfig?.connected &&
            runtimeHost &&
            boundInst.instanceHost.toLowerCase() === runtimeHost
          ) {
            return runtimeSnap;
          }
        }
      }

      return emptyScopedSnapshot();
    }

    const runtimeMatchesInstance = Boolean(
      runtimeSnap.pdiConfig?.connected &&
        runtimeHost &&
        (state.servicenow_instances || []).some(
          (i) =>
            params.allowedCustomers.has(i.customerId) &&
            i.instanceHost.toLowerCase() === runtimeHost &&
            (!params.customerId || i.customerId === params.customerId) &&
            (!params.instanceId || i.id === params.instanceId),
        ),
    );
    const adminUnscopedFallback =
      params.user.role === 'admin' &&
      !params.customerId &&
      !params.instanceId &&
      (state.servicenow_instances || []).length === 0 &&
      Boolean(runtimeSnap.pdiConfig?.connected);

    if (runtimeMatchesInstance || adminUnscopedFallback) {
      return runtimeSnap;
    }

    const cacheMatches = (state.scoped_topology_cache || []).filter(
      (c) =>
        params.allowedCustomers.has(c.customerId) &&
        (!params.customerId || c.customerId === params.customerId) &&
        (!params.instanceId || c.instanceId === params.instanceId),
    );
    const fallbackCache = cacheMatches.find((c) => !c.projectId) || cacheMatches[0];
    if (fallbackCache) {
      return {
        cis: fallbackCache.cis,
        relationships: fallbackCache.relationships,
        healthIssues: fallbackCache.healthIssues,
        dedupTasks: fallbackCache.dedupTasks,
        dataPolicies: fallbackCache.dataPolicies,
        operationalData: fallbackCache.operationalData,
        pdiConfig: fallbackCache.pdiConfig,
      };
    }

    return emptyScopedSnapshot();
  };

  // ==========================================================
  // 1. MULTI-INSTANCE SERVICENOW REGISTRY & JOINT MINING
  // ==========================================================
  router.get('/instances', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : '';
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const instances = dedupeById(
      (enterpriseDb.getState().servicenow_instances || [])
        .filter((inst) => allowedCustomers.has(inst.customerId))
        .filter((inst) => (!customerId ? true : inst.customerId === customerId))
        .filter((inst) => (!projectId ? true : !inst.projectId || inst.projectId === projectId)),
    ).map(sanitizeInstanceForClient);

    res.json({ success: true, data: instances });
  });

  router.post('/instances', requireAuth, requirePermission('canConfigureServiceNowInstances'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const b = (req.body || {}) as Record<string, unknown>;
    const customerId = String(b.customerId || '').trim();
    const projectId = b.projectId ? String(b.projectId).trim() : null;
    const name = String(b.name || '').trim();
    const rawUrl = String(b.instanceUrl || '').trim();

    const allowedCustomers = allowedCustomerIdsForUser(user);
    if (!customerId || !allowedCustomers.has(customerId)) {
      res.status(403).json({ success: false, message: 'Invalid or unauthorized customerId.' });
      return;
    }
    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to projectId.' });
      return;
    }
    const urlCheck = isValidServiceNowInstanceUrl(rawUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ success: false, message: urlCheck.error });
      return;
    }

    const secretEnvPrefix = typeof b.secretEnvPrefix === 'string' ? b.secretEnvPrefix.trim() : undefined;
    const credsPayload: Record<string, string> = {};
    for (const k of ['username', 'password', 'clientId', 'clientSecret']) {
      if (typeof b[k] === 'string' && String(b[k]).trim()) {
        credsPayload[k] = String(b[k]).trim();
      }
    }
    const authMethod =
      b.authMethod === 'basic' || b.authMethod === 'oauth_password' || b.authMethod === 'oauth_client_credentials'
        ? b.authMethod
        : credsPayload.username && credsPayload.password && !credsPayload.clientId
          ? 'basic'
          : credsPayload.username && credsPayload.password && credsPayload.clientId
            ? 'oauth_password'
            : 'oauth_client_credentials';

    const sealedCredentials = Object.keys(credsPayload).length > 0 ? sealInstanceCredentials(credsPayload, customerId) : undefined;
    const now = new Date().toISOString();

    const record: ServiceNowInstanceRecord = {
      id: newUuid(),
      customerId,
      projectId,
      name: name || urlCheck.host,
      instanceUrl: urlCheck.baseUrl,
      instanceHost: urlCheck.host,
      environmentType:
        b.environmentType === 'prod' || b.environmentType === 'subprod' || b.environmentType === 'dev' || b.environmentType === 'pdi'
          ? b.environmentType
          : 'subprod',
      authMethod,
      secretEnvPrefix,
      sealedCredentials,
      usernameHint: credsPayload.username || undefined,
      releaseFamily: typeof b.releaseFamily === 'string' && b.releaseFamily.trim() ? b.releaseFamily.trim() : 'Brazil',
      csdmVersion: b.csdmVersion === 'csdm4' ? 'csdm4' : 'csdm5',
      pollSchedule:
        b.pollSchedule === 'daily' || b.pollSchedule === 'weekly' || b.pollSchedule === 'monthly'
          ? b.pollSchedule
          : 'daily',
      gdprPiiMinimization: b.gdprPiiMinimization !== false,
      status: 'registered',
      lastScannedAt: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };

    const state = enterpriseDb.getState();
    (state.servicenow_instances ||= []).unshift(record);
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SERVICENOW_INSTANCE_REGISTERED',
      entityType: 'servicenow_instance',
      entityId: record.id,
      details: { host: record.instanceHost, customerId, projectId, authMethod },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();

    res.status(201).json({ success: true, data: sanitizeInstanceForClient(record) });
  });

  router.patch('/instances/:id', requireAuth, requirePermission('canConfigureServiceNowInstances'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const list = state.servicenow_instances || [];
    const idx = list.findIndex((i) => i.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    const existing = list[idx];
    if (!allowedCustomers.has(existing.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const b = (req.body || {}) as Record<string, unknown>;
    let nextUrl = existing.instanceUrl;
    let nextHost = existing.instanceHost;
    if (typeof b.instanceUrl === 'string' && b.instanceUrl.trim()) {
      const urlCheck = isValidServiceNowInstanceUrl(b.instanceUrl.trim());
      if (!urlCheck.ok) {
        res.status(400).json({ success: false, message: urlCheck.error });
        return;
      }
      nextUrl = urlCheck.baseUrl;
      nextHost = urlCheck.host;
    }

    const nextAuthMethod =
      b.authMethod === 'basic' || b.authMethod === 'oauth_password' || b.authMethod === 'oauth_client_credentials'
        ? b.authMethod
        : existing.authMethod;

    const existingCreds = unsealInstanceCredentials(existing.sealedCredentials, existing.customerId) || {};
    const mergedCreds: Record<string, string> = { ...existingCreds };
    let credsChanged = false;
    for (const k of ['username', 'password', 'clientId', 'clientSecret', 'refreshToken']) {
      if (typeof b[k] === 'string') {
        const val = String(b[k]).trim();
        if (val && !/^•+$/.test(val)) {
          mergedCreds[k] = val;
          credsChanged = true;
        }
      }
    }
    if (nextAuthMethod === 'basic' || (credsChanged && typeof b.refreshToken !== 'string')) {
      delete mergedCreds.refreshToken;
    }

    const sealedCredentials =
      Object.keys(mergedCreds).length > 0 ? sealInstanceCredentials(mergedCreds, existing.customerId) : existing.sealedCredentials;

    const now = new Date().toISOString();
    const updated: ServiceNowInstanceRecord = {
      ...existing,
      name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : existing.name,
      instanceUrl: nextUrl,
      instanceHost: nextHost,
      environmentType:
        b.environmentType === 'prod' || b.environmentType === 'subprod' || b.environmentType === 'dev' || b.environmentType === 'pdi'
          ? b.environmentType
          : existing.environmentType,
      authMethod: nextAuthMethod,
      secretEnvPrefix: typeof b.secretEnvPrefix === 'string' ? b.secretEnvPrefix.trim() || undefined : existing.secretEnvPrefix,
      sealedCredentials,
      usernameHint: mergedCreds.username || existing.usernameHint,
      releaseFamily: typeof b.releaseFamily === 'string' && b.releaseFamily.trim() ? b.releaseFamily.trim() : existing.releaseFamily,
      csdmVersion: b.csdmVersion === 'csdm4' || b.csdmVersion === 'csdm5' ? b.csdmVersion : existing.csdmVersion,
      pollSchedule:
        b.pollSchedule === 'manual' || b.pollSchedule === 'daily' || b.pollSchedule === 'weekly' || b.pollSchedule === 'monthly'
          ? b.pollSchedule
          : existing.pollSchedule,
      gdprPiiMinimization: typeof b.gdprPiiMinimization === 'boolean' ? b.gdprPiiMinimization : existing.gdprPiiMinimization,
      status: 'registered',
      lastError: null,
      updatedAt: now,
    };

    list[idx] = updated;
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SERVICENOW_INSTANCE_UPDATED',
      entityType: 'servicenow_instance',
      entityId: updated.id,
      details: { host: updated.instanceHost, authMethod: updated.authMethod, credsChanged },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();

    res.json({ success: true, data: sanitizeInstanceForClient(updated) });
  });

  router.delete('/instances/:id', requireAuth, requirePermission('canConfigureServiceNowInstances'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const list = state.servicenow_instances || [];
    const idx = list.findIndex((i) => i.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(list[idx].customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    if (Array.isArray(state.scoped_topology_cache)) {
      state.scoped_topology_cache = state.scoped_topology_cache.filter((c) => c.instanceId !== removed.id);
    }
    enterpriseDb.save();
    cmdbProvider.onInstanceDeleted?.(removed);
    res.json({ success: true, removedId: removed.id });
  });

  router.post('/instances/:id/scan', requireAuth, requirePermission('canManageCmdbAndPdi'), async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const inst = (enterpriseDb.getState().servicenow_instances || []).find((i) => i.id === req.params.id);
    if (!inst) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(inst.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const requestedProjectId =
      typeof req.body?.projectId === 'string' && req.body.projectId.trim() ? req.body.projectId.trim() : null;
    if (requestedProjectId && !canAccessProject(user, requestedProjectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    let scopeFilter;
    if (requestedProjectId) {
      const binding = resolveProjectInstanceBinding(requestedProjectId, inst.id);
      if (binding.ok) scopeFilter = binding.scopeFilter;
    }

    const result = await mineInstanceLive({
      instance: inst,
      actorId: user.id,
      projectId: requestedProjectId,
      scopeFilter,
    });
    if (!result.success || !result.dashboard) {
      inst.status = 'error';
      inst.lastError = result.error || 'Instance scan failed.';
      inst.updatedAt = new Date().toISOString();
      enterpriseDb.save();
      res.status(502).json({
        success: false,
        message: result.error || 'Instance scan failed.',
        instance: sanitizeInstanceForClient(inst),
      });
      return;
    }

    if (result.snapshot) {
      await Promise.resolve(
        cmdbProvider.onInstanceSynced?.({
          instance: inst,
          projectId: requestedProjectId,
          snapshot: result.snapshot,
        }),
      ).catch(() => undefined);
    }

    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SERVICENOW_INSTANCE_MINED',
      entityType: 'scan_run',
      entityId: result.scanRun!.id,
      details: { instanceHost: inst.instanceHost, kpisRecorded: result.dashboard.kpis.length, gapsCreated: result.gapsCreated },
      ipAddress: req.ip || '',
    });

    res.json({
      success: true,
      scanRun: result.scanRun,
      gapsCreated: result.gapsCreated,
      dashboard: filterDashboardByRole(result.dashboard, user.role),
    });
  });

  router.post('/instances/:id/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const inst = (enterpriseDb.getState().servicenow_instances || []).find((i) => i.id === req.params.id);
    if (!inst) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(inst.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const b = (req.body || {}) as Record<string, unknown>;
    const requestedProjectId = typeof b.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null;
    if (requestedProjectId && !canAccessProject(user, requestedProjectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const result = await testInstanceConnection({ instance: inst, actorId: user.id });
    const updated = (enterpriseDb.getState().servicenow_instances || []).find((i) => i.id === inst.id) || inst;
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SERVICENOW_INSTANCE_TESTED',
      entityType: 'servicenow_instance',
      entityId: inst.id,
      details: {
        host: inst.instanceHost,
        success: result.success,
        latencyMs: result.latencyMs,
        releaseFamily: result.releaseFamily || null,
        totalCis: result.totalCis ?? null,
        policyActionsCount: result.policyActionsCount ?? 0,
      },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();

    if (!result.success) {
      res.status(502).json({
        success: false,
        message: result.error || 'Connection test failed.',
        latencyMs: result.latencyMs,
        instance: sanitizeInstanceForClient(updated),
      });
      return;
    }

    let mined = false;
    if (b.sync !== false) {
      try {
        const state = enterpriseDb.getState();
        const existingInstCache = (state.scoped_topology_cache || []).find(
          (c) => !c.projectId && c.instanceId === updated.id && c.cis.length > 0,
        );
        const existingProjCache = requestedProjectId
          ? (state.scoped_topology_cache || []).find((c) => c.projectId === requestedProjectId && c.cis.length > 0)
          : undefined;
        const freshMs = 5 * 60 * 1000;
        const instFresh = Boolean(
          !b.forceScan &&
            existingInstCache &&
            Date.now() - Date.parse(existingInstCache.updatedAt || '') < freshMs,
        );
        const projFresh = Boolean(!requestedProjectId || (existingProjCache && instFresh));

        if (instFresh && projFresh && existingInstCache) {
          mined = true;
          await Promise.resolve(
            cmdbProvider.onInstanceSynced?.({
              instance: updated,
              projectId: requestedProjectId,
              snapshot: {
                cis: existingInstCache.cis,
                relationships: existingInstCache.relationships,
                healthIssues: existingInstCache.healthIssues,
                dedupTasks: existingInstCache.dedupTasks,
                dataPolicies: existingInstCache.dataPolicies,
                operationalData: existingInstCache.operationalData,
                events: existingInstCache.events,
                pdiConfig: existingInstCache.pdiConfig,
                scanSummary: existingInstCache.scanSummary || {
                  scannedAt: existingInstCache.updatedAt,
                  totalTablesChecked: existingInstCache.pdiConfig.ingestedTables.length,
                  populatedTablesCount: existingInstCache.pdiConfig.ingestedTables.filter((t) => t.recordCount > 0).length,
                  emptyReachableTablesCount: 0,
                  aclRestrictedTablesCount: 0,
                  unavailableTablesCount: 0,
                  newlyDiscoveredTables: [],
                  discoveredRelTypesCount: 0,
                  newIssuesCount: existingInstCache.healthIssues.length,
                  notes: [],
                },
              },
            }),
          ).catch(() => undefined);
        } else {
          let scopeFilter;
          if (requestedProjectId) {
            const binding = resolveProjectInstanceBinding(requestedProjectId, updated.id);
            if (binding.ok) scopeFilter = binding.scopeFilter;
          }
          const mineRes = await mineInstanceLive({
            instance: updated,
            actorId: user.id,
            projectId: requestedProjectId,
            scopeFilter,
          });
          if (mineRes.success && mineRes.snapshot) {
            mined = true;
            await Promise.resolve(
              cmdbProvider.onInstanceSynced?.({
                instance: updated,
                projectId: requestedProjectId,
                snapshot: mineRes.snapshot,
              }),
            ).catch(() => undefined);
          }
        }
      } catch {
        // Non-fatal: connection check remains connected even if full table mining fails partially
      }
    }

    const latestUpdated = (enterpriseDb.getState().servicenow_instances || []).find((i) => i.id === inst.id) || updated;
    res.json({
      success: true,
      latencyMs: result.latencyMs,
      buildName: result.buildName,
      releaseFamily: result.releaseFamily,
      totalCis: result.totalCis,
      policyActionsCount: result.policyActionsCount ?? 0,
      mined,
      instance: sanitizeInstanceForClient(latestUpdated),
    });
  });

  router.get('/instances/:id/schema-registry', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const inst = (state.servicenow_instances || []).find((i) => i.id === req.params.id);
    if (!inst) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(inst.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const tables = (state.discovered_schema_registry || []).filter(
      (t) => t.instanceId === inst.id && allowedCustomers.has(t.customerId),
    );
    const profiles = (state.schema_telemetry_profiles || [])
      .filter((p) => p.instanceId === inst.id && allowedCustomers.has(p.customerId))
      .slice(0, 60);
    res.json({ success: true, tables, profiles });
  });

  router.get('/instances/:id/policy-logs', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const inst = (state.servicenow_instances || []).find((i) => i.id === req.params.id);
    if (!inst) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(inst.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const logs = (state.policy_enforcement_logs || [])
      .filter((l) => l.instanceId === inst.id && allowedCustomers.has(l.customerId))
      .slice(0, 100);
    res.json({ success: true, logs });
  });

  router.post('/instances/:id/policies/enforce', requireAuth, requirePermission('canManageCmdbAndPdi'), async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const inst = (enterpriseDb.getState().servicenow_instances || []).find((i) => i.id === req.params.id);
    if (!inst) {
      res.status(404).json({ success: false, message: 'ServiceNow instance not found.' });
      return;
    }
    if (!allowedCustomers.has(inst.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const auth = await resolveInstanceAuthHeader(inst);
    if (!auth.ok || !auth.authHeader) {
      res.status(502).json({ success: false, message: auth.error || 'Authentication failed.' });
      return;
    }
    const logs = await enforceRecommendedPolicies({
      customerId: inst.customerId,
      projectId: inst.projectId ?? null,
      instanceId: inst.id,
      baseUrl: inst.instanceUrl,
      authHeader: auth.authHeader,
      triggeredBy: user.id,
    });
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SERVICENOW_POLICIES_ENFORCED',
      entityType: 'servicenow_instance',
      entityId: inst.id,
      details: {
        enabledCount: logs.filter((l) => l.action === 'enabled_on_connect').length,
        alreadyActiveCount: logs.filter((l) => l.action === 'already_active').length,
        blockedCount: logs.filter((l) => l.action.startsWith('blocked_')).length,
      },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();
    res.json({ success: true, logs });
  });

  // ==========================================================
  // 1B. PER-PROJECT INSTANCE BINDING, SCOPE FILTERS & ASYNC SCAN QUEUE
  // ==========================================================
  router.get('/projects/:projectId/instance-scope', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const state = enterpriseDb.getState();
    const project = (state.projects || []).find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }

    const customerInstances = dedupeById(
      (state.servicenow_instances || []).filter((i) => i.customerId === project.customerId),
    ).map(sanitizeInstanceForClient);

    const existingScope = (state.project_instance_scopes || []).find((s) => s.projectId === projectId);
    const defaultInstanceId =
      customerInstances.find((i) => i.projectId === projectId)?.id || customerInstances[0]?.id || '';

    const scope: ProjectInstanceScopeRecord = existingScope || {
      id: '',
      customerId: project.customerId,
      projectId,
      instanceId: defaultInstanceId,
      preferredMode: 'stateless_zero_copy',
      scopeFilter: { mode: 'all' },
      scopeSummaryLabel: 'Whole ServiceNow Instance',
      lastZeroCopySnapshot: null,
      lastCachedBenchmark: null,
      updatedBy: user.id,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };

    const cached = (state.scoped_topology_cache || []).find((c) => c.projectId === projectId);
    const cachedTopologySummary = cached
      ? {
          instanceId: cached.instanceId,
          scopeSummaryLabel: cached.scopeSummaryLabel,
          updatedAt: cached.updatedAt,
          cisCount: cached.cis.length,
          relationshipsCount: cached.relationships.length,
          healthIssuesCount: cached.healthIssues.length,
          scanSummary: cached.scanSummary || null,
        }
      : null;

    res.json({
      success: true,
      scope,
      instances: customerInstances,
      cachedTopologySummary,
      scanJobs: listProjectScanJobs(projectId),
    });
  });

  router.put('/projects/:projectId/instance-scope', requireAuth, requirePermission('canConfigureServiceNowInstances'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const state = enterpriseDb.getState();
    const project = (state.projects || []).find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }

    const b = (req.body || {}) as Record<string, unknown>;
    const requestedInstanceId = String(b.instanceId || '').trim();
    const customerInstances = (state.servicenow_instances || []).filter((i) => i.customerId === project.customerId);
    const targetInst = requestedInstanceId
      ? customerInstances.find((i) => i.id === requestedInstanceId)
      : customerInstances.find((i) => i.projectId === projectId) || customerInstances[0];

    if (requestedInstanceId && !targetInst) {
      const existsElsewhere = (state.servicenow_instances || []).some((i) => i.id === requestedInstanceId);
      res.status(existsElsewhere ? 403 : 400).json({
        success: false,
        message: existsElsewhere
          ? 'Cross-customer ServiceNow instance binding is forbidden.'
          : 'Selected ServiceNow instance does not belong to this project customer.',
      });
      return;
    }

    const normalizedFilter = normalizeProjectScopeFilter((b.scopeFilter as any) || { mode: 'all' });
    const compiled = compileProjectScopeFilter(normalizedFilter);
    const preferredMode = b.preferredMode === 'cached_scan' ? 'cached_scan' : 'stateless_zero_copy';
    const now = new Date().toISOString();

    const list = (state.project_instance_scopes ||= []);
    const idx = list.findIndex((s) => s.projectId === projectId);
    const rec: ProjectInstanceScopeRecord = {
      id: idx >= 0 ? list[idx].id : newUuid(),
      customerId: project.customerId,
      projectId,
      instanceId: targetInst?.id || '',
      preferredMode,
      scopeFilter: normalizedFilter,
      scopeSummaryLabel: compiled.summaryLabel,
      lastZeroCopySnapshot: idx >= 0 ? list[idx].lastZeroCopySnapshot : null,
      lastCachedBenchmark: idx >= 0 ? list[idx].lastCachedBenchmark : null,
      updatedBy: user.id,
      createdAt: idx >= 0 ? list[idx].createdAt : now,
      updatedAt: now,
    };
    const previousScope = idx >= 0 ? list[idx] : undefined;
    if (idx >= 0) list[idx] = rec;
    else list.unshift(rec);

    if (targetInst) {
      if (normalizedFilter.mode === 'all') {
        const instCache = (state.scoped_topology_cache || []).find(
          (c) => !c.projectId && c.instanceId === targetInst.id && c.cis.length > 0,
        );
        if (instCache) {
          upsertScopedTopologyCache({
            customerId: project.customerId,
            projectId,
            instanceId: targetInst.id,
            scopeSummaryLabel: compiled.summaryLabel,
            snapshot: {
              cis: instCache.cis,
              relationships: instCache.relationships,
              healthIssues: instCache.healthIssues,
              dedupTasks: instCache.dedupTasks,
              dataPolicies: instCache.dataPolicies,
              operationalData: instCache.operationalData,
              events: instCache.events,
              pdiConfig: instCache.pdiConfig,
              scanSummary: instCache.scanSummary || {
                scannedAt: instCache.updatedAt,
                totalTablesChecked: instCache.pdiConfig.ingestedTables.length,
                populatedTablesCount: instCache.pdiConfig.ingestedTables.filter((t) => t.recordCount > 0).length,
                emptyReachableTablesCount: 0,
                aclRestrictedTablesCount: 0,
                unavailableTablesCount: 0,
                newlyDiscoveredTables: [],
                discoveredRelTypesCount: 0,
                newIssuesCount: instCache.healthIssues.length,
                notes: [],
              },
            },
            updatedAt: instCache.updatedAt,
          });
        }
      } else if (
        previousScope?.instanceId !== targetInst.id ||
        previousScope?.scopeSummaryLabel !== compiled.summaryLabel
      ) {
        state.scoped_topology_cache = (state.scoped_topology_cache || []).filter(
          (c) => c.projectId !== projectId,
        );
      }
    }

    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'PROJECT_INSTANCE_SCOPE_UPDATED',
      entityType: 'project_instance_scope',
      entityId: rec.id,
      details: {
        projectId,
        instanceId: rec.instanceId,
        preferredMode,
        scopeSummaryLabel: rec.scopeSummaryLabel,
      },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();

    res.json({ success: true, scope: rec });
  });

  router.post('/projects/:projectId/instance-scope/preview', requireAuth, requirePermission('canConfigureServiceNowInstances'), async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const binding = resolveProjectInstanceBinding(projectId, typeof b.instanceId === 'string' ? b.instanceId : undefined);
    if (!binding.ok || !binding.instance) {
      res.status(binding.statusCode || 400).json({ success: false, message: binding.error });
      return;
    }
    const auth = await resolveInstanceAuthHeader(binding.instance);
    if (!auth.ok || !auth.authHeader) {
      res.status(502).json({ success: false, message: auth.error || 'Authentication failed.' });
      return;
    }

    const compiled = b.scopeFilter
      ? compileProjectScopeFilter(b.scopeFilter as any)
      : binding.scopeFilter;

    try {
      const preview = await previewZeroCopyScopeCounts({
        baseUrl: binding.instance.instanceUrl,
        authHeader: auth.authHeader,
        scopeFilter: compiled,
      });
      res.json({ success: true, preview });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to preview ServiceNow scope counts.',
      });
    }
  });

  router.get('/projects/:projectId/topology', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const cached = (enterpriseDb.getState().scoped_topology_cache || []).find((c) => c.projectId === projectId);
    if (!cached) {
      res.json({
        success: true,
        hasCachedTopology: false,
        cis: [],
        relationships: [],
        healthIssues: [],
        dedupTasks: [],
        dataPolicies: [],
        operationalData: {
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
        },
        events: [],
        pdiConfig: null,
        scanSummary: null,
        updatedAt: null,
      });
      return;
    }
    res.json({
      success: true,
      hasCachedTopology: true,
      instanceId: cached.instanceId,
      scopeSummaryLabel: cached.scopeSummaryLabel,
      cis: cached.cis,
      relationships: cached.relationships,
      healthIssues: cached.healthIssues,
      dedupTasks: cached.dedupTasks,
      dataPolicies: cached.dataPolicies,
      operationalData: cached.operationalData,
      events: cached.events,
      pdiConfig: cached.pdiConfig,
      scanSummary: cached.scanSummary || null,
      updatedAt: cached.updatedAt,
    });
  });

  router.post('/projects/:projectId/zero-copy', requireAuth, requirePermission('canManageCmdbAndPdi'), async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const binding = resolveProjectInstanceBinding(projectId, typeof b.instanceId === 'string' ? b.instanceId : undefined);
    if (!binding.ok || !binding.instance || !binding.project) {
      res.status(binding.statusCode || 400).json({ success: false, message: binding.error });
      return;
    }

    const auth = await resolveInstanceAuthHeader(binding.instance);
    if (!auth.ok || !auth.authHeader) {
      res.status(502).json({ success: false, message: auth.error || 'Authentication failed.' });
      return;
    }

    const scopeFilter = b.scopeFilter ? compileProjectScopeFilter(b.scopeFilter as any) : binding.scopeFilter;
    const state = enterpriseDb.getState();
    const tableExceptions = (state.customer_table_exceptions || []).filter(
      (ex) => ex.customerId === binding.project!.customerId && (!ex.projectId || ex.projectId === projectId),
    );

    try {
      const snapshot = await runStatelessZeroCopyAssessment({
        baseUrl: binding.instance.instanceUrl,
        authHeader: auth.authHeader,
        version: binding.instance.releaseFamily || 'Brazil',
        csdmConfirmation: {
          confirmedVersion: binding.instance.csdmVersion,
          confirmedBy: user.fullName,
          confirmedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
        },
        tableExceptions,
        scopeFilter,
      });

      const scanRun = recordZeroCopyProjectRun({
        customerId: binding.project.customerId,
        projectId,
        instanceId: binding.instance.id,
        snapshot,
        scopeSummaryLabel: scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
        actorId: user.id,
      });

      try {
        await discoverAndPersistSchemaRegistry({
          customerId: binding.project.customerId,
          projectId,
          instanceId: binding.instance.id,
          scanRunId: scanRun.id,
          baseUrl: binding.instance.instanceUrl,
          authHeader: auth.authHeader,
        });
      } catch {
        // Non-fatal schema registry update during Zero-Copy run
      }

      enterpriseDb.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'PROJECT_ZERO_COPY_EXECUTED',
        entityType: 'scan_run',
        entityId: scanRun.id,
        details: {
          projectId,
          instanceId: binding.instance.id,
          totalCis: snapshot.kpis.totalCis,
          scope: scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
        },
        ipAddress: req.ip || '',
      });
      enterpriseDb.save();

      res.json(snapshot);
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        mode: 'stateless_zero_copy',
        message: err?.message || 'Failed to execute project Stateless Zero-Copy query.',
      });
    }
  });

  router.get('/projects/:projectId/zero-copy/tasks', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const instId = typeof req.query.instanceId === 'string' ? req.query.instanceId : undefined;
    const binding = resolveProjectInstanceBinding(projectId, instId);
    if (!binding.ok || !binding.instance) {
      res.status(binding.statusCode || 400).json({ success: false, message: binding.error });
      return;
    }
    const auth = await resolveInstanceAuthHeader(binding.instance);
    if (!auth.ok || !auth.authHeader) {
      res.status(502).json({ success: false, message: auth.error || 'Authentication failed.' });
      return;
    }

    try {
      const result = await fetchZeroCopyTasks({
        baseUrl: binding.instance.instanceUrl,
        authHeader: auth.authHeader,
        category: validateZeroCopyCategory(req.query.category),
        limit: clampZeroCopyLimit(req.query.limit, 25, 50),
        offset: clampZeroCopyOffset(req.query.offset),
        search: sanitizeSearchTerm(req.query.search),
        scopeFilter: binding.scopeFilter,
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to query scoped Zero-Copy tasks.',
      });
    }
  });

  router.get('/projects/:projectId/zero-copy/blast-radius/:ciId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId, ciId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const normalized = normalizeCiSysId(ciId);
    if (!normalized) {
      res.status(400).json({ success: false, message: 'Invalid CI identifier. Expected a 32-character ServiceNow sys_id.' });
      return;
    }
    const instId = typeof req.query.instanceId === 'string' ? req.query.instanceId : undefined;
    const binding = resolveProjectInstanceBinding(projectId, instId);
    if (!binding.ok || !binding.instance) {
      res.status(binding.statusCode || 400).json({ success: false, message: binding.error });
      return;
    }
    const auth = await resolveInstanceAuthHeader(binding.instance);
    if (!auth.ok || !auth.authHeader) {
      res.status(502).json({ success: false, message: auth.error || 'Authentication failed.' });
      return;
    }
    try {
      const data = await fetchZeroCopyBlastRadius({
        baseUrl: binding.instance.instanceUrl,
        authHeader: auth.authHeader,
        ciIdOrSysId: normalized,
        customerId: binding.instance.customerId,
      });
      res.json({ success: true, data });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to traverse live Blast Radius in Zero-Copy mode.',
      });
    }
  });

  router.get('/projects/:projectId/blast-radius/:ciId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId, ciId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const cached = (enterpriseDb.getState().scoped_topology_cache || []).find((c) => c.projectId === projectId);
    if (!cached) {
      res.status(404).json({
        success: false,
        message: 'No cached topology snapshot exists for this project yet. Run Scan PDI (Cached) first or use Stateless Zero-Copy Blast Radius.',
      });
      return;
    }
    const analysis = computeBlastRadiusFromSnapshot({
      ciId,
      cis: cached.cis,
      relationships: cached.relationships,
      operationalData: cached.operationalData,
    });
    if (!analysis) {
      res.status(404).json({ success: false, message: 'CI not found in this project topology snapshot.' });
      return;
    }
    res.json({ success: true, data: analysis });
  });

  router.post('/projects/:projectId/scans/jobs', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const jobType =
      b.jobType === 'cached_scan' || b.jobType === 'dual_benchmark' || b.jobType === 'zero_copy'
        ? b.jobType
        : 'cached_scan';
    const result = enqueueProjectScanJob({
      projectId,
      instanceId: typeof b.instanceId === 'string' ? b.instanceId : undefined,
      jobType,
      actorId: user.id,
    });
    if (result.ok === false) {
      res.status(result.statusCode).json({ success: false, message: result.error });
      return;
    }
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'PROJECT_SCAN_JOB_QUEUED',
      entityType: 'scan_job',
      entityId: result.job.id,
      details: { projectId, instanceId: result.job.instanceId, jobType },
      ipAddress: req.ip || '',
    });
    enterpriseDb.save();
    res.status(202).json({ success: true, job: result.job });
  });

  router.get('/projects/:projectId/scans/jobs', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    res.json({ success: true, jobs: listProjectScanJobs(projectId) });
  });

  router.get('/projects/:projectId/scans/jobs/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId, jobId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const job = getProjectScanJob(projectId, jobId);
    if (!job) {
      res.status(404).json({ success: false, message: 'Scan job not found.' });
      return;
    }
    res.json({ success: true, job });
  });

  router.post('/projects/:projectId/scans/jobs/:jobId/cancel', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { projectId, jobId } = req.params;
    if (!canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const job = cancelProjectScanJob(projectId, jobId);
    if (!job) {
      res.status(404).json({ success: false, message: 'Scan job not found.' });
      return;
    }
    res.json({ success: true, job });
  });

  // ==========================================================
  // 2. UNIFIED RBAC KPI & FORMULA DASHBOARD + DAILY/WEEKLY/MONTHLY TRENDS
  // ==========================================================
  router.get('/kpis/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : '';
    const instanceId = typeof req.query.instanceId === 'string' ? req.query.instanceId.trim() : '';
    const csdmVersionParam: CsdmVersion | undefined =
      req.query.csdmVersion === 'csdm4' ? 'csdm4' : req.query.csdmVersion === 'csdm5' ? 'csdm5' : undefined;

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to this project.' });
      return;
    }
    if (customerId && !allowedCustomers.has(customerId)) {
      res.status(403).json({ success: false, message: 'Access denied to this customer.' });
      return;
    }

    const state = enterpriseDb.getState();
    const project = projectId ? (state.projects || []).find((p) => p.id === projectId) : undefined;
    const effectiveCustomerId = customerId || project?.customerId || '';

    const snap = resolveAuthorizedSnapshot({
      user,
      allowedCustomers,
      customerId: effectiveCustomerId || undefined,
      projectId: projectId || undefined,
      instanceId: instanceId || undefined,
    });
    const scopedExceptions = (state.customer_table_exceptions || []).filter((ex) => {
      if (!allowedCustomers.has(ex.customerId)) return false;
      if (effectiveCustomerId && ex.customerId !== effectiveCustomerId) return false;
      if (projectId && ex.projectId && ex.projectId !== projectId) return false;
      return true;
    });

    const fullDashboard = computeUnifiedKpiDashboard({
      cis: snap.cis,
      relationships: snap.relationships,
      healthIssues: snap.healthIssues,
      dedupTasks: snap.dedupTasks,
      dataPolicies: snap.dataPolicies,
      pdiConfig: snap.pdiConfig,
      operationalData: snap.operationalData,
      tableExceptions: scopedExceptions,
      csdmVersion: csdmVersionParam,
    });

    const rbacDashboard = filterDashboardByRole(fullDashboard, user.role);
    const allowedKpiIds = new Set(rbacDashboard.kpis.map((k) => k.id));

    const scopeInstances = dedupeById(
      (state.servicenow_instances || [])
        .filter((i) => allowedCustomers.has(i.customerId))
        .filter((i) => (!effectiveCustomerId ? true : i.customerId === effectiveCustomerId))
        .filter((i) => (!projectId ? true : !i.projectId || i.projectId === projectId)),
    ).map(sanitizeInstanceForClient);

    const recentRuns = (state.scan_runs || [])
      .filter((r) => allowedCustomers.has(r.customerId))
      .filter((r) => (!effectiveCustomerId ? true : r.customerId === effectiveCustomerId))
      .filter((r) => (!projectId ? true : r.projectId === projectId))
      .filter((r) => (!instanceId ? true : r.instanceId === instanceId))
      .slice(0, 15);

    const dailyTrends = queryKpiTrends({
      granularity: 'daily',
      allowedCustomerIds: allowedCustomers,
      customerId: effectiveCustomerId || undefined,
      projectId: projectId || undefined,
      instanceId: instanceId || undefined,
      allowedKpiIds,
    });

    const projectScope = projectId
      ? (state.project_instance_scopes || []).find((s) => s.projectId === projectId)
      : undefined;

    const scopedSchemaTables = (state.discovered_schema_registry || [])
      .filter((t) => allowedCustomers.has(t.customerId))
      .filter((t) => (!effectiveCustomerId ? true : t.customerId === effectiveCustomerId))
      .filter((t) => (!instanceId ? true : t.instanceId === instanceId));
    const scopedPolicyLogs = (state.policy_enforcement_logs || [])
      .filter((l) => allowedCustomers.has(l.customerId))
      .filter((l) => (!effectiveCustomerId ? true : l.customerId === effectiveCustomerId))
      .filter((l) => (!instanceId ? true : l.instanceId === instanceId));

    res.json({
      success: true,
      scope: projectId ? 'project' : 'overall',
      projectId: projectId || null,
      projectName: project?.name || null,
      role: user.role,
      preferredMode: projectScope?.preferredMode || null,
      lastZeroCopySnapshot: projectScope?.lastZeroCopySnapshot || null,
      dashboard: rbacDashboard,
      instances: scopeInstances,
      recentScanRuns: recentRuns,
      dailyTrends,
      schemaSummary: {
        totalDiscoveredTables: scopedSchemaTables.length,
        customTableCount: scopedSchemaTables.filter((t) => t.category === 'custom' || t.isCustomTable).length,
        foundationTableCount: scopedSchemaTables.filter((t) => t.category === 'foundation').length,
        piiFieldsProtected: scopedSchemaTables.reduce((sum, t) => sum + (t.piiFieldCount || 0), 0),
      },
      policySummary: {
        enabledOnConnect: scopedPolicyLogs.filter((l) => l.action === 'enabled_on_connect').length,
        alreadyActive: scopedPolicyLogs.filter((l) => l.action === 'already_active').length,
        blocked: scopedPolicyLogs.filter((l) => l.action.startsWith('blocked_')).length,
        total: scopedPolicyLogs.length,
      },
    });
  });

  router.post('/kpis/snapshot', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const b = (req.body || {}) as Record<string, unknown>;
    const projectId = typeof b.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null;
    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const project = projectId ? (state.projects || []).find((p) => p.id === projectId) : undefined;
    const customerId =
      (typeof b.customerId === 'string' && b.customerId.trim()) ||
      project?.customerId ||
      Array.from(allowedCustomers)[0];

    if (!customerId || !allowedCustomers.has(customerId)) {
      res.status(400).json({ success: false, message: 'No authorized customer found to bind KPI snapshot.' });
      return;
    }

    const snap = resolveAuthorizedSnapshot({
      user,
      allowedCustomers,
      customerId,
      projectId: projectId || undefined,
      instanceId: typeof b.instanceId === 'string' ? b.instanceId : undefined,
    });
    const instance =
      (typeof b.instanceId === 'string' &&
        (state.servicenow_instances || []).find((i) => i.id === b.instanceId && allowedCustomers.has(i.customerId))) ||
      (state.servicenow_instances || []).find(
        (i) => i.customerId === customerId && (!projectId || !i.projectId || i.projectId === projectId),
      ) ||
      ensureDefaultSeededInstanceForCustomer(customerId, projectId, snap.pdiConfig, user.id);

    if (!instance) {
      res.status(400).json({
        success: false,
        message: 'Connect or register a live ServiceNow instance before capturing a KPI snapshot.',
      });
      return;
    }

    const result = persistUnifiedScanAndKpiSnapshots({
      customerId,
      projectId,
      instanceId: instance.id,
      scanMode: 'cached_scan',
      cis: snap.cis,
      relationships: snap.relationships,
      healthIssues: snap.healthIssues,
      dedupTasks: snap.dedupTasks,
      dataPolicies: snap.dataPolicies,
      pdiConfig: snap.pdiConfig,
      operationalData: snap.operationalData,
      actorId: user.id,
    });

    res.status(201).json({
      success: true,
      scanRun: result.scanRun,
      gapsCreated: result.gapsCreated,
      dashboard: filterDashboardByRole(result.dashboard, user.role),
    });
  });

  router.get('/kpis/trends', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const granularity =
      req.query.granularity === 'weekly' ? 'weekly' : req.query.granularity === 'monthly' ? 'monthly' : 'daily';
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : undefined;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    const instanceId = typeof req.query.instanceId === 'string' ? req.query.instanceId.trim() : undefined;

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }
    const snap = resolveAuthorizedSnapshot({
      user,
      allowedCustomers,
      customerId,
      projectId,
      instanceId,
    });
    const rbacKpis = filterDashboardByRole(
      computeUnifiedKpiDashboard({
        cis: snap.cis,
        relationships: snap.relationships,
        healthIssues: snap.healthIssues,
        dedupTasks: snap.dedupTasks,
        pdiConfig: snap.pdiConfig,
        operationalData: snap.operationalData,
      }),
      user.role,
    );
    const allowedKpiIds = new Set(rbacKpis.kpis.map((k) => k.id));

    const points = queryKpiTrends({
      granularity,
      allowedCustomerIds: allowedCustomers,
      customerId,
      projectId,
      instanceId,
      allowedKpiIds,
    });
    res.json({ success: true, granularity, points });
  });

  // ==========================================================
  // 3. GAP FINDINGS & WORKFLOW ENGINE
  // ==========================================================
  router.get('/gaps', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : '';

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const gaps = (enterpriseDb.getState().gap_findings || [])
      .filter((g) => allowedCustomers.has(g.customerId))
      .filter((g) => (!customerId ? true : g.customerId === customerId))
      .filter((g) => (!projectId ? true : !g.projectId || g.projectId === projectId))
      .slice(0, 100);

    res.json({ success: true, data: gaps });
  });

  router.get('/workflows', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const workflows = (enterpriseDb.getState().remediation_workflows || [])
      .filter((w) => allowedCustomers.has(w.customerId))
      .filter((w) => (!projectId ? true : !w.projectId || w.projectId === projectId))
      .slice(0, 100);

    res.json({ success: true, data: workflows });
  });

  router.post('/workflows/from-gap', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canRemediateIre && !perms.canManageSdlc && !perms.canManageCmdbAndPdi) {
      res.status(403).json({ success: false, message: 'Insufficient permissions to create remediation workflows.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const gapId = String(b.gapId || '').trim();
    const projectId = typeof b.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null;
    const targetSystem =
      b.targetSystem === 'servicenow_script' || b.targetSystem === 'servicenow_ire' ? b.targetSystem : 'in_app_sdlc';

    const state = enterpriseDb.getState();
    const gap = (state.gap_findings || []).find((g) => g.id === gapId);
    if (!gap) {
      res.status(404).json({ success: false, message: 'Gap finding not found.' });
      return;
    }
    if (!allowedCustomerIdsForUser(user).has(gap.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied to this customer gap.' });
      return;
    }
    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to target project.' });
      return;
    }

    const created = createWorkflowFromGap({
      gap,
      projectId: projectId || gap.projectId || null,
      targetSystem,
      actorId: user.id,
    });

    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'WORKFLOW_CREATED_FROM_GAP',
      entityType: 'remediation_workflow',
      entityId: created.workflow.id,
      details: { gapCode: gap.gapCode, targetSystem, storyId: created.story?.id || null },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ success: true, ...created });
  });

  router.post('/workflows/:id/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canRemediateIre && !perms.canManageSdlc) {
      res.status(403).json({ success: false, message: 'Insufficient permissions to approve workflows.' });
      return;
    }
    const state = enterpriseDb.getState();
    const idx = (state.remediation_workflows || []).findIndex((w) => w.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ success: false, message: 'Workflow not found.' });
      return;
    }
    const wf = state.remediation_workflows![idx];
    if (!allowedCustomerIdsForUser(user).has(wf.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
    const now = new Date().toISOString();
    state.remediation_workflows![idx] = {
      ...wf,
      status: decision,
      approvedBy: user.id,
      approvedAt: now,
      updatedAt: now,
    };
    enterpriseDb.save();
    res.json({ success: true, workflow: state.remediation_workflows![idx] });
  });

  // ==========================================================
  // 4. MCKINSEY / BIG-4 MULTI-AGENT DEBATE & EU AI ACT OVERSIGHT
  // ==========================================================
  router.get('/debates', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const sessions = (enterpriseDb.getState().ai_debate_sessions || [])
      .filter((s) => allowedCustomers.has(s.customerId))
      .filter((s) => (!projectId ? true : !s.projectId || s.projectId === projectId))
      .slice(0, 30);

    const decisions = (enterpriseDb.getState().ai_human_decisions || []).filter((d) =>
      allowedCustomers.has(d.customerId),
    );

    res.json({ success: true, sessions, humanDecisions: decisions });
  });

  router.post('/debates/run', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canRunAiAdvisor && !perms.canManageCmdbAndPdi) {
      res.status(403).json({ success: false, message: 'Role lacks permission to run multi-agent consulting debates.' });
      return;
    }

    const b = (req.body || {}) as Record<string, unknown>;
    const projectId = typeof b.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null;
    if (projectId && !canAccessProject(user, projectId)) {
      res.status(403).json({ success: false, message: 'Access denied to project.' });
      return;
    }

    const allowedCustomers = allowedCustomerIdsForUser(user);
    const state = enterpriseDb.getState();
    const project = projectId ? (state.projects || []).find((p) => p.id === projectId) : undefined;
    const customerId =
      (typeof b.customerId === 'string' && b.customerId.trim()) ||
      project?.customerId ||
      Array.from(allowedCustomers)[0];

    if (!customerId || !allowedCustomers.has(customerId)) {
      res.status(400).json({ success: false, message: 'No authorized customer available for debate session.' });
      return;
    }

    const snap = resolveAuthorizedSnapshot({
      user,
      allowedCustomers,
      customerId,
      projectId: projectId || undefined,
      instanceId: typeof b.instanceId === 'string' ? b.instanceId : undefined,
    });
    const dashboard = computeUnifiedKpiDashboard({
      cis: snap.cis,
      relationships: snap.relationships,
      healthIssues: snap.healthIssues,
      dedupTasks: snap.dedupTasks,
      dataPolicies: snap.dataPolicies,
      pdiConfig: snap.pdiConfig,
      operationalData: snap.operationalData,
      tableExceptions: (state.customer_table_exceptions || []).filter((e) => e.customerId === customerId),
    });

    const topic =
      (typeof b.topic === 'string' && b.topic.trim()) ||
      `CSDM 4→5→6+ (${dashboard.releaseFamily}) & CMDB Remediation Strategy`;

    const session = await runMultiAgentDebate({
      customerId,
      projectId,
      instanceId: typeof b.instanceId === 'string' ? b.instanceId : null,
      topic,
      dashboard,
      actorId: user.id,
      canUseExternalAi: perms.canRunAiAdvisor,
    });

    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'MULTI_AGENT_DEBATE_RUN',
      entityType: 'ai_debate_session',
      entityId: session.id,
      details: { mode: session.mode, modelId: session.modelId, projectId },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ success: true, session });
  });

  router.post('/debates/:id/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canManageSdlc && !perms.canRemediateIre && !perms.canApproveRequests) {
      res.status(403).json({ success: false, message: 'Insufficient permissions to record EU AI Act oversight decision.' });
      return;
    }
    const session = (enterpriseDb.getState().ai_debate_sessions || []).find((s) => s.id === req.params.id);
    if (!session) {
      res.status(404).json({ success: false, message: 'Debate session not found.' });
      return;
    }
    if (!allowedCustomerIdsForUser(user).has(session.customerId)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    const dec = req.body?.decision;
    if (dec !== 'approved' && dec !== 'rejected' && dec !== 'modified') {
      res.status(400).json({ success: false, message: 'decision must be approved, rejected, or modified.' });
      return;
    }
    const rationale = String(req.body?.rationale || '').trim();
    if (!rationale) {
      res.status(400).json({ success: false, message: 'EU AI Act Art. 14 oversight requires a rationale.' });
      return;
    }
    const rec = recordHumanDebateDecision({
      customerId: session.customerId,
      debateSessionId: session.id,
      decision: dec,
      rationale,
      decidedBy: user.id,
    });
    res.status(201).json({ success: true, decision: rec });
  });

  // ==========================================================
  // 5. GDPR RETENTION & CONTINUOUS LEARNING FEED
  // ==========================================================
  router.get('/compliance/gdpr', requireAuth, (req: AuthenticatedRequest, res) => {
    const allowedCustomers = allowedCustomerIdsForUser(req.authUser!);
    const list = (enterpriseDb.getState().gdpr_retention_policies || []).filter((p) =>
      allowedCustomers.has(p.customerId),
    );
    res.json({ success: true, data: list });
  });

  router.put('/compliance/gdpr', requireAuth, requirePermission('canManageUsers'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const customerId = String(req.body?.customerId || '').trim();
    if (!customerId) {
      res.status(400).json({ success: false, message: 'customerId is required.' });
      return;
    }
    const state = enterpriseDb.getState();
    const policies = (state.gdpr_retention_policies ||= []);
    const now = new Date().toISOString();
    const existingIdx = policies.findIndex((p) => p.customerId === customerId);
    const rec: GdprRetentionPolicyRecord = {
      id: existingIdx >= 0 ? policies[existingIdx].id : newUuid(),
      customerId,
      kpiRetentionDays: Math.min(3650, Math.max(30, Number(req.body?.kpiRetentionDays ?? 730))),
      scanProvenanceRetentionDays: Math.min(3650, Math.max(30, Number(req.body?.scanProvenanceRetentionDays ?? 365))),
      debateLogRetentionDays: Math.min(3650, Math.max(30, Number(req.body?.debateLogRetentionDays ?? 365))),
      pseudonymizeUserIds: req.body?.pseudonymizeUserIds !== false,
      stripFreeTextPii: req.body?.stripFreeTextPii !== false,
      updatedBy: user.id,
      updatedAt: now,
    };
    if (existingIdx >= 0) policies[existingIdx] = rec;
    else policies.unshift(rec);
    enterpriseDb.save();
    res.json({ success: true, data: rec });
  });

  router.get('/learning/best-practices', requireAuth, (req: AuthenticatedRequest, res) => {
    ensureLearningSeeded();
    const user = req.authUser!;
    const allowedCustomers = allowedCustomerIdsForUser(user);
    const snap = resolveAuthorizedSnapshot({ user, allowedCustomers });
    const brazilProfile = detectBrazilReleaseProfile(snap.pdiConfig.version);
    res.json({
      success: true,
      detectedRelease: brazilProfile.family,
      practices: enterpriseDb.getState().learning_best_practices || [],
    });
  });

  router.post('/learning/best-practices', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canManageCmdbAndPdi && user.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Only admins or CMDB consultants can add learning updates.' });
      return;
    }
    ensureLearningSeeded();
    const title = String(req.body?.title || '').trim();
    const summary = String(req.body?.summary || '').trim();
    const sourceLabel = String(req.body?.sourceLabel || '').trim();
    const sourceUrl = String(req.body?.sourceUrl || '').trim();
    if (!title || !summary || !sourceLabel || !/^https:\/\//.test(sourceUrl)) {
      res.status(400).json({
        success: false,
        message: 'title, summary, sourceLabel and an https:// sourceUrl are required (fact-check rule).',
      });
      return;
    }
    const now = new Date().toISOString();
    const rec: LearningBestPracticeRecord = {
      id: newUuid(),
      csdmVersion:
        req.body?.csdmVersion === 'csdm4' ||
        req.body?.csdmVersion === 'csdm5' ||
        req.body?.csdmVersion === 'csdm6_preview' ||
        req.body?.csdmVersion === 'brazil_release'
          ? req.body.csdmVersion
          : 'brazil_release',
      category:
        req.body?.category === 'release_delta' ||
        req.body?.category === 'csdm_modeling' ||
        req.body?.category === 'ai_governance' ||
        req.body?.category === 'cmdb_hygiene' ||
        req.body?.category === 'regulatory'
          ? req.body.category
          : 'release_delta',
      title,
      summary,
      sourceLabel,
      sourceUrl,
      verifiedStatus: user.role === 'admin' ? 'verified' : 'pending_review',
      addedBy: user.id,
      createdAt: now,
      updatedAt: now,
    };
    enterpriseDb.getState().learning_best_practices!.unshift(rec);
    enterpriseDb.save();
    res.status(201).json({ success: true, practice: rec });
  });

  return router;
}
