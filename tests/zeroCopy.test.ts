import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRouteRequirement } from '../src/server/legacyRouteGuard.ts';
import { isAssessmentBlockedRoute, isServiceNowWriteRoute } from '../src/server/serviceNowWriteSettings.ts';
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
} from '../src/server/zeroCopyEngine.ts';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('zero-copy routes: RBAC policy and Assessment Mode read-only safety', () => {
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/zero-copy'), 'canManageCmdbAndPdi');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/pdi/zero-copy/tasks'), 'auth');
  assert.equal(
    legacyRouteRequirement('GET', '/api/v1/pdi/zero-copy/blast-radius/0123456789abcdef0123456789abcdef'),
    'auth',
  );
  assert.equal(isServiceNowWriteRoute('POST', '/api/v1/pdi/zero-copy'), null);
  assert.equal(isAssessmentBlockedRoute('POST', '/api/v1/pdi/zero-copy'), false);
});

test('zero-copy input validators: sys_id, category, pagination bounds and search sanitization', () => {
  const validHex = '0123456789ABCDEF0123456789abcdef';
  assert.equal(normalizeCiSysId(validHex), validHex.toLowerCase());
  assert.equal(normalizeCiSysId(`sn-${validHex}`), validHex.toLowerCase());
  assert.equal(normalizeCiSysId('invalid-id^OR1=1'), null);
  assert.equal(normalizeCiSysId('12345'), null);

  assert.equal(validateZeroCopyCategory('dedup'), 'dedup');
  assert.equal(validateZeroCopyCategory('UNKNOWN'), 'all');

  assert.equal(clampZeroCopyLimit(100, 25, 50), 50);
  assert.equal(clampZeroCopyLimit(-5, 25, 50), 25);
  assert.equal(clampZeroCopyOffset(-10), 0);
  assert.equal(clampZeroCopyOffset(50), 50);

  assert.equal(sanitizeSearchTerm('srv-01^ORnameLIKEadmin'), 'srv-01 ORnameLIKEadmin');
});

