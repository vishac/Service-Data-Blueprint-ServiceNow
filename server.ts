import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { CSDM_DOMAINS_INFO } from './src/data/mockCsdmData.ts';
import { registerAiRoutes } from './src/server/aiRoutes.ts';
import { registerAssuranceRoutes } from './src/server/assuranceRoutes.ts';
import { createBacklogRouter } from './src/server/backlog.ts';
import { registerCmdbRoutes } from './src/server/cmdbRoutes.ts';
import { enterpriseDb } from './src/server/database.ts';
import { storageRequestMiddleware } from './src/server/db/storageMiddleware.ts';
import { createSdbRouter } from './src/server/sdbRoutes.ts';
import { canAccessProject, createEnterpriseRouter, validateSessionTokenContext } from './src/server/enterpriseRoutes.ts';
import { legacyRouteGuard } from './src/server/legacyRouteGuard.ts';
import {
  mineInstanceLive,
  resolveInstanceAuthHeader,
  type MinedInstanceSnapshot,
} from './src/server/multiInstance.ts';
import { propagateInstanceSnapshotToBoundProjects } from './src/server/instanceMinerHelper.ts';
import { registerPdiRoutes } from './src/server/pdiRoutes.ts';
import { PdiRuntimeStore, emptyOperationalData, isLegacyEnvSecretsEnabled } from './src/server/pdiRuntime.ts';
import { createPlatformRouter } from './src/server/platformRoutes.ts';
import { createPortfolioRouter } from './src/server/portfolio.ts';
import { setScanJobCompletionHook } from './src/server/scanJobQueue.ts';
import { createServiceNowWriteSettingsRouter, serviceNowWriteGate } from './src/server/serviceNowWriteSettings.ts';
import { verifySessionToken } from './src/server/totp.ts';
import { ROLE_PERMISSIONS_MATRIX } from './src/types/enterprise.ts';
import type { ServiceNowInstanceRecord } from './src/types/platform.ts';

function readCliFlag(flagName: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === `--${flagName}` && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(`--${flagName}=`)) return arg.slice(flagName.length + 3);
  }
  return undefined;
}

