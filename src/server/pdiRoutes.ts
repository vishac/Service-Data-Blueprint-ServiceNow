import express from 'express';
import crypto from 'crypto';
import {
  CiRelationship,
  ConfigurationItem,
  DataManagerPolicy,
  DeDuplicationTask,
  PdiConfig,
  ServiceNowDependencyHit,
  ServiceNowDependencyScanResult,
} from '../types/csdm.ts';
import {
  ServiceNowRawRecord,
  buildTableSampleRows,
  mapServiceNowCiRecord,
  mapServiceNowDataPolicy,
  mapServiceNowDedupTask,
  mapServiceNowRelationship,
  snDisplay,
  snValue,
} from '../services/pdiMapper.ts';
import { computeCsdmKpis } from '../services/csdmKpis.ts';
import { ROLE_PERMISSIONS_MATRIX } from '../types/enterprise.ts';
import { recordScoreSafely } from './assuranceScores.ts';
import { enterpriseDb } from './database.ts';
import { recordZeroCopyProjectRun } from './multiInstance.ts';
import { executePdiProvisioning, runPdiProvisionPreflight } from './pdiProvisioner.ts';
import {
  PdiRuntimeStore,
  envSecretsUsableFor,
  getAppBaseUrl,
  isLegacyEnvSecretsEnabled,
  normalizeServiceNowOrigin,
  readServiceNowEnvSecrets,
} from './pdiRuntime.ts';
import { getWriteSettingsStore, resolveTenantId } from './serviceNowWriteSettings.ts';
import { createServiceNowWriter, ServiceNowWritesDisabledError } from './serviceNowWriter.ts';
import { verifySessionToken } from './totp.ts';
import {
  buildCachedScanBenchmark,
  clampZeroCopyLimit,
  clampZeroCopyOffset,
  fetchZeroCopyBlastRadius,
  fetchZeroCopyTasks,
  normalizeCiSysId,
  runStatelessZeroCopyAssessment,
  sanitizeSearchTerm,
  validateZeroCopyCategory,
} from './zeroCopyEngine.ts';