test('runStatelessZeroCopyAssessment computes instance-wide KPIs with zero cached raw rows', async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/api/now/stats/cmdb_ci') && url.includes('sysparm_group_by=sys_class_name')) {
      return mockJsonResponse({
        result: [
          { stats: { count: '300' }, groupby_fields: [{ value: 'cmdb_ci_server', display_value: 'Server' }] },
          { stats: { count: '200' }, groupby_fields: [{ value: 'cmdb_ci_service_business', display_value: 'Business Service' }] },
        ],
      });
    }
    if (url.includes('/api/now/stats/cmdb_ci') && url.includes('sysparm_group_by=discovery_source')) {
      return mockJsonResponse({
        result: [{ stats: { count: '400' }, groupby_fields: [{ value: 'ServiceNow', display_value: 'ServiceNow' }] }],
      });
    }
    if (url.includes('/api/now/stats/cmdb_ci')) {
      if (url.includes('owned_byISNOTEMPTY') && url.includes('support_groupISNOTEMPTY')) {
        return mockJsonResponse({ result: { stats: { count: '400' } } });
      }
      if (url.includes('owned_byISEMPTY')) return mockJsonResponse({ result: { stats: { count: '100' } } });
      if (url.includes('owned_by.active=false')) return mockJsonResponse({ result: { stats: { count: '12' } } });
      if (url.includes('support_groupISEMPTY')) return mockJsonResponse({ result: { stats: { count: '50' } } });
      if (url.includes('managed_by_groupISEMPTY')) return mockJsonResponse({ result: { stats: { count: '40' } } });
      if (url.includes('sys_updated_on')) return mockJsonResponse({ result: { stats: { count: '25' } } });
      if (url.includes('life_cycle_stageISNOTEMPTY')) return mockJsonResponse({ result: { stats: { count: '350' } } });
      if (url.includes('discovery_sourceISNOTEMPTY')) return mockJsonResponse({ result: { stats: { count: '400' } } });
      return mockJsonResponse({ result: { stats: { count: '500' } } });
    }
    if (url.includes('/api/now/stats/cmdb_rel_ci')) return mockJsonResponse({ result: { stats: { count: '750' } } });
    if (url.includes('/api/now/stats/reconcile_duplicate_task')) return mockJsonResponse({ result: { stats: { count: '4' } } });
    if (url.includes('/api/now/stats/cert_task')) return mockJsonResponse({ result: { stats: { count: '9' } } });
    if (url.includes('/api/now/stats/incident')) {
      return mockJsonResponse({ result: { stats: { count: url.includes('priorityIN1%2C2') ? '2' : '7' } } });
    }
    if (url.includes('/api/now/stats/problem')) return mockJsonResponse({ result: { stats: { count: '3' } } });
    if (url.includes('/api/now/stats/change_request')) return mockJsonResponse({ result: { stats: { count: '5' } } });
    if (url.includes('/api/now/stats/em_alert')) return mockJsonResponse({ result: { stats: { count: '6' } } });
    if (url.includes('/api/now/stats/')) return mockJsonResponse({ result: { stats: { count: '10' } } });

    if (url.includes('/api/now/table/cmdb_ci')) {
      return mockJsonResponse({
        result: [
          {
            sys_id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            name: 'prod-core-db-01',
            sys_class_name: 'cmdb_ci_database',
            owned_by: '',
            support_group: 'DBA Team',
            sys_updated_on: '2026-01-01 00:00:00',
          },
        ],
      });
    }
    return mockJsonResponse({ result: [] });
  }) as typeof fetch;

  const snap = await runStatelessZeroCopyAssessment({
    baseUrl: 'https://dev12345.service-now.com',
    authHeader: 'Bearer test-token',
    version: 'Zurich',
    fetchImpl: mockFetch,
  });

  assert.equal(snap.success, true);
  assert.equal(snap.mode, 'stateless_zero_copy');
  assert.equal(snap.benchmark.cachedInMemoryRows, 0);
  assert.equal(snap.kpis.totalCis, 500);
  assert.equal(snap.kpis.totalRelationships, 750);
  assert.equal(snap.kpis.completenessPercent, 80);
  assert.equal(snap.kpis.missingOwnerCount, 100);
  assert.equal(snap.kpis.staleOver90dCount, 25);
  assert.equal(snap.kpis.openDedupTasksCount, 4);
  assert.equal(snap.kpis.openCertTasksCount, 9);
  assert.equal(snap.ciSearchOptions.length, 1);
  assert.equal(snap.ingestedTables.every((t) => t.sampleRecords === undefined), true);
  assert.equal(snap.ingestedTables.every((t) => (t.coverage?.rowsRead ?? 0) === 0), true);
});