async function startServer() {
  await enterpriseDb.init();

  const app = express();
  const cliPortRaw = readCliFlag('port');
  const envPortRaw = process.env.PORT;
  const nginxPortCollision =
    process.env.NODE_ENV !== 'production' &&
    !cliPortRaw &&
    Boolean(envPortRaw && process.env.NGINX_PORT && envPortRaw === process.env.NGINX_PORT);
  const PORT =
    Number(cliPortRaw || (nginxPortCollision ? process.env.DEFAULT_APP_PORT : envPortRaw)) || 3000;

  app.set('trust proxy', process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) : 1);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health/storage', async (_req, res) => {
    const info = await enterpriseDb.healthInfo();
    res.status(info.ok ? 200 : 503).json(info);
  });
  app.use(storageRequestMiddleware());

  const server = http.createServer(app);
  const connectedClients = new Map<WebSocket, ReturnType<typeof resolveWsUser>>();
  let runtimeRef: PdiRuntimeStore | null = null;

  function isUserAuthorizedForRuntime(user: ReturnType<typeof resolveWsUser>): boolean {
    if (!user) return false;
    if (!runtimeRef || !runtimeRef.pdiConfig.connected || !runtimeRef.pdiConfig.instanceUrl) {
      return false;
    }
    let host = '';
    try {
      host = new URL(runtimeRef.pdiConfig.instanceUrl).host.toLowerCase();
    } catch {
      return false;
    }
    const state = enterpriseDb.getState();
    const instances = state.servicenow_instances || [];
    if (user.role === 'admin') {
      return instances.length === 0 || instances.some((inst) => inst.instanceHost.toLowerCase() === host);
    }
    const matchingCustomerIds = new Set(
      instances.filter((inst) => inst.instanceHost.toLowerCase() === host).map((inst) => inst.customerId),
    );
    if (matchingCustomerIds.size === 0) return false;
    for (const c of state.customers || []) {
      if (matchingCustomerIds.has(c.id) && c.createdBy === user.id) return true;
    }
    for (const p of state.projects || []) {
      if (matchingCustomerIds.has(p.customerId) && canAccessProject(user, p.id)) return true;
    }
    return false;
  }

  function broadcast(type: string, payload: unknown) {
    const message = JSON.stringify({
      type,
      payload,
      timestamp: new Date().toISOString(),
    });
    for (const [client, wsUser] of connectedClients.entries()) {
      const canReceiveClearBroadcast = type === 'PDI_SYNCED' && !runtimeRef?.pdiConfig.connected && Boolean(wsUser);
      if (client.readyState === WebSocket.OPEN && (canReceiveClearBroadcast || isUserAuthorizedForRuntime(wsUser))) {
        try {
          client.send(message);
        } catch {
          // ignore broken socket
        }
      }
    }
  }

  const runtime = new PdiRuntimeStore(broadcast);
  runtimeRef = runtime;

  const getRuntimeHost = () => {
    const u = runtime.pdiConfig?.instanceUrl || '';
    if (!u) return '';
    try {
      return new URL(u).host.toLowerCase();
    } catch {
      return '';
    }
  };

  const hydrateRuntimeFromInstance = async (
    instance: ServiceNowInstanceRecord,
    snapshot: MinedInstanceSnapshot,
  ) => {
    const auth = await resolveInstanceAuthHeader(instance).catch(() => null);
    runtime.hydrateFromInstanceSnapshot(
      snapshot,
      auth?.ok && auth.authHeader
        ? {
            authHeader: auth.authHeader,
            username: instance.usernameHint,
            authMethod: instance.authMethod === 'basic' ? 'basic' : 'oauth',
          }
        : undefined,
    );
  };

  setScanJobCompletionHook(async ({ instance, snapshot }) => {
    const rHost = getRuntimeHost();
    if (!runtime.pdiConfig.connected || (rHost === instance.instanceHost.toLowerCase() && runtime.cis.length === 0)) {
      const state = enterpriseDb.getState();
      const instCache = (state.scoped_topology_cache || []).find(
        (c) => !c.projectId && c.instanceId === instance.id && c.cis.length > 0,
      );
      const targetSnapshot: MinedInstanceSnapshot = instCache
        ? {
            cis: instCache.cis,
            relationships: instCache.relationships,
            healthIssues: instCache.healthIssues,
            dedupTasks: instCache.dedupTasks,
            dataPolicies: instCache.dataPolicies,
            operationalData: instCache.operationalData,
            events: instCache.events,
            pdiConfig: instCache.pdiConfig,
            scanSummary: instCache.scanSummary || snapshot.scanSummary,
          }
        : snapshot;
      await hydrateRuntimeFromInstance(instance, targetSnapshot);
    }
  });

  // Enterprise auth, RBAC, projects, write-gate settings, backlog, portfolio & platform mining routes
  app.use('/api/v1', createEnterpriseRouter());
  app.use('/api/v1', createServiceNowWriteSettingsRouter());
  app.use('/api/v1', createBacklogRouter());
  app.use('/api/v1', createPortfolioRouter());
  app.use(
    '/api/v1',
    createPlatformRouter({
      getSnapshot: () => ({
        cis: runtime.cis,
        relationships: runtime.relationships,
        healthIssues: runtime.healthIssues,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        operationalData: runtime.operationalData,
        pdiConfig: { ...runtime.pdiConfig },
      }),
      onInstanceSynced: async ({ instance, projectId, snapshot }) => {
        const rHost = getRuntimeHost();
        if (!projectId || !runtime.pdiConfig.connected || rHost === instance.instanceHost.toLowerCase()) {
          const state = enterpriseDb.getState();
          const instCache = projectId
            ? (state.scoped_topology_cache || []).find(
                (c) => !c.projectId && c.instanceId === instance.id && c.cis.length > 0,
              )
            : undefined;
          if (instCache && projectId) return;
          await hydrateRuntimeFromInstance(instance, snapshot);
        }
      },
      onInstanceDeleted: (removed) => {
        runtime.clearIfHostMatches(removed.instanceHost);
      },
    }),
  );
  app.use(
    '/api/v1',
    createSdbRouter(() => ({
      cis: runtime.cis,
      relationships: runtime.relationships,
      operationalData: runtime.operationalData,
      pdiConfig: { instanceUrl: runtime.pdiConfig?.instanceUrl },
    })),
  );

  // Authenticate and enforce ServiceNow write lock across all downstream operational routes
  app.use(legacyRouteGuard);
  app.use(serviceNowWriteGate);

  // Authenticated WebSocket server
  const WS_APP_PROTOCOL = 'csdm.v1';
  const wsTokenExp = (protocolHeader: string | string[] | undefined): number => {
    const raw = Array.isArray(protocolHeader) ? protocolHeader.join(',') : protocolHeader || '';
    const entry = raw.split(',').map((p) => p.trim()).find((p) => p.startsWith('auth.'));
    return (entry && verifySessionToken(entry.slice('auth.'.length))?.exp) || 0;
  };
  const resolveWsUser = (protocolHeader: string | string[] | undefined) => {
    try {
      const raw = Array.isArray(protocolHeader) ? protocolHeader.join(',') : protocolHeader || '';
      const entry = raw.split(',').map((p) => p.trim()).find((p) => p.startsWith('auth.'));
      const token = entry ? entry.slice('auth.'.length) : '';
      if (!token) return null;
      const result = validateSessionTokenContext(token);
      return result.ok ? result.user : null;
    } catch {
      return null;
    }
  };
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: (info, done) => {
      if (resolveWsUser(info.req.headers['sec-websocket-protocol'])) done(true);
      else done(false, 401, 'Unauthorized');
    },
    handleProtocols: (protocols) => (protocols.has(WS_APP_PROTOCOL) ? WS_APP_PROTOCOL : false),
  });

  wss.on('connection', (ws, req) => {
    const wsUser = resolveWsUser(req.headers['sec-websocket-protocol']);
    connectedClients.set(ws, wsUser);
    const sessionExp = wsTokenExp(req.headers['sec-websocket-protocol']);
    const expiryTimer = setTimeout(
      () => ws.close(4401, 'Session expired'),
      Math.max(0, sessionExp * 1000 - Date.now()),
    );
    ws.on('close', () => clearTimeout(expiryTimer));
    const runtimeAuthorized = isUserAuthorizedForRuntime(wsUser);
    const wsCanMutate = Boolean(runtimeAuthorized && wsUser && ROLE_PERMISSIONS_MATRIX[wsUser.role]?.canRunChaos);
    const safeConfig = runtime.buildSafePdiConfig();

    ws.send(
      JSON.stringify({
        type: 'INIT_STATE',
        payload: runtimeAuthorized
          ? {
              cis: runtime.cis,
              relationships: runtime.relationships,
              domains: CSDM_DOMAINS_INFO,
              events: runtime.events,
              activeChaosScenario: runtime.activeChaosScenario,
              pdiConfig: safeConfig,
              dedupTasks: runtime.dedupTasks,
              dataPolicies: runtime.dataPolicies,
              healthIssues: runtime.healthIssues,
              operationalData: runtime.operationalData,
            }
          : {
              cis: [],
              relationships: [],
              domains: CSDM_DOMAINS_INFO,
              events: [],
              activeChaosScenario: null,
              pdiConfig: {
                ...safeConfig,
                connected: false,
                instanceUrl: '',
                ingestedTables: [],
              },
              dedupTasks: [],
              dataPolicies: [],
              healthIssues: [],
              operationalData: emptyOperationalData(),
            },
        timestamp: new Date().toISOString(),
      }),
    );

    ws.on('message', (rawData) => {
      try {
        const message = JSON.parse(rawData.toString());
        if (!wsCanMutate) return;
        if (message.type === 'TRIGGER_CHAOS') {
          const targetId = message.payload?.targetCiId || runtime.cis[0]?.id || '';
          const targetCi = runtime.cis.find((c) => c.id === targetId);
          if (!targetCi) return;
          runtime.activeChaosScenario = {
            id: 'CHAOS-' + Date.now().toString().slice(-4),
            targetCiId: targetCi.id,
            description: message.payload?.scenario || `Simulated failure on ${targetCi.name}`,
            startTime: new Date().toISOString(),
          };
          targetCi.status = 'critical';
          broadcast('INCIDENT_TRIGGERED', {
            scenario: runtime.activeChaosScenario,
            targetCi,
          });
        } else if (message.type === 'RESOLVE_INCIDENT') {
          runtime.activeChaosScenario = null;
          for (const ci of runtime.cis) {
            if (ci.status === 'critical' || ci.status === 'degraded') {
              ci.status = 'operational';
            }
          }
          broadcast('INCIDENT_RESOLVED', {
            message: 'All services normalized and recovered to healthy baseline.',
          });
        } else if (message.type === 'UPDATE_CI_STATUS') {
          const { id, status } = message.payload;
          const ci = runtime.cis.find((c) => c.id === id);
          if (ci) {
            ci.status = status;
            broadcast('CI_UPDATED', ci);
          }
        }
      } catch (err) {
        console.error('Failed to parse WebSocket message:', err);
      }
    });

    ws.on('close', () => {
      connectedClients.delete(ws);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'operational',
      uptimeSec: process.uptime(),
      connectedClients: connectedClients.size,
      cisCount: runtime.cis.length,
      relationshipsCount: runtime.relationships.length,
    });
  });

  registerCmdbRoutes(app, runtime);
  registerPdiRoutes(app, runtime);
  registerAssuranceRoutes(app, runtime);
  registerAiRoutes(app, runtime);

  app.use('/api', (_req, res) => {
    res.status(404).json({ success: false, message: 'API route not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(process.env.DISABLE_HMR === 'true' ? { hmr: false, ws: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const HOST = (readCliFlag('host') || process.env.HOST || '').trim() || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`CI Compass server listening on http://${HOST}:${PORT}`);
    void (async () => {
      const registeredCount = await enterpriseDb.countRegisteredInstances();
      if (registeredCount > 0) {
        console.log(
          `[pdi] Multi-instance registry active (${registeredCount} registered instance(s)); hydrating connected instances.`,
        );
        try {
          const adminId =
            (enterpriseDb.getState().users || []).find(
              (u) => u.role === 'admin' && u.status === 'approved',
            )?.id || '11111111-1111-4111-8111-111111111101';

          const toMine: ServiceNowInstanceRecord[] = [];
          await enterpriseDb.runInActorStorage(adminId, async () => {
            const state = enterpriseDb.getState();
            const connectedInstances = (state.servicenow_instances || []).filter(
              (i) => i.status === 'connected',
            );
            let hydrated = false;
            for (const inst of connectedInstances) {
              const instCache = (state.scoped_topology_cache || []).find(
                (c) => !c.projectId && c.instanceId === inst.id && c.cis.length > 0,
              );
              if (instCache) {
                const cachedSnapshot: MinedInstanceSnapshot = {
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
                };
                if (!hydrated) {
                  await hydrateRuntimeFromInstance(inst, cachedSnapshot);
                  hydrated = true;
                }
                propagateInstanceSnapshotToBoundProjects({
                  instance: inst,
                  snapshot: cachedSnapshot,
                  actorId: adminId,
                  completedAt: instCache.updatedAt,
                });
              } else {
                toMine.push(inst);
              }
            }
          });

          for (const inst of toMine) {
            await enterpriseDb.runInActorStorage(adminId, async () => {
              const res = await mineInstanceLive({ instance: inst, actorId: adminId });
              if (res.success && res.snapshot) {
                if (
                  !runtime.pdiConfig.connected ||
                  runtime.cis.length === 0 ||
                  getRuntimeHost() === inst.instanceHost.toLowerCase()
                ) {
                  await hydrateRuntimeFromInstance(inst, res.snapshot);
                }
                console.log(
                  `[pdi] Hydrated ${inst.name} (${res.snapshot.cis.length} CIs, ${res.snapshot.relationships.length} relationships)`,
                );
              } else {
                console.warn(`[pdi] Startup mining skipped for ${inst.name}: ${res.error || 'unknown error'}`);
              }
            });
          }
        } catch (err: any) {
          console.warn('[pdi] Startup instance hydration failed:', err?.message || err);
        }
        return;
      }
      if (!isLegacyEnvSecretsEnabled()) {
        console.log('[pdi] No registered instances found; legacy environment auto-connect disabled.');
        return;
      }
      runtime
        .attemptAutoConnectFromEnv('replace')
        .then((res) => {
          if (res.success) {
            console.log(`Auto-connected to ServiceNow PDI (${runtime.pdiConfig.instanceUrl})`);
          } else {
            console.log(`ServiceNow PDI auto-connect skipped/deferred: ${res.message}`);
          }
        })
        .catch((err) => {
          console.warn('ServiceNow PDI auto-connect skipped due to unexpected error:', err?.message || err);
        });
    })();
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly`);
    const hardExit = setTimeout(() => process.exit(0), 3500);
    hardExit.unref();
    try {
      wss.close();
      server.closeAllConnections?.();
      server.close();
    } catch {
      // ignore socket shutdown errors
    }
    await enterpriseDb.close().catch(() => undefined);
    clearTimeout(hardExit);
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Fatal Server Error:', err);
  process.exit(1);
});