export function registerPdiRoutes(app: express.Express, runtime: PdiRuntimeStore): void {
  app.get('/api/v1/pdi/status', (_req, res) => {
    res.json({
      success: true,
      pdiConfig: runtime.buildSafePdiConfig(),
    });
  });

  app.post('/api/v1/pdi/auto-connect', async (_req, res) => {
    const result = await runtime.attemptAutoConnectFromEnv('replace');
    res.status(result.success ? 200 : 400).json(result);
  });

  app.post('/api/v1/pdi/test-connection', async (_req, res) => {
    const started = Date.now();
    if (!runtime.pdiConfig.connected || !runtime.activePdiAuth) {
      res.status(400).json({
        success: false,
        connected: false,
        latencyMs: Date.now() - started,
        message: 'ServiceNow instance is disconnected. Connect using pre-configured credentials first.',
        pdiConfig: runtime.buildSafePdiConfig(),
      });
      return;
    }
    try {
      const statsData = await runtime.fetchServiceNowJson(
        `${runtime.activePdiAuth.baseUrl}/api/now/stats/cmdb_ci?sysparm_count=true`,
        runtime.activePdiAuth.authHeader,
        12000,
      );
      const totalCis = Number(statsData?.result?.stats?.count ?? runtime.cis.length ?? 0);
      res.json({
        success: true,
        connected: true,
        latencyMs: Date.now() - started,
        totalCis: Number.isFinite(totalCis) ? totalCis : runtime.cis.length,
        version: runtime.pdiConfig.version || 'Live',
        message: `Connected to ${runtime.activePdiAuth.baseUrl} (${Date.now() - started} ms).`,
        pdiConfig: runtime.buildSafePdiConfig(),
      });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        connected: false,
        latencyMs: Date.now() - started,
        message: err?.message || 'ServiceNow connection test failed.',
        pdiConfig: runtime.buildSafePdiConfig(),
      });
    }
  });

  app.post('/api/v1/pdi/disconnect', (_req, res) => {
    runtime.disconnect();
    res.json({
      success: true,
      message: 'ServiceNow runtime store disconnected and in-memory caches cleared.',
      pdiConfig: runtime.buildSafePdiConfig(),
    });
  });

  app.get('/api/v1/pdi/oauth/config', (req, res) => {
    const appBaseUrl = getAppBaseUrl(req);
    const redirectUri = `${appBaseUrl}/api/v1/pdi/oauth/callback`;
    const envAllowed = isLegacyEnvSecretsEnabled();
    const env = envAllowed ? readServiceNowEnvSecrets() : null;
    res.json({
      success: true,
      redirectUri,
      isDevPreview: process.env.NODE_ENV !== 'production',
      hasEnvClientId: Boolean(env?.clientId),
      hasEnvClientSecret: Boolean(env?.clientSecret),
      hasEnvUsername: Boolean(env?.username),
      hasEnvPassword: Boolean(env?.password),
      hasEnvCredentials: Boolean(env?.hasEnvCredentials),
      missingEnvKeys: env ? env.missingEnvKeys : [],
    });
  });

  app.post('/api/v1/pdi/oauth/url', (req, res) => {
    try {
      const { instanceUrl, clientId, clientSecret, customRedirectUri } = req.body || {};
      if (!instanceUrl || typeof instanceUrl !== 'string') {
        res.status(400).json({ success: false, message: 'ServiceNow Instance URL is required.' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = normalizeServiceNowOrigin(instanceUrl);
      } catch {
        res.status(400).json({
          success: false,
          message: 'Invalid instance URL. Format should be: https://<instance>.service-now.com',
        });
        return;
      }

      const useEnv = envSecretsUsableFor(parsedUrl);
      const resolvedClientId = (clientId || (useEnv ? process.env.SERVICENOW_CLIENT_ID : '') || '').trim();
      const resolvedClientSecret = (clientSecret || (useEnv ? process.env.SERVICENOW_CLIENT_SECRET : '') || '').trim();
      if (!resolvedClientId || !resolvedClientSecret) {
        res.status(400).json({
          success: false,
          message: 'Both ServiceNow OAuth Client ID and Client Secret are required.',
        });
        return;
      }

      const now = Date.now();
      for (const [key, val] of runtime.pendingOAuthStates.entries()) {
        if (now - val.createdAt > 15 * 60 * 1000) {
          runtime.pendingOAuthStates.delete(key);
        }
      }

      const state = crypto.randomUUID();
      const redirectUri =
        typeof customRedirectUri === 'string' && customRedirectUri.trim()
          ? customRedirectUri.trim()
          : `${getAppBaseUrl(req)}/api/v1/pdi/oauth/callback`;

      runtime.pendingOAuthStates.set(state, {
        baseUrl: parsedUrl.origin,
        clientId: resolvedClientId,
        clientSecret: resolvedClientSecret,
        redirectUri,
        syncMode: 'replace',
        createdAt: now,
      });

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: resolvedClientId,
        redirect_uri: redirectUri,
        state,
      });

      res.json({
        success: true,
        url: `${parsedUrl.origin}/oauth_auth.do?${params.toString()}`,
        redirectUri,
        state,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        message: err?.message || 'Failed to construct ServiceNow OAuth URL.',
      });
    }
  });

  app.post('/api/v1/pdi/oauth/exchange-code', async (req, res) => {
    try {
      const { instanceUrl, clientId, clientSecret, codeOrUrl, redirectUri } = req.body || {};

      if (!instanceUrl || typeof instanceUrl !== 'string') {
        res.status(400).json({ success: false, message: 'ServiceNow Instance URL is required.' });
        return;
      }
      let parsedUrl: URL;
      try {
        parsedUrl = normalizeServiceNowOrigin(instanceUrl);
      } catch (e: any) {
        res.status(400).json({ success: false, message: e?.message || 'Invalid instance URL.' });
        return;
      }
      const useEnv = envSecretsUsableFor(parsedUrl);
      const resolvedClientId = (clientId || (useEnv ? process.env.SERVICENOW_CLIENT_ID : '') || '').trim();
      const resolvedClientSecret = (clientSecret || (useEnv ? process.env.SERVICENOW_CLIENT_SECRET : '') || '').trim();

      if (!resolvedClientId || !resolvedClientSecret) {
        res.status(400).json({
          success: false,
          message: 'Both ServiceNow OAuth Client ID and Client Secret are required.',
        });
        return;
      }

      const raw = String(codeOrUrl || '').trim();
      let code = raw;
      if (raw.includes('code=')) {
        try {
          const parsedRedirect = new URL(raw.startsWith('http') ? raw : `https://dummy.local/?${raw.replace(/^\?/, '')}`);
          code = parsedRedirect.searchParams.get('code') || raw;
        } catch {
          const m = raw.match(/[?&]code=([^&]+)/);
          if (m?.[1]) code = decodeURIComponent(m[1]);
        }
      }

      if (!code) {
        res.status(400).json({
          success: false,
          message: 'Please paste the authorization code or redirected URL containing ?code=...',
        });
        return;
      }

      const resolvedRedirectUri =
        typeof redirectUri === 'string' && redirectUri.trim()
          ? redirectUri.trim()
          : `${getAppBaseUrl(req)}/api/v1/pdi/oauth/callback`;

      const tokenParams = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: resolvedRedirectUri,
        client_id: resolvedClientId,
        client_secret: resolvedClientSecret,
      });

      const tokenData = await runtime.requestServiceNowOAuthToken(parsedUrl.origin, tokenParams);
      const result = await runtime.finalizePdiConnection({
        baseUrl: parsedUrl.origin,
        username: 'OAuth 2.0 User',
        authHeader: `Bearer ${tokenData.access_token}`,
        authMethod: 'oauth',
        oauthGrantType: 'authorization_code',
        clientId: resolvedClientId,
        clientSecret: resolvedClientSecret,
        refreshToken: tokenData.refresh_token,
        syncMode: 'replace',
      });

      res.json(result);
    } catch (err: any) {
      const status = err?.statusCode || 502;
      res.status(status).json({
        success: false,
        message: err?.message || 'Failed to exchange ServiceNow authorization code.',
      });
    }
  });

  const handleServiceNowOAuthCallback = async (req: express.Request, res: express.Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    const oauthErrorDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';

    const sendPopupResponse = (payload: Record<string, unknown>, title: string, bodyText: string) => {
      const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!DOCTYPE html>
<html>
  <head><title>${title}</title></head>
  <body style="background:#020617;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
    <div style="text-align:center;max-width:420px;padding:24px;border:1px solid #1e293b;border-radius:12px;background:#0f172a;">
      <p style="font-size:14px;margin:0 0 12px 0;">${bodyText}</p>
      <script>
        (function() {
          var payload = ${serialized};
          if (window.opener) {
            window.opener.postMessage(payload, '*');
            setTimeout(function() { window.close(); }, 350);
          }
        })();
      </script>
    </div>
  </body>
</html>`);
    };

    if (oauthError) {
      sendPopupResponse(
        {
          type: 'SERVICENOW_OAUTH_ERROR',
          message: oauthErrorDesc || `ServiceNow denied authorization (${oauthError}).`,
        },
        'ServiceNow OAuth Error',
        `Authorization failed: ${oauthErrorDesc || oauthError}. You may close this window.`,
      );
      return;
    }

    const pending = runtime.pendingOAuthStates.get(state);
    if (!code || !state || !pending) {
      sendPopupResponse(
        {
          type: 'SERVICENOW_OAUTH_ERROR',
          message: 'Invalid or expired OAuth state. Please retry connecting from the app.',
        },
        'Invalid OAuth State',
        'Invalid or expired OAuth session. Please close this window and try again.',
      );
      return;
    }

    runtime.pendingOAuthStates.delete(state);

    try {
      const tokenParams = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: pending.clientId,
        client_secret: pending.clientSecret,
      });

      const tokenData = await runtime.requestServiceNowOAuthToken(pending.baseUrl, tokenParams);
      const result = await runtime.finalizePdiConnection({
        baseUrl: pending.baseUrl,
        username: 'OAuth 2.0 User',
        authHeader: `Bearer ${tokenData.access_token}`,
        authMethod: 'oauth',
        oauthGrantType: 'authorization_code',
        clientId: pending.clientId,
        clientSecret: pending.clientSecret,
        refreshToken: tokenData.refresh_token,
        syncMode: pending.syncMode,
      });

      sendPopupResponse(
        {
          type: 'SERVICENOW_OAUTH_SUCCESS',
          result,
        },
        'ServiceNow Connected',
        'Authenticated with ServiceNow OAuth 2.0 and synced CMDB tables. Closing window...',
      );
    } catch (err: any) {
      sendPopupResponse(
        {
          type: 'SERVICENOW_OAUTH_ERROR',
          message: err?.message || 'OAuth token exchange failed.',
        },
        'ServiceNow OAuth Failed',
        `Connection failed: ${(err?.message || 'Token exchange error').replace(/</g, '&lt;')}. You may close this window.`,
      );
    }
  };

  app.get(['/api/v1/pdi/oauth/callback', '/api/v1/pdi/oauth/callback/'], handleServiceNowOAuthCallback);

  app.post('/api/v1/pdi/oauth/token', async (req, res) => {
    try {
      const {
        instanceUrl,
        clientId,
        clientSecret,
        grantType = 'client_credentials',
        username = '',
        password = '',
      } = req.body || {};

      if (!instanceUrl || typeof instanceUrl !== 'string') {
        res.status(400).json({ success: false, message: 'ServiceNow Instance URL is required.' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = normalizeServiceNowOrigin(instanceUrl);
      } catch {
        res.status(400).json({
          success: false,
          message: 'Invalid instance URL. Format should be: https://<instance>.service-now.com',
        });
        return;
      }

      const env = envSecretsUsableFor(parsedUrl)
        ? readServiceNowEnvSecrets()
        : { clientId: '', clientSecret: '', username: '', password: '' };
      const resolvedClientId = (clientId || env.clientId || '').trim();
      const resolvedClientSecret = (clientSecret || env.clientSecret || '').trim();
      if (!resolvedClientId || !resolvedClientSecret) {
        res.status(400).json({
          success: false,
          message: 'Both ServiceNow OAuth Client ID and Client Secret are required.',
        });
        return;
      }

      const params = new URLSearchParams({
        client_id: resolvedClientId,
        client_secret: resolvedClientSecret,
      });

      const resolvedUsername = (username || env.username || '').trim();
      const resolvedPassword = password || env.password || '';

      if (grantType === 'password') {
        if (!resolvedUsername || !resolvedPassword) {
          res.status(400).json({
            success: false,
            message: 'Username and Password are required for OAuth Password Grant.',
          });
          return;
        }
        params.set('grant_type', 'password');
        params.set('username', resolvedUsername);
        params.set('password', resolvedPassword);
      } else {
        params.set('grant_type', 'client_credentials');
      }

      const tokenData = await runtime.requestServiceNowOAuthToken(parsedUrl.origin, params);
      const result = await runtime.finalizePdiConnection({
        baseUrl: parsedUrl.origin,
        username: resolvedUsername || 'OAuth Client',
        password: resolvedPassword || undefined,
        authHeader: `Bearer ${tokenData.access_token}`,
        authMethod: 'oauth',
        oauthGrantType: grantType === 'password' ? 'password' : 'client_credentials',
        clientId: resolvedClientId,
        clientSecret: resolvedClientSecret,
        refreshToken: tokenData.refresh_token,
        syncMode: 'replace',
      });

      res.json(result);
    } catch (err: any) {
      const status = err?.statusCode || 502;
      res.status(status).json({
        success: false,
        message: err?.message || 'ServiceNow OAuth token authentication failed.',
      });
    }
  });

  app.post('/api/v1/pdi/connect', async (req, res) => {
    try {
      const { instanceUrl, username, apiToken } = req.body || {};
      if (!instanceUrl || typeof instanceUrl !== 'string') {
        res.status(400).json({ success: false, message: 'ServiceNow Instance URL is required.' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = normalizeServiceNowOrigin(instanceUrl);
      } catch {
        res.status(400).json({
          success: false,
          message: 'Invalid instance URL. Format should be: https://<instance>.service-now.com',
        });
        return;
      }

      const env = envSecretsUsableFor(parsedUrl)
        ? readServiceNowEnvSecrets()
        : { username: '', password: '' };
      const resolvedUsername = (username || env.username || '').trim();
      const resolvedToken = apiToken && !/^•+$/.test(apiToken) ? apiToken : env.password;

      if (!resolvedUsername || !resolvedToken) {
        res.status(400).json({
          success: false,
          message: 'Please enter a valid ServiceNow username and password / API token.',
        });
        return;
      }

      const authHeader = `Basic ${Buffer.from(`${resolvedUsername}:${resolvedToken}`).toString('base64')}`;
      const result = await runtime.finalizePdiConnection({
        baseUrl: parsedUrl.origin,
        username: resolvedUsername,
        password: resolvedToken,
        authHeader,
        authMethod: 'basic',
        syncMode: 'replace',
      });

      res.json(result);
    } catch (err: any) {
      const status = err?.statusCode || 502;
      res.status(status).json({
        success: false,
        message: err?.message || 'Failed to connect to ServiceNow instance.',
      });
    }
  });

  app.post('/api/v1/pdi/sync', async (req, res) => {
    try {
      let auth = await runtime.ensureValidPdiAuth();
      const syncMode: 'merge' | 'replace' = 'replace';
      let scanOutcome;
      try {
        scanOutcome = await runtime.scanPdiForNewTablesAndRelations(auth.baseUrl, auth.authHeader, syncMode);
      } catch (err: any) {
        if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
          auth = await runtime.ensureValidPdiAuth();
          scanOutcome = await runtime.scanPdiForNewTablesAndRelations(auth.baseUrl, auth.authHeader, syncMode);
        } else {
          throw err;
        }
      }

      const { syncResult, scanSummary, frameworkDetection } = scanOutcome;

      runtime.pdiConfig = {
        ...runtime.pdiConfig,
        syncMode,
        lastSyncTimestamp: syncResult.nowTimestamp,
        lastScanSummary: scanSummary,
        frameworkDetection,
        ingestedTables: syncResult.ingestedTables,
      };

      const safePdiConfig: PdiConfig = runtime.buildSafePdiConfig();
      const scoreRecord = recordScoreSafely(
        'sync',
        {
          cis: runtime.cis,
          relationships: runtime.relationships,
          operationalData: runtime.operationalData,
          pdiConfig: safePdiConfig,
        },
        (req as any).authUser?.id,
      );

      runtime.emitBroadcast('PDI_SYNCED', {
        pdiConfig: safePdiConfig,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
      });

      res.json({
        success: true,
        pdiConfig: safePdiConfig,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
        scoreRecord,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to synchronize ServiceNow tables.',
      });
    }
  });

  app.post('/api/v1/pdi/scan', async (req, res) => {
    try {
      const startedAt = Date.now();
      const meter = { apiCallsCount: 0, bytesTransferred: 0, rowsTransferred: 0 };
      let auth = await runtime.ensureValidPdiAuth();
      const syncMode: 'merge' | 'replace' = 'replace';
      const scanOutcome = await runtime.scanMeterStorage.run(meter, async () => {
        try {
          return await runtime.scanPdiForNewTablesAndRelations(auth.baseUrl, auth.authHeader, syncMode);
        } catch (err: any) {
          if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
            auth = await runtime.ensureValidPdiAuth();
            return await runtime.scanPdiForNewTablesAndRelations(auth.baseUrl, auth.authHeader, syncMode);
          }
          throw err;
        }
      });

      const durationMs = Date.now() - startedAt;
      const { syncResult, scanSummary, frameworkDetection } = scanOutcome;

      runtime.pdiConfig = {
        ...runtime.pdiConfig,
        syncMode,
        lastSyncTimestamp: syncResult.nowTimestamp,
        lastScanSummary: scanSummary,
        ingestedTables: syncResult.ingestedTables,
        frameworkDetection,
      };

      const safePdiConfig: PdiConfig = runtime.buildSafePdiConfig();
      const tableExceptions = enterpriseDb.getState().customer_table_exceptions || [];
      const kpiSnap = computeCsdmKpis({
        cis: runtime.cis,
        relationships: runtime.relationships,
        healthIssues: runtime.healthIssues,
        dedupTasks: runtime.dedupTasks,
        pdiConfig: safePdiConfig,
        operationalData: runtime.operationalData,
        tableExceptions,
      });

      const cachedInMemoryRows =
        runtime.cis.length +
        runtime.relationships.length +
        runtime.dedupTasks.length +
        runtime.operationalData.incidents.length +
        runtime.operationalData.changes.length +
        runtime.operationalData.problems.length +
        runtime.operationalData.alerts.length +
        runtime.operationalData.assets.length +
        runtime.operationalData.softwareInstalls.length +
        runtime.operationalData.licenses.length +
        (runtime.operationalData.knowledgeArticles?.length || 0) +
        (runtime.operationalData.locations?.length || 0) +
        (runtime.operationalData.subscribers?.length || 0);

      const benchmark = buildCachedScanBenchmark({
        durationMs,
        apiCallsCount: meter.apiCallsCount,
        rowsTransferred: meter.rowsTransferred,
        approxPayloadKb: Math.round((meter.bytesTransferred / 1024) * 10) / 10,
        cachedInMemoryRows,
        cisCount: kpiSnap.totalCis,
        relationshipsCount: kpiSnap.totalRelationships,
        completenessPercent: kpiSnap.completenessPercent,
        missingOwnerCount: runtime.cis.filter((c) => !c.owner || c.owner.trim() === '').length,
        staleOver90dCount: kpiSnap.staleCount,
        openDedupTasksCount: kpiSnap.openDedupCount,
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
      runtime.pdiConfig = {
        ...runtime.pdiConfig,
        lastScanSummary: scanSummary,
      };
      const safePdiWithBenchmark = runtime.buildSafePdiConfig();

      const scoreRecord = recordScoreSafely(
        'scan',
        {
          cis: runtime.cis,
          relationships: runtime.relationships,
          operationalData: runtime.operationalData,
          pdiConfig: safePdiWithBenchmark,
        },
        (req as any).authUser?.id,
      );

      runtime.emitBroadcast('PDI_SYNCED', {
        pdiConfig: safePdiWithBenchmark,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
      });

      res.json({
        success: true,
        message: `Scan complete in ${durationMs} ms: checked ${scanSummary.totalTablesChecked} ServiceNow tables — ${scanSummary.populatedTablesCount} populated, ${scanSummary.emptyReachableTablesCount || 0} empty, ${scanSummary.aclRestrictedTablesCount || 0} ACL restricted, ${scanSummary.unavailableTablesCount || 0} unavailable. Detected ${frameworkDetection.detectedVersion.toUpperCase()} (${frameworkDetection.csdm5IndicatorsFound.length} CSDM 5 indicator tables).`,
        scanSummary,
        benchmark,
        pdiConfig: safePdiWithBenchmark,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
        scoreRecord,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to scan ServiceNow PDI for new tables and relations.',
      });
    }
  });

  // Stateless Zero-Copy Mode — Live ServiceNow Aggregate Queries (0 cached CI/rel rows)
  app.post('/api/v1/pdi/zero-copy', async (req, res) => {
    try {
      let auth = await runtime.ensureValidPdiAuth();
      const execAssessment = async () => {
        const version =
          runtime.pdiConfig.version || (await runtime.detectServiceNowRelease(auth.baseUrl, auth.authHeader)).version;
        return runStatelessZeroCopyAssessment({
          baseUrl: auth.baseUrl,
          authHeader: auth.authHeader,
          version,
          buildTag: runtime.pdiConfig.buildTag,
          csdmConfirmation: runtime.csdmConfirmation,
          tableExceptions: enterpriseDb.getState().customer_table_exceptions || [],
        });
      };

      let result;
      try {
        result = await execAssessment();
      } catch (err: any) {
        if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
          auth = await runtime.ensureValidPdiAuth();
          result = await execAssessment();
        } else {
          throw err;
        }
      }

      try {
        const state = enterpriseDb.getState();
        const host = new URL(auth.baseUrl).host.toLowerCase();
        const reqProjectId = typeof (req.body as any)?.projectId === 'string' ? (req.body as any).projectId.trim() : '';
        const tokenHeader = String(req.headers.authorization || '');
        const tokenActor =
          (req as any).authUser?.id ||
          (tokenHeader.startsWith('Bearer ') ? verifySessionToken(tokenHeader.slice(7).trim())?.sub : undefined) ||
          'system';

        const scope = reqProjectId
          ? (state.project_instance_scopes || []).find((s) => s.projectId === reqProjectId)
          : (state.project_instance_scopes || []).find((s) => {
              const inst = (state.servicenow_instances || []).find((i) => i.id === s.instanceId);
              return inst?.instanceHost === host;
            });

        const matchedInstance =
          (scope ? (state.servicenow_instances || []).find((i) => i.id === scope.instanceId) : undefined) ||
          (state.servicenow_instances || []).find((i) => i.instanceHost === host && (!reqProjectId || i.projectId === reqProjectId)) ||
          (state.servicenow_instances || []).find((i) => i.instanceHost === host);

        const targetProjectId = reqProjectId || scope?.projectId || matchedInstance?.projectId || '';
        const targetProject = targetProjectId ? (state.projects || []).find((p) => p.id === targetProjectId) : undefined;
        if (matchedInstance && targetProject) {
          recordZeroCopyProjectRun({
            customerId: targetProject.customerId,
            projectId: targetProject.id,
            instanceId: matchedInstance.id,
            snapshot: result,
            scopeSummaryLabel: scope?.scopeSummaryLabel || 'Whole ServiceNow Instance',
            actorId: tokenActor,
          });
        }
      } catch {
        // Non-fatal: live Zero-Copy telemetry still returns cleanly
      }

      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        mode: 'stateless_zero_copy',
        message: err?.message || 'Failed to execute Stateless Zero-Copy ServiceNow assessment.',
      });
    }
  });

  app.get('/api/v1/pdi/zero-copy/tasks', async (req, res) => {
    try {
      let auth = await runtime.ensureValidPdiAuth();
      const category = validateZeroCopyCategory(req.query.category);
      const limit = clampZeroCopyLimit(req.query.limit, 25, 50);
      const offset = clampZeroCopyOffset(req.query.offset);
      const search = sanitizeSearchTerm(req.query.search);

      const execTasks = () =>
        fetchZeroCopyTasks({
          baseUrl: auth.baseUrl,
          authHeader: auth.authHeader,
          category,
          limit,
          offset,
          search,
        });

      let result;
      try {
        result = await execTasks();
      } catch (err: any) {
        if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
          auth = await runtime.ensureValidPdiAuth();
          result = await execTasks();
        } else {
          throw err;
        }
      }

      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to query live ServiceNow tasks in Zero-Copy mode.',
      });
    }
  });

  app.get('/api/v1/pdi/zero-copy/blast-radius/:ciId', async (req, res) => {
    try {
      const normalized = normalizeCiSysId(req.params.ciId);
      if (!normalized) {
        res.status(400).json({
          success: false,
          message: 'Invalid CI identifier. Expected a 32-character ServiceNow sys_id.',
        });
        return;
      }

      let auth = await runtime.ensureValidPdiAuth();
      const execBlast = () =>
        fetchZeroCopyBlastRadius({
          baseUrl: auth.baseUrl,
          authHeader: auth.authHeader,
          ciIdOrSysId: normalized,
        });

      let data;
      try {
        data = await execBlast();
      } catch (err: any) {
        if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
          auth = await runtime.ensureValidPdiAuth();
          data = await execBlast();
        } else {
          throw err;
        }
      }

      res.json({ success: true, data });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to traverse live Blast Radius in Zero-Copy mode.',
      });
    }
  });

  app.post('/api/v1/pdi/confirm-framework', (req, res) => {
    const version = req.body?.version === 'csdm4' ? 'csdm4' : req.body?.version === 'csdm5' ? 'csdm5' : null;
    if (!version) {
      res.status(400).json({ success: false, message: 'Specify version as "csdm4" or "csdm5".' });
      return;
    }
    const confirmedBy = String(req.body?.confirmedBy || 'Governance Operator').trim();
    runtime.csdmConfirmation = {
      confirmedVersion: version,
      confirmedBy,
      confirmedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    const safePdiConfig = runtime.buildSafePdiConfig();
    runtime.pdiConfig = {
      ...runtime.pdiConfig,
      frameworkDetection: safePdiConfig.frameworkDetection,
    };

    runtime.emitBroadcast('PDI_SYNCED', {
      pdiConfig: safePdiConfig,
    });

    res.json({
      success: true,
      message: `Confirmed ${version === 'csdm5' ? 'CSDM 5.0' : 'CSDM 4.0'} as the active evaluation framework.`,
      pdiConfig: safePdiConfig,
    });
  });

  app.post('/api/v1/pdi/provision-preview', async (req, res) => {
    try {
      const authHdr = req.headers.authorization || '';
      if (authHdr.startsWith('Bearer ')) {
        const tokenPayload = verifySessionToken(authHdr.slice(7).trim());
        const user = tokenPayload
          ? enterpriseDb.getState().users.find((u) => u.id === tokenPayload.sub)
          : undefined;
        if (!user || !ROLE_PERMISSIONS_MATRIX[user.role]?.canProvisionPdi) {
          res.status(403).json({
            success: false,
            message: 'Access denied: only System Administrators can preview or upload data to ServiceNow PDI.',
          });
          return;
        }
      }

      const auth = await runtime.ensureValidPdiAuth();
      const serviceKeys = Array.isArray(req.body?.serviceKeys)
        ? req.body.serviceKeys.map(String)
        : undefined;
      const scope = req.body?.scope === 'target_7' ? 'target_7' : 'all';
      const preview = await runPdiProvisionPreflight(auth.baseUrl, auth.authHeader, serviceKeys, scope);
      res.json({ success: true, preview });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to run PDI upload preflight preview.',
      });
    }
  });

  app.post('/api/v1/pdi/provision-execute', async (req, res) => {
    try {
      const authHdr = req.headers.authorization || '';
      if (authHdr.startsWith('Bearer ')) {
        const tokenPayload = verifySessionToken(authHdr.slice(7).trim());
        const user = tokenPayload
          ? enterpriseDb.getState().users.find((u) => u.id === tokenPayload.sub)
          : undefined;
        if (!user || !ROLE_PERMISSIONS_MATRIX[user.role]?.canProvisionPdi) {
          res.status(403).json({
            success: false,
            message: 'Access denied: only System Administrators can upload data to ServiceNow PDI.',
          });
          return;
        }
      }

      let auth = await runtime.ensureValidPdiAuth();
      const serviceKeys = Array.isArray(req.body?.serviceKeys)
        ? req.body.serviceKeys.map(String)
        : undefined;
      const scope = req.body?.scope === 'target_7' ? 'target_7' : 'all';
      const dryRun = req.body?.dryRun === true;
      const tenantId = resolveTenantId(req);
      const makeWriter = () =>
        createServiceNowWriter({
          baseUrl: auth.baseUrl,
          authHeader: auth.authHeader,
          dryRun,
          getSettings: () => getWriteSettingsStore().get(tenantId),
        });

      let provisionResult;
      try {
        provisionResult = await executePdiProvisioning(auth.baseUrl, auth.authHeader, serviceKeys, scope, { writer: makeWriter() });
      } catch (err: any) {
        if (err?.statusCode === 401 && (await runtime.refreshOAuthSessionIfPossible())) {
          auth = await runtime.ensureValidPdiAuth();
          provisionResult = await executePdiProvisioning(auth.baseUrl, auth.authHeader, serviceKeys, scope, { writer: makeWriter() });
        } else {
          throw err;
        }
      }

      if (dryRun) {
        res.json({
          success: true,
          dryRun: true,
          message: `Dry run: ${provisionResult.createdCount} records would be created and ${provisionResult.reusedCount} matched existing ones (${provisionResult.writeLog.ireCalls} IRE /query calls, ${provisionResult.writeLog.tableApiWrites} Table API writes counted, none sent).`,
          provisionResult,
        });
        return;
      }

      const scanOutcome = await runtime.scanPdiForNewTablesAndRelations(auth.baseUrl, auth.authHeader, 'replace');
      const { syncResult, scanSummary, frameworkDetection } = scanOutcome;

      runtime.pdiConfig = {
        ...runtime.pdiConfig,
        syncMode: 'replace',
        lastSyncTimestamp: syncResult.nowTimestamp,
        lastScanSummary: scanSummary,
        ingestedTables: syncResult.ingestedTables,
        frameworkDetection,
      };

      const safePdiConfig: PdiConfig = runtime.buildSafePdiConfig();

      runtime.emitBroadcast('PDI_SYNCED', {
        pdiConfig: safePdiConfig,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
      });

      res.json({
        success: true,
        message: `Provisioned ${provisionResult.servicesProvisioned.length} E2E services into ServiceNow PDI (${provisionResult.createdCount} created, ${provisionResult.reusedCount} reused, ${provisionResult.skippedCount} skipped) and completed live re-scan (${runtime.cis.length} CIs, ${runtime.relationships.length} relationships).`,
        provisionResult,
        scanSummary,
        pdiConfig: safePdiConfig,
        cis: runtime.cis,
        relationships: runtime.relationships,
        events: runtime.events,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        healthIssues: runtime.healthIssues,
        operationalData: runtime.operationalData,
      });
    } catch (err: any) {
      if (err instanceof ServiceNowWritesDisabledError) {
        res.status(423).json({
          success: false,
          code: err.code,
          message: `${err.message} The run stopped; records written before the switch stay in ServiceNow.`,
        });
        return;
      }
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Failed to upload E2E services into ServiceNow PDI.',
      });
    }
  });

  app.post('/api/v1/pdi/scan-dependencies', async (_req, res) => {
    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
    if (!runtime.pdiConfig.connected || !runtime.activePdiAuth) {
      const disconnectedResult: ServiceNowDependencyScanResult = {
        scannedAt: nowIso,
        instanceUrl: runtime.pdiConfig.instanceUrl,
        mode: 'disconnected',
        summaryNote: 'ServiceNow PDI is not currently connected. Connect and sync your PDI to run live script/flow/report dependency probing.',
        tablesProbed: [],
        hits: [],
        lifeCycleTablesCheck: [],
      };
      res.json({ success: true, scan: disconnectedResult });
      return;
    }

    const searchTerms = [
      'Consumes::Consumed by',
      'Uses::Used by',
      'install_status',
      'operational_status',
      'cmdb_ci_service_technical',
      'cmdb_ci_business_app',
      'business_process',
    ];

    const probeTargets: Array<{
      tableName: ServiceNowDependencyHit['sourceTable'];
      label: string;
      textField: string;
      extraField: string;
    }> = [
      { tableName: 'sys_script', label: 'Business Rules', textField: 'script', extraField: 'collection' },
      { tableName: 'sys_script_include', label: 'Script Includes', textField: 'script', extraField: 'api_name' },
      { tableName: 'sys_script_client', label: 'Client Scripts', textField: 'script', extraField: 'table' },
      { tableName: 'sys_ui_policy', label: 'UI Policies', textField: 'short_description', extraField: 'table' },
      { tableName: 'sys_hub_flow', label: 'Flow Designer Flows', textField: 'description', extraField: 'internal_name' },
      { tableName: 'sys_transform_map', label: 'Transform Maps', textField: 'script', extraField: 'target_table' },
      { tableName: 'sys_report', label: 'Reports', textField: 'filter', extraField: 'table' },
    ];

    const hits: ServiceNowDependencyHit[] = [];
    const tablesProbed: ServiceNowDependencyScanResult['tablesProbed'] = [];
    let anyAclBlocked = false;

    const baseUrl = runtime.activePdiAuth.baseUrl;
    const authHeader = runtime.activePdiAuth.authHeader;

    for (const target of probeTargets) {
      const query =
        target.tableName === 'sys_report'
          ? [
              'tableINcmdb_ci,cmdb_ci_service,cmdb_ci_service_technical,cmdb_ci_service_discovered,cmdb_ci_business_app',
              ...searchTerms.map((term) => `${target.textField}LIKE${term}`),
            ].join('^NQ')
          : target.tableName === 'sys_transform_map'
            ? [
                'active=true^target_tableSTARTSWITHcmdb_ci',
                ...searchTerms.map((term) => `active=true^${target.textField}LIKE${term}`),
              ].join('^NQ')
            : searchTerms.map((term) => `active=true^${target.textField}LIKE${term}`).join('^NQ');

      const encodedQ = encodeURIComponent(query);
      const rowLimit = target.tableName === 'sys_script_include' ? 25 : 40;
      const url = `${baseUrl}/api/now/table/${target.tableName}?sysparm_query=${encodedQ}&sysparm_fields=sys_id,name,${target.textField},${target.extraField},sys_updated_on&sysparm_limit=${rowLimit}`;

      try {
        const [data, statsRes] = await Promise.all([
          runtime.fetchServiceNowJson(url, authHeader, 25000),
          runtime
            .fetchServiceNowJson(
              `${baseUrl}/api/now/stats/${target.tableName}?sysparm_count=true&sysparm_query=${encodedQ}`,
              authHeader,
              20000,
            )
            .catch(() => null),
        ]);
        const rows: ServiceNowRawRecord[] = Array.isArray(data?.result) ? data.result : [];
        const statsCount = Number(statsRes?.result?.stats?.count ?? NaN);
        let sampleCount = 0;

        for (const row of rows) {
          const textBlob = `${snDisplay(row, target.textField)} ${snDisplay(row, target.extraField)} ${snDisplay(row, 'name')}`.toLowerCase();
          const matchedTerms = searchTerms.filter((t) => textBlob.includes(t.toLowerCase()));
          const matchedTerm =
            matchedTerms[0] ||
            (target.tableName === 'sys_report'
              ? 'CMDB/CSDM table report'
              : target.tableName === 'sys_transform_map'
                ? 'CMDB transform map'
                : 'CSDM/Status reference');
          sampleCount += 1;
          hits.push({
            sourceTable: target.tableName,
            sysId: snValue(row, 'sys_id') || `${target.tableName}-${sampleCount}`,
            name: snDisplay(row, 'name') || '(Unnamed artifact)',
            matchedTerm,
            tableOrTarget: snDisplay(row, target.extraField) || undefined,
            updatedOn: snDisplay(row, 'sys_updated_on') || undefined,
          });
        }

        const matchedCount = Number.isFinite(statsCount) ? Math.max(statsCount, sampleCount) : sampleCount;
        tablesProbed.push({
          tableName: target.tableName,
          label: target.label,
          status: 'scanned',
          httpStatus: 200,
          matchedCount,
        });
      } catch (err: any) {
        const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
        if (statusCode === 403 || statusCode === 401) {
          anyAclBlocked = true;
          tablesProbed.push({
            tableName: target.tableName,
            label: target.label,
            status: 'acl_restricted',
            httpStatus: statusCode,
            matchedCount: 0,
            errorMessage: 'ACL restricted (HTTP 403) — ServiceNow integration role lacks read access to system scripts/flows.',
          });
        } else if (statusCode === 400 || statusCode === 404) {
          tablesProbed.push({
            tableName: target.tableName,
            label: target.label,
            status: 'unavailable',
            httpStatus: statusCode,
            matchedCount: 0,
            errorMessage: `Table unavailable or query field rejected (HTTP ${statusCode}).`,
          });
        } else {
          tablesProbed.push({
            tableName: target.tableName,
            label: target.label,
            status: 'error',
            httpStatus: statusCode,
            matchedCount: 0,
            errorMessage: err?.message || 'Query failed',
          });
        }
      }
    }

    const lifeCycleTablesCheck: ServiceNowDependencyScanResult['lifeCycleTablesCheck'] = [];
    for (const lcTable of ['life_cycle_stage', 'life_cycle_stage_status', 'life_cycle_control', 'life_cycle_mapping']) {
      try {
        const statsData = await runtime.fetchServiceNowJson(
          `${baseUrl}/api/now/stats/${lcTable}?sysparm_count=true`,
          authHeader,
          8000,
        );
        const count = Number(statsData?.result?.stats?.count ?? 0);
        lifeCycleTablesCheck.push({
          tableName: lcTable,
          status: count > 0 ? 'populated' : 'empty',
          recordCount: Number.isFinite(count) ? count : 0,
        });
      } catch (err: any) {
        const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
        lifeCycleTablesCheck.push({
          tableName: lcTable,
          status: statusCode === 403 || statusCode === 401 ? 'acl_restricted' : 'unavailable',
          recordCount: 0,
        });
      }
    }

    const scannedOkCount = tablesProbed.filter((t) => t.status === 'scanned').length;
    const totalMatched = tablesProbed.reduce((acc, t) => acc + t.matchedCount, 0);
    const scan: ServiceNowDependencyScanResult = {
      scannedAt: nowIso,
      instanceUrl: baseUrl,
      mode: scannedOkCount === 0 && anyAclBlocked ? 'acl_restricted' : 'live_pdi',
      summaryNote:
        scannedOkCount > 0
          ? `Probed ${scannedOkCount}/${probeTargets.length} ServiceNow configuration tables; found ${totalMatched} total matching artifacts (${hits.length} sampled).`
          : 'ServiceNow ACLs blocked script/flow reads (HTTP 403). Grant read ACLs or run inside an in-instance scoped app.',
      tablesProbed,
      hits,
      lifeCycleTablesCheck,
    };
    res.json({ success: true, scan });
  });

  app.post('/api/v1/pdi/ire-evaluate', async (req, res) => {
    try {
      const { ciClass = 'cmdb_ci_server', serialNumber = '', macAddress = '', name = '', ipAddress = '', fqdn = '' } =
        req.body || {};
      const payloadAttrs: Record<string, string> = {
        serial_number: String(serialNumber || '').trim(),
        mac_address: String(macAddress || '').trim(),
        name: String(name || '').trim(),
        ip_address: String(ipAddress || '').trim(),
        fqdn: String(fqdn || '').trim(),
      };

      const hasAny = Object.values(payloadAttrs).some(Boolean);
      if (!hasAny) {
        res.status(400).json({
          success: false,
          message: 'Provide at least one attribute (serial_number, mac_address, name, ip_address or fqdn).',
        });
        return;
      }

      const targetClass = String(ciClass || 'cmdb_ci').trim();
      const classChain = Array.from(new Set([targetClass, 'cmdb_ci_server', 'cmdb_ci_hardware', 'cmdb_ci']));
      const activeIdents = (runtime.operationalData.ireIdentifiers || []).filter(
        (id) => id.active && classChain.includes(id.appliesTo),
      );

      const candidateEntries = activeIdents.flatMap((id) =>
        id.entries
          .filter((e) => e.active && e.attributes)
          .map((e) => ({ identifierName: id.name, appliesTo: id.appliesTo, ...e })),
      );

      const satisfiableEntries = candidateEntries.filter((entry) => {
        const reqAttrs = entry.attributes
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean);
        return reqAttrs.length > 0 && reqAttrs.every((a) => Boolean(payloadAttrs[a]));
      });

      if (!runtime.pdiConfig.connected || !runtime.activePdiAuth) {
        res.json({
          success: true,
          mode: 'disconnected',
          outcome: 'MISSING_PDI_CONNECTION',
          message: 'Connect and scan ServiceNow PDI to evaluate against live cmdb_ci records.',
          matchedIdentifierEntries: satisfiableEntries,
          matches: [],
        });
        return;
      }

      const baseUrl = runtime.activePdiAuth.baseUrl;
      const authHeader = runtime.activePdiAuth.authHeader;

      if (candidateEntries.length > 0 && satisfiableEntries.length === 0) {
        const needed = candidateEntries.slice(0, 3).map((e) => `[${e.appliesTo}: ${e.attributes}]`).join(' or ');
        res.json({
          success: true,
          mode: 'live_pdi',
          outcome: 'MISSING_MATCHING_ATTRIBUTES',
          message: `MISSING_MATCHING_ATTRIBUTES: Payload lacks required ServiceNow IRE identifier attributes for ${targetClass}. Expected: ${needed}.`,
          matchedIdentifierEntries: [],
          matches: [],
        });
        return;
      }

      const queryParts: string[] = [];
      if (payloadAttrs.serial_number) queryParts.push(`serial_number=${payloadAttrs.serial_number}`);
      if (payloadAttrs.mac_address) queryParts.push(`mac_address=${payloadAttrs.mac_address}`);
      if (payloadAttrs.fqdn) queryParts.push(`fqdn=${payloadAttrs.fqdn}`);
      if (payloadAttrs.name) queryParts.push(`name=${payloadAttrs.name}`);
      if (payloadAttrs.ip_address) queryParts.push(`ip_address=${payloadAttrs.ip_address}`);

      const queryStr = queryParts.join('^OR');
      const snUrl = `${baseUrl}/api/now/table/${encodeURIComponent(targetClass)}?sysparm_query=${encodeURIComponent(queryStr)}&sysparm_fields=sys_id,name,sys_class_name,serial_number,mac_address,ip_address,discovery_source&sysparm_limit=10&sysparm_display_value=all`;
      const data = await runtime.fetchServiceNowJson(snUrl, authHeader, 12000);
      const rows: ServiceNowRawRecord[] = Array.isArray(data?.result) ? data.result : [];

      const matches = rows.map((r) => ({
        sysId: snValue(r, 'sys_id'),
        name: snDisplay(r, 'name'),
        ciClass: snDisplay(r, 'sys_class_name') || targetClass,
        serialNumber: snDisplay(r, 'serial_number') || undefined,
        macAddress: snDisplay(r, 'mac_address') || undefined,
        ipAddress: snDisplay(r, 'ip_address') || undefined,
        discoverySource: snDisplay(r, 'discovery_source') || 'Unrecorded',
      }));

      const outcome =
        matches.length === 1
          ? 'MATCH_UPDATE'
          : matches.length > 1
            ? 'MULTIPLE_DEPENDENCIES'
            : 'NO_MATCH_INSERT';

      const message =
        outcome === 'MATCH_UPDATE'
          ? `IRE MATCH (UPDATE): Matched live ServiceNow CI "${matches[0].name}" (${matches[0].ciClass}, sys_id: ${matches[0].sysId}).`
          : outcome === 'MULTIPLE_DEPENDENCIES'
            ? `IRE MULTI-MATCH (MULTIPLE_DEPENDENCIES / DUPLICATE RISK): ${matches.length} live ServiceNow CIs matched in ${targetClass}. IRE would flag/create a duplicate task.`
            : `IRE NO MATCH (INSERT): Queried live ${targetClass} on ${baseUrl}; 0 existing CIs matched.`;

      res.json({
        success: true,
        mode: 'live_pdi',
        outcome,
        message,
        matchedIdentifierEntries: satisfiableEntries,
        matches,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 502).json({
        success: false,
        message: err?.message || 'Live IRE evaluation failed.',
      });
    }
  });
}