test('fetchZeroCopyBlastRadius performs live 1-2 hop traversal and rejects malformed sys_id', async () => {
  const rootId = '11111111111111111111111111111111';
  const appId = '22222222222222222222222222222222';
  const bizId = '33333333333333333333333333333333';
  const dbId = '44444444444444444444444444444444';

  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes(`/api/now/table/cmdb_ci/${rootId}`)) {
      return mockJsonResponse({
        result: {
          sys_id: rootId,
          name: 'app-node-01',
          sys_class_name: 'cmdb_ci_linux_server',
          owned_by: 'Alice',
          support_group: 'Platform SRE',
        },
      });
    }
    if (url.includes('/api/now/table/cmdb_rel_ci')) {
      if (url.includes(`parent%3D${rootId}`)) {
        return mockJsonResponse({
          result: [
            {
              parent: { value: appId, display_value: 'Payments App Service' },
              child: { value: rootId, display_value: 'app-node-01' },
              type: { display_value: 'Depends on::Used by' },
              'parent.sys_class_name': { value: 'cmdb_ci_service_discovered', display_value: 'cmdb_ci_service_discovered' },
            },
            {
              parent: { value: rootId, display_value: 'app-node-01' },
              child: { value: dbId, display_value: 'payments-pg-01' },
              type: { display_value: 'Depends on::Used by' },
              'child.sys_class_name': { value: 'cmdb_ci_database', display_value: 'cmdb_ci_database' },
            },
          ],
        });
      }
      if (url.includes(`childIN${appId}`)) {
        return mockJsonResponse({
          result: [
            {
              parent: { value: bizId, display_value: 'Retail Banking Service' },
              child: { value: appId, display_value: 'Payments App Service' },
              type: { display_value: 'Contains::Contained by' },
              'parent.sys_class_name': { value: 'cmdb_ci_service_business', display_value: 'cmdb_ci_service_business' },
            },
          ],
        });
      }
      return mockJsonResponse({ result: [] });
    }
    if (url.includes('/api/now/table/incident')) {
      return mockJsonResponse({
        result: [
          {
            sys_id: '9999',
            number: 'INC0010099',
            short_description: 'High latency on payments node',
            priority: '1 - Critical',
            state: 'In Progress',
            cmdb_ci: { value: rootId, display_value: 'app-node-01' },
          },
        ],
      });
    }
    return mockJsonResponse({ result: [] });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      fetchZeroCopyBlastRadius({
        baseUrl: 'https://dev12345.service-now.com',
        authHeader: 'Bearer test',
        ciIdOrSysId: 'bad-id',
        fetchImpl: mockFetch,
      }),
    (err: any) => err.statusCode === 400,
  );

  const blast = await fetchZeroCopyBlastRadius({
    baseUrl: 'https://dev12345.service-now.com',
    authHeader: 'Bearer test',
    ciIdOrSysId: `sn-${rootId}`,
    fetchImpl: mockFetch,
  });

  assert.equal(blast.rootCiName, 'app-node-01');
  assert.equal(blast.upstreamCis.length, 2);
  assert.equal(blast.downstreamCis.length, 1);
  assert.equal(blast.maxCascadeDepth, 2);
  assert.equal(blast.activeIncidents.length, 1);
  assert.equal(blast.telemetry.cachedInMemoryRows, 0);

  const taskPage = await fetchZeroCopyTasks({
    baseUrl: 'https://dev12345.service-now.com',
    authHeader: 'Bearer test',
    category: 'incidents',
    limit: 10,
    offset: 0,
    fetchImpl: mockFetch,
  });
  assert.equal(taskPage.tasks.length, 1);
  assert.equal(taskPage.telemetry.cachedInMemoryRows, 0);
});

test('buildCachedScanBenchmark records Option 1 metrics cleanly', () => {
  const b = buildCachedScanBenchmark({
    durationMs: 4200,
    apiCallsCount: 165,
    rowsTransferred: 1850,
    approxPayloadKb: 940.5,
    cachedInMemoryRows: 1800,
    cisCount: 400,
    relationshipsCount: 600,
    completenessPercent: 78.5,
    missingOwnerCount: 45,
    staleOver90dCount: 18,
    openDedupTasksCount: 4,
    openIncidentsCount: 7,
    openProblemsCount: 3,
    openChangesCount: 5,
    openAlertsCount: 6,
    tableReachabilityRawPercent: 85.2,
    tableReachabilityAdjustedPercent: 92.4,
    reachableTablesCount: 46,
    catalogTablesCount: 54,
    scanSummary: {
      scannedAt: '2026-12-06 21:00:00',
      newlyDiscoveredTables: [],
      totalTablesChecked: 54,
      populatedTablesCount: 30,
      discoveredRelTypesCount: 8,
      newIssuesCount: 112,
      notes: [],
    },
  });
  assert.equal(b.mode, 'cached_scan');
  assert.equal(b.cachedInMemoryRows, 1800);
  assert.equal(b.durationMs, 4200);
});
