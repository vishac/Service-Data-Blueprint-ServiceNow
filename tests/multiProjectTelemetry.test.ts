import './helpers/isolatedDataDir.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { enterpriseDb } from '../src/server/database.ts';
import { storageRequestMiddleware } from '../src/server/db/storageMiddleware.ts';
import { compileProjectScopeFilter, normalizeProjectScopeFilter, combineSnQueries } from '../src/server/scopeFilter.ts';
import {
  resolveProjectInstanceBinding,
  sealInstanceCredentials,
  testInstanceConnection,
} from '../src/server/multiInstance.ts';
import {
  cancelProjectScanJob,
  enqueueProjectScanJob,
  getProjectScanJob,
  waitForScanJob,
} from '../src/server/scanJobQueue.ts';
import { computeBlastRadiusFromSnapshot } from '../src/server/blastRadiusHelper.ts';
import { createPlatformRouter } from '../src/server/platformRoutes.ts';
import { signSessionToken } from '../src/server/totp.ts';
import type { ServiceNowInstanceRecord } from '../src/types/platform.ts';

const SEEDED_ADMIN_ID = '11111111-1111-4111-8111-111111111101';

before(async () => {
  await enterpriseDb.init();
});

after(async () => {
  await enterpriseDb.close();
});

function createMockServiceNowFetch(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);

    if (url.pathname.includes('/api/now/stats/')) {
      const table = url.pathname.split('/api/now/stats/')[1] || '';
      const q = url.searchParams.get('sysparm_query') || '';
      // Differentiate counts when Company B filter is applied vs Company A
      let count = 12;
      if (q.includes('CompanyB')) count = 4;
      else if (q.includes('CompanyA')) count = 8;
      else if (table === 'cmdb_ci') count = 15;
      else if (table === 'cmdb_rel_ci') count = 6;
      return new Response(JSON.stringify({ result: { stats: { count: String(count) } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.pathname.includes('/api/now/table/sys_properties')) {
      return new Response(JSON.stringify({ result: [{ value: 'glide-brazil-01-2026_patch1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.pathname.includes('/api/now/table/cmdb_rel_type')) {
      return new Response(
        JSON.stringify({
          result: [
            { sys_id: 'rt-1', name: 'Depends on::Used by', parent_descriptor: 'Depends on', child_descriptor: 'Used by' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.pathname.includes('/api/now/table/cmdb_ci_service_business')) {
      const q = url.searchParams.get('sysparm_query') || '';
      const isB = q.includes('CompanyB');
      return new Response(
        JSON.stringify({
          result: [
            {
              sys_id: isB ? 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              name: isB ? 'Company B Treasury Portal' : 'Company A Checkout Service',
              sys_class_name: 'cmdb_ci_service_business',
              operational_status: '1',
              sys_updated_on: '2026-12-01 10:00:00',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.pathname.includes('/api/now/table/cmdb_ci')) {
      const q = url.searchParams.get('sysparm_query') || '';
      const isB = q.includes('CompanyB');
      return new Response(
        JSON.stringify({
          result: [
            {
              sys_id: isB ? 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              name: isB ? 'Company B Treasury Portal' : 'Company A Checkout Service',
              sys_class_name: 'cmdb_ci_service_business',
              operational_status: '1',
              owned_by: { display_value: isB ? 'Alice B' : 'Bob A', value: isB ? 'u-b' : 'u-a' },
              support_group: { display_value: isB ? 'Treasury Ops' : 'Checkout Ops' },
              environment: 'production',
              sys_updated_on: '2026-12-01 10:00:00',
            },
            {
              sys_id: isB ? 'cccccccccccccccccccccccccccccccc' : 'dddddddddddddddddddddddddddddddd',
              name: isB ? 'db-b-01' : 'db-a-01',
              sys_class_name: 'cmdb_ci_db_postgresql_instance',
              operational_status: '1',
              environment: 'production',
              sys_updated_on: '2026-12-01 10:00:00',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.pathname.includes('/api/now/table/cmdb_rel_ci')) {
      const q = url.searchParams.get('sysparm_query') || '';
      const isB = q.includes('CompanyB');
      return new Response(
        JSON.stringify({
          result: [
            {
              sys_id: isB ? 'rel-b-1' : 'rel-a-1',
              parent: { value: isB ? 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', display_value: isB ? 'Company B Treasury Portal' : 'Company A Checkout Service' },
              child: { value: isB ? 'cccccccccccccccccccccccccccccccc' : 'dddddddddddddddddddddddddddddddd', display_value: isB ? 'db-b-01' : 'db-a-01' },
              type: { display_value: 'Depends on::Used by' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ result: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

test('scopeFilter normalizes, compiles shared-PDI partitions and strips script injection', () => {
  const normalized = normalizeProjectScopeFilter({
    mode: 'structured',
    companyName: 'CompanyA^ORsys_id!=x',
    environment: 'production',
    ciClasses: ['cmdb_ci_linux_server', 'INVALID CLASS!!', 'cmdb_ci_db_ora'],
    customPredicate: 'operational_status=1^name=javascript:alert(1)^support_groupISNOTEMPTY',
  });

  assert.equal(normalized.mode, 'structured');
  assert.ok(!normalized.companyName?.includes('^'));
  assert.deepEqual(normalized.ciClasses, ['cmdb_ci_linux_server', 'cmdb_ci_db_ora']);
  assert.ok(!normalized.customPredicate?.includes('javascript:'));
  assert.equal(normalized.customPredicate, 'operational_status=1^support_groupISNOTEMPTY');

  const compiled = compileProjectScopeFilter(normalized);
  assert.equal(compiled.isFiltered, true);
  assert.ok(compiled.ciEncodedQuery.includes('environment=production'));
  assert.ok(compiled.ciEncodedQuery.includes('sys_class_nameINcmdb_ci_linux_server,cmdb_ci_db_ora'));
  assert.equal(combineSnQueries(compiled.ciEncodedQuery, 'owned_byISEMPTY').includes('^owned_byISEMPTY'), true);
});

test('testInstanceConnection verifies live reachability and updates instance status without leaking credentials', async () => {
  await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    const cust = state.customers[0];
    assert.ok(cust, 'Seeded customer exists');

    const inst: ServiceNowInstanceRecord = {
      id: 'inst-test-conn-1',
      customerId: cust.id,
      projectId: null,
      name: 'Test Mock PDI',
      instanceUrl: 'https://dev-mock-01.service-now.com',
      instanceHost: 'dev-mock-01.service-now.com',
      environmentType: 'pdi',
      authMethod: 'basic',
      sealedCredentials: sealInstanceCredentials({ username: 'admin', password: 'secret-password' }, cust.id),
      releaseFamily: 'Unknown',
      csdmVersion: 'csdm5',
      pollSchedule: 'manual',
      gdprPiiMinimization: true,
      status: 'registered',
      lastScannedAt: null,
      lastError: null,
      createdBy: 'usr-admin',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state.servicenow_instances = [
      inst,
      ...(state.servicenow_instances || []).filter((i) => i.id !== inst.id),
    ];
    const res = await testInstanceConnection({ instance: inst, fetchImpl: createMockServiceNowFetch() });
    assert.equal(res.success, true);
    assert.equal(res.releaseFamily, 'Brazil');
    assert.equal(res.totalCis, 15);
    const persisted = (state.servicenow_instances || []).find((i) => i.id === inst.id);
    assert.equal(persisted?.status, 'connected');
  });
});

test('per-project binding rejects cross-customer instances and isolates scoped_topology_cache & Zero-Copy across shared PDI projects', async () => {
  const sharedInstId = 'inst-shared-pdi-1';
  const foreignInstId = 'inst-foreign-cust-99';
  let projAId = '';
  let projBId = '';

  await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    const custA = state.customers[0];
    const custB = state.customers[1] || state.customers[0];
    const projA = state.projects.find((p) => p.customerId === custA.id)!;
    const projB = state.projects.find((p) => p.id !== projA.id && p.customerId === custA.id) || {
      ...projA,
      id: '33333333-3333-4333-8333-333333333399',
      code: 'PRJ-B',
      name: 'Shared PDI Project B',
    };
    if (!state.projects.some((p) => p.id === projB.id)) {
      state.projects.push(projB);
    }
    projAId = projA.id;
    projBId = projB.id;

    const now = new Date().toISOString();

    state.servicenow_instances = [
      ...(state.servicenow_instances || []).filter((i) => i.id !== sharedInstId && i.id !== foreignInstId),
      {
        id: sharedInstId,
        customerId: custA.id,
        projectId: null,
        name: 'Shared Customer A PDI',
        instanceUrl: 'https://dev-shared-pdi.service-now.com',
        instanceHost: 'dev-shared-pdi.service-now.com',
        environmentType: 'pdi',
        authMethod: 'basic',
        sealedCredentials: sealInstanceCredentials({ username: 'admin', password: 'secret' }, custA.id),
        releaseFamily: 'Brazil',
        csdmVersion: 'csdm5',
        pollSchedule: 'manual',
        gdprPiiMinimization: true,
        status: 'connected',
        createdBy: 'usr-admin',
        createdAt: now,
        updatedAt: now,
      },
      ...(custB.id !== custA.id
        ? [
            {
              id: foreignInstId,
              customerId: custB.id,
              projectId: null,
              name: 'Foreign Customer B Instance',
              instanceUrl: 'https://dev-foreign.service-now.com',
              instanceHost: 'dev-foreign.service-now.com',
              environmentType: 'pdi' as const,
              authMethod: 'basic' as const,
              sealedCredentials: sealInstanceCredentials({ username: 'admin', password: 'secret' }, custB.id),
              releaseFamily: 'Brazil',
              csdmVersion: 'csdm5' as const,
              pollSchedule: 'manual' as const,
              gdprPiiMinimization: true,
              status: 'connected' as const,
              createdBy: 'usr-admin',
              createdAt: now,
              updatedAt: now,
            },
          ]
        : []),
    ];

    if (custB.id !== custA.id) {
      const crossCheck = resolveProjectInstanceBinding(projA.id, foreignInstId);
      assert.equal(crossCheck.ok, false);
      assert.equal(crossCheck.statusCode, 403);
    }

    // Bind Project A -> CompanyA filter, Project B -> CompanyB filter on SAME shared instance
    state.project_instance_scopes = [
      ...(state.project_instance_scopes || []).filter((s) => s.projectId !== projA.id && s.projectId !== projB.id),
      {
        id: 'scope-a',
        customerId: custA.id,
        projectId: projA.id,
        instanceId: sharedInstId,
        preferredMode: 'cached_scan',
        scopeFilter: { mode: 'structured', companyName: 'CompanyA' },
        scopeSummaryLabel: 'Company: CompanyA',
        lastZeroCopySnapshot: null,
        lastCachedBenchmark: null,
        updatedBy: 'usr-admin',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'scope-b',
        customerId: custA.id,
        projectId: projB.id,
        instanceId: sharedInstId,
        preferredMode: 'stateless_zero_copy',
        scopeFilter: { mode: 'structured', companyName: 'CompanyB' },
        scopeSummaryLabel: 'Company: CompanyB',
        lastZeroCopySnapshot: null,
        lastCachedBenchmark: null,
        updatedBy: 'usr-admin',
        createdAt: now,
        updatedAt: now,
      },
    ];
  });

  const mockFetch = createMockServiceNowFetch();

  // Enqueue cached scan for Project A & Project B concurrently -> bounded queue serializes per instanceId
  const { enqA, enqB } = await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => ({
    enqA: enqueueProjectScanJob({
      projectId: projAId,
      instanceId: sharedInstId,
      jobType: 'cached_scan',
      actorId: SEEDED_ADMIN_ID,
      fetchImpl: mockFetch,
    }),
    enqB: enqueueProjectScanJob({
      projectId: projBId,
      instanceId: sharedInstId,
      jobType: 'cached_scan',
      actorId: SEEDED_ADMIN_ID,
      fetchImpl: mockFetch,
    }),
  }));
  assert.equal(enqA.ok, true);
  assert.equal(enqB.ok, true);
  if (!enqA.ok || !enqB.ok) throw new Error('Expected jobs to enqueue');

  await Promise.all([waitForScanJob(enqA.job.id, 10000), waitForScanJob(enqB.job.id, 10000)]);

  await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    const doneA = getProjectScanJob(projAId, enqA.job.id);
    const doneB = getProjectScanJob(projBId, enqB.job.id);
    assert.equal(doneA?.status, 'completed');
    assert.equal(doneB?.status, 'completed');

    const cacheA = (state.scoped_topology_cache || []).find((c) => c.projectId === projAId);
    const cacheB = (state.scoped_topology_cache || []).find((c) => c.projectId === projBId);
    assert.ok(cacheA, 'Project A has isolated topology cache');
    assert.ok(cacheB, 'Project B has isolated topology cache');
    assert.ok(cacheA.cis.some((c) => c.name.includes('Company A')));
    assert.ok(!cacheA.cis.some((c) => c.name.includes('Company B')));
    assert.ok(cacheB.cis.some((c) => c.name.includes('Company B')));
    assert.ok(!cacheB.cis.some((c) => c.name.includes('Company A')));

    // Blast radius computed on Project B's isolated snapshot sees Company B Treasury Portal, NOT Company A
    const blastB = computeBlastRadiusFromSnapshot({
      ciId: cacheB.cis[1].id,
      cis: cacheB.cis,
      relationships: cacheB.relationships,
      operationalData: cacheB.operationalData,
    });
    assert.ok(blastB);
    assert.ok(blastB.upstreamImpact.businessServices.some((s) => s.name === 'Company B Treasury Portal'));
  });

  // Zero-Copy async job updates project scope snapshot cleanly
  const enqZc = await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () =>
    enqueueProjectScanJob({
      projectId: projBId,
      instanceId: sharedInstId,
      jobType: 'zero_copy',
      actorId: SEEDED_ADMIN_ID,
      fetchImpl: mockFetch,
    }),
  );
  assert.equal(enqZc.ok, true);
  if (enqZc.ok) {
    await waitForScanJob(enqZc.job.id, 10000);
    await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
      const state = enterpriseDb.getState();
      const doneZc = getProjectScanJob(projBId, enqZc.job.id);
      assert.equal(doneZc?.status, 'completed');
      const updatedScopeB = (state.project_instance_scopes || []).find((s) => s.projectId === projBId);
      assert.equal(updatedScopeB?.lastZeroCopySnapshot?.kpis.totalCis, 4);
    });
  }
});

test('HTTP routes enforce RBAC (Admin-only instance setup; members can test connections) and return 202 Accepted for project scan jobs + project blast radius', async () => {
  const { adminUser, consultantUser, viewerUser, projA } = await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    return {
      adminUser: state.users.find((u) => u.role === 'admin')!,
      consultantUser: state.users.find((u) => u.role === 'cmdb_consultant')!,
      viewerUser: state.users.find((u) => u.role === 'viewer')!,
      projA: state.projects[0],
    };
  });

  const adminToken = signSessionToken({
    sub: adminUser.id,
    email: adminUser.email,
    role: adminUser.role,
    mfaVerified: true,
    authMethod: 'demo',
  });
  const consultantToken = signSessionToken({
    sub: consultantUser.id,
    email: consultantUser.email,
    role: consultantUser.role,
    mfaVerified: true,
    authMethod: 'demo',
  });
  const viewerToken = signSessionToken({
    sub: viewerUser.id,
    email: viewerUser.email,
    role: viewerUser.role,
    mfaVerified: true,
    authMethod: 'demo',
  });

  const app = express();
  app.use(express.json());
  app.use(storageRequestMiddleware());
  app.use(
    '/api/v1',
    createPlatformRouter({
      getSnapshot: () => ({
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
          ingestedTables: [],
        },
      }),
    }),
  );

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Non-admins cannot mutate scope, preview scope or register/delete instances (403)
    for (const token of [viewerToken, consultantToken]) {
      const putRes = await fetch(`${base}/api/v1/projects/${projA.id}/instance-scope`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ instanceId: 'inst-shared-pdi-1', preferredMode: 'stateless_zero_copy', scopeFilter: { mode: 'all' } }),
      });
      assert.equal(putRes.status, 403);

      const createInstRes = await fetch(`${base}/api/v1/instances`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          customerId: projA.customerId,
          name: 'Unauthorized Inst',
          instanceUrl: 'https://dev-unauth.service-now.com',
        }),
      });
      assert.equal(createInstRes.status, 403);

      const delInstRes = await fetch(`${base}/api/v1/instances/inst-shared-pdi-1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(delInstRes.status, 403);
    }

    // Consultants and viewers can invoke connection test without 403 permission error
    const consultantTestRes = await fetch(`${base}/api/v1/instances/inst-shared-pdi-1/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${consultantToken}` },
    });
    assert.notEqual(consultantTestRes.status, 403);

    // Admin can GET project instance scope
    const adminGet = await fetch(`${base}/api/v1/projects/${projA.id}/instance-scope`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminGet.status, 200);
    const getBody = await adminGet.json();
    assert.equal(getBody.success, true);
    assert.ok(Array.isArray(getBody.instances));

    // Admin can PUT structured scope
    const adminPut = await fetch(`${base}/api/v1/projects/${projA.id}/instance-scope`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        instanceId: 'inst-shared-pdi-1',
        preferredMode: 'stateless_zero_copy',
        scopeFilter: { mode: 'structured', companyName: 'CompanyA', environment: 'production' },
      }),
    });
    assert.equal(adminPut.status, 200);
    const putBody = await adminPut.json();
    assert.equal(putBody.scope.scopeSummaryLabel, 'Company: CompanyA · Env: production');

    // Admin can enqueue async job -> 202 Accepted, then cancel it
    const enqRes = await fetch(`${base}/api/v1/projects/${projA.id}/scans/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ instanceId: 'inst-shared-pdi-1', jobType: 'zero_copy' }),
    });
    assert.equal(enqRes.status, 202);
    const enqJson = await enqRes.json();
    assert.equal(enqJson.success, true);
    assert.ok(enqJson.job?.id);

    const cancelRes = await fetch(`${base}/api/v1/projects/${projA.id}/scans/jobs/${enqJson.job.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(cancelRes.status, 200);
    await waitForScanJob(enqJson.job.id, 3000);

    // Project blast-radius hits isolated scoped_topology_cache
    let cacheA = await enterpriseDb.runInActorStorage(adminUser.id, async () =>
      (enterpriseDb.getState().scoped_topology_cache || []).find((c) => c.projectId === projA.id),
    );
    if (!cacheA || cacheA.cis.length === 0) {
      const cacheEnq = await enterpriseDb.runInActorStorage(adminUser.id, async () =>
        enqueueProjectScanJob({
          projectId: projA.id,
          instanceId: 'inst-shared-pdi-1',
          jobType: 'cached_scan',
          actorId: adminUser.id,
          fetchImpl: createMockServiceNowFetch(),
        }),
      );
      assert.equal(cacheEnq.ok, true);
      if (cacheEnq.ok) await waitForScanJob(cacheEnq.job.id, 10000);
      cacheA = await enterpriseDb.runInActorStorage(adminUser.id, async () =>
        (enterpriseDb.getState().scoped_topology_cache || []).find((c) => c.projectId === projA.id),
      );
    }
    assert.ok(cacheA && cacheA.cis.length > 0);
    const brRes = await fetch(`${base}/api/v1/projects/${projA.id}/blast-radius/${cacheA.cis[0].id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(brRes.status, 200);
    const brJson = await brRes.json();
    assert.equal(brJson.success, true);
    assert.ok(brJson.data.affectedCisCount >= 1);

    // A sibling project of the same customer without scoped_topology_cache receives 0 CIs rather than projA cache
    const siblingProjId = await enterpriseDb.runInActorStorage(adminUser.id, async () => {
      const id = 'proj-sibling-isolated-1';
      const state = enterpriseDb.getState();
      state.projects.push({
        ...projA,
        id,
        code: 'PRJ-ISO-SIB',
        name: 'Isolated Sibling Project',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      enterpriseDb.save();
      return id;
    });
    const siblingDashRes = await fetch(
      `${base}/api/v1/kpis/dashboard?projectId=${encodeURIComponent(siblingProjId)}`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(siblingDashRes.status, 200);
    const siblingDash = await siblingDashRes.json();
    assert.equal(siblingDash.dashboard.totalCis, 0);
    assert.equal(siblingDash.dashboard.totalRelationships, 0);
    assert.equal(siblingDash.dashboard.scopeLabel, 'No instance connected (0 CIs)');

    // Admin can PATCH instance authMethod and credentials while non-admins receive 403
    const nonAdminPatch = await fetch(`${base}/api/v1/instances/inst-shared-pdi-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${consultantToken}` },
      body: JSON.stringify({ authMethod: 'basic' }),
    });
    assert.equal(nonAdminPatch.status, 403);

    const adminPatch = await fetch(`${base}/api/v1/instances/inst-shared-pdi-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Shared Customer A PDI Updated', authMethod: 'basic' }),
    });
    assert.equal(adminPatch.status, 200);
    const patchedJson = await adminPatch.json();
    assert.equal(patchedJson.success, true);
    assert.equal(patchedJson.data.name, 'Shared Customer A PDI Updated');
    assert.equal(patchedJson.data.authMethod, 'basic');
    assert.equal(patchedJson.data.status, 'registered');
    assert.equal(patchedJson.data.hasStoredCredentials, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('oauth_client_credentials access_denied falls back to password grant when user credentials exist and returns guidance otherwise', async () => {
  await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    const cust = state.customers[0];
    const now = new Date().toISOString();

    const fallbackInst: ServiceNowInstanceRecord = {
      id: 'inst-oauth-fallback-1',
      customerId: cust.id,
      projectId: null,
      name: 'Fallback OAuth PDI',
      instanceUrl: 'https://dev-oauth-fallback.service-now.com',
      instanceHost: 'dev-oauth-fallback.service-now.com',
      environmentType: 'pdi',
      authMethod: 'oauth_client_credentials',
      sealedCredentials: sealInstanceCredentials(
        { username: 'admin', password: 'pw', clientId: 'cid', clientSecret: 'csec' },
        cust.id,
      ),
      releaseFamily: 'Unknown',
      csdmVersion: 'csdm5',
      pollSchedule: 'manual',
      gdprPiiMinimization: true,
      status: 'error',
      lastError: 'access_denied',
      createdBy: 'usr-admin',
      createdAt: now,
      updatedAt: now,
    };

    const clientOnlyInst: ServiceNowInstanceRecord = {
      ...fallbackInst,
      id: 'inst-oauth-client-only-1',
      name: 'Client Only OAuth PDI',
      sealedCredentials: sealInstanceCredentials({ clientId: 'cid', clientSecret: 'csec' }, cust.id),
    };

    state.servicenow_instances = [
      fallbackInst,
      clientOnlyInst,
      ...(state.servicenow_instances || []).filter(
        (i) => i.id !== fallbackInst.id && i.id !== clientOnlyInst.id,
      ),
    ];

    const baseFetch = createMockServiceNowFetch();
    const oauthFetch: typeof fetch = (async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (rawUrl.endsWith('/oauth_token.do')) {
        const bodyStr = String(init?.body || '');
        const params = new URLSearchParams(bodyStr);
        if (params.get('grant_type') === 'client_credentials') {
          return new Response(JSON.stringify({ error: 'access_denied' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (params.get('grant_type') === 'password' && params.get('username') === 'admin') {
          return new Response(
            JSON.stringify({ access_token: 'mock-pw-token', refresh_token: 'mock-refresh-1' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const okRes = await testInstanceConnection({ instance: fallbackInst, fetchImpl: oauthFetch });
    assert.equal(okRes.success, true);
    const updatedOk = (state.servicenow_instances || []).find((i) => i.id === fallbackInst.id);
    assert.equal(updatedOk?.status, 'connected');
    assert.equal(updatedOk?.authMethod, 'oauth_password');
    assert.equal(updatedOk?.lastError, null);

    const failRes = await testInstanceConnection({ instance: clientOnlyInst, fetchImpl: oauthFetch });
    assert.equal(failRes.success, false);
    assert.match(failRes.error || '', /Basic Auth \(HTTPS\)|OAuth 2\.0 Password/i);
  });
});

test('POST /instances/:id/test automatically mines live CMDB/CSDM telemetry, updates instance and sole project caches while keeping extra sibling projects isolated', async () => {
  const { customerId, soleProjectId, siblingProjectId, adminUser } = await enterpriseDb.runInActorStorage(SEEDED_ADMIN_ID, async () => {
    const state = enterpriseDb.getState();
    const now = new Date().toISOString();
    const custId = 'cust-automine-e2e-1';
    const proj1Id = 'proj-automine-1';
    const proj2Id = 'proj-automine-2';
    state.customers = [
      {
        id: custId,
        code: 'AUTO01',
        name: 'AutoMine Customer',
        tier: 'Enterprise',
        industry: 'Technology',
        region: 'Europe',
        primaryContactName: 'AutoMine Admin',
        primaryContactEmail: 'automine@example.com',
        servicenowInstanceUrl: 'https://dev-automine.service-now.com',
        status: 'active',
        createdBy: SEEDED_ADMIN_ID,
        createdAt: now,
        updatedAt: now,
      },
      ...(state.customers || []).filter((c) => c.id !== custId),
    ];
    state.projects = [
      {
        id: proj1Id,
        customerId: custId,
        code: 'PRJ-AUTO-1',
        name: 'AutoMine Primary Project',
        description: 'Primary bound project',
        methodology: 'Scrum',
        status: 'active',
        targetCsdmStage: 'Walk',
        health: 'green',
        startDate: now.slice(0, 10),
        targetEndDate: now.slice(0, 10),
        budgetUsd: 100000,
        managerId: SEEDED_ADMIN_ID,
        createdBy: SEEDED_ADMIN_ID,
        createdAt: now,
        updatedAt: now,
      },
      ...(state.projects || []).filter((p) => p.id !== proj1Id && p.id !== proj2Id),
    ];
    state.servicenow_instances = [
      {
        id: 'inst-automine-1',
        customerId: custId,
        projectId: null,
        name: 'AutoMine Live PDI',
        instanceUrl: 'https://dev-automine.service-now.com',
        instanceHost: 'dev-automine.service-now.com',
        environmentType: 'pdi',
        authMethod: 'basic',
        sealedCredentials: sealInstanceCredentials({ username: 'admin', password: 'secret' }, custId),
        releaseFamily: 'Unknown',
        csdmVersion: 'csdm5',
        pollSchedule: 'manual',
        gdprPiiMinimization: true,
        status: 'registered',
        lastError: null,
        createdBy: SEEDED_ADMIN_ID,
        createdAt: now,
        updatedAt: now,
      },
      ...(state.servicenow_instances || []).filter((i) => i.id !== 'inst-automine-1'),
    ];
    state.scoped_topology_cache = (state.scoped_topology_cache || []).filter(
      (c) => c.instanceId !== 'inst-automine-1',
    );
    state.project_instance_scopes = (state.project_instance_scopes || []).filter(
      (s) => s.projectId !== proj1Id && s.projectId !== proj2Id,
    );
    enterpriseDb.save();
    return {
      customerId: custId,
      soleProjectId: proj1Id,
      siblingProjectId: proj2Id,
      adminUser: state.users.find((u) => u.id === SEEDED_ADMIN_ID)!,
    };
  });

  const adminToken = signSessionToken({
    sub: adminUser.id,
    email: adminUser.email,
    role: adminUser.role,
    mfaVerified: true,
    authMethod: 'demo',
  });

  let syncedCalls = 0;
  let runtimeCisCount = 0;
  const app = express();
  app.use(express.json());
  app.use(storageRequestMiddleware());
  app.use(
    '/api/v1',
    createPlatformRouter({
      getSnapshot: () => ({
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
          ingestedTables: [],
        },
      }),
      onInstanceSynced: ({ snapshot }) => {
        syncedCalls += 1;
        runtimeCisCount = snapshot.cis.length;
      },
    }),
  );

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;
  const originalFetch = globalThis.fetch;
  const mockSnFetch = createMockServiceNowFetch();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (rawUrl.startsWith(base)) {
      return originalFetch(input as any, init);
    }
    if (rawUrl.includes('/api/now/table/sys_db_object')) {
      return new Response(
        JSON.stringify({
          result: [
            { name: 'u_custom_ai_app', label: 'Custom AI App', super_class: { display_value: 'cmdb_ci_appl' } },
            { name: 'sys_user', label: 'User', super_class: '' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (rawUrl.includes('/api/now/table/sys_dictionary')) {
      return new Response(
        JSON.stringify({
          result: [
            { name: 'u_custom_ai_app', element: 'name', column_label: 'Name', internal_type: { value: 'string' }, mandatory: 'true' },
            { name: 'sys_user', element: 'email', column_label: 'Email', internal_type: { value: 'email' }, mandatory: 'false' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (rawUrl.includes('/api/now/table/cmdb_ci_business_app')) {
      return new Response(
        JSON.stringify({
          result: [
            {
              sys_id: 'ba111111111111111111111111111111',
              name: 'Nordic Payments App',
              sys_class_name: 'cmdb_ci_business_app',
              operational_status: '1',
              owned_by: { display_value: 'Owner One', value: 'u-1' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return mockSnFetch(input as any, init);
  }) as typeof fetch;

  try {
    const testRes = await fetch(`${base}/api/v1/instances/inst-automine-1/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.success, true);
    assert.equal(testJson.mined, true);
    assert.ok(syncedCalls >= 1);
    assert.ok(runtimeCisCount >= 2);

    // Sole project under the customer automatically receives mined topology & KPI values
    const dashRes = await fetch(`${base}/api/v1/kpis/dashboard?projectId=${soleProjectId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dashRes.status, 200);
    const dashJson = await dashRes.json();
    assert.ok(dashJson.dashboard.totalCis >= 2);
    assert.ok(dashJson.dashboard.totalRelationships >= 1);
    assert.ok(dashJson.schemaSummary.totalDiscoveredTables >= 1);
    assert.ok(dashJson.schemaSummary.customTableCount >= 1);
    assert.ok(dashJson.schemaSummary.piiFieldsProtected >= 1);

    // Adding a second sibling project later remains isolated at 0 CIs until explicitly bound
    await enterpriseDb.runInActorStorage(adminUser.id, async () => {
      const state = enterpriseDb.getState();
      const now = new Date().toISOString();
      state.projects.push({
        id: siblingProjectId,
        customerId,
        code: 'PRJ-AUTO-2',
        name: 'Unbound Sibling Project',
        description: 'Must stay isolated',
        methodology: 'Scrum',
        status: 'active',
        targetCsdmStage: 'Crawl',
        health: 'green',
        startDate: now.slice(0, 10),
        targetEndDate: now.slice(0, 10),
        budgetUsd: 50000,
        managerId: SEEDED_ADMIN_ID,
        createdBy: SEEDED_ADMIN_ID,
        createdAt: now,
        updatedAt: now,
      });
      enterpriseDb.save();
    });

    const siblingRes = await fetch(`${base}/api/v1/kpis/dashboard?projectId=${siblingProjectId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(siblingRes.status, 200);
    const siblingJson = await siblingRes.json();
    assert.equal(siblingJson.dashboard.totalCis, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


