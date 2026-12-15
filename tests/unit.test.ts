import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRouteRequirement } from '../src/server/legacyRouteGuard.ts';
import { ROLE_PERMISSIONS_MATRIX } from '../src/types/enterprise.ts';
import { checkDateRange, checkName, validateProjectPatch } from '../src/server/validation.ts';
import { runGuarded, setErrorNotifier } from '../src/services/submitGuard.ts';
import { getAvailableBusinessApps } from '../src/services/graphHelpers.ts';
import { isDemoLoginEnabled, getAppEnv } from '../src/server/enterpriseRoutes.ts';

test('legacy route policy: health and OAuth callback are public, everything else needs a session', () => {
  assert.equal(legacyRouteRequirement('GET', '/api/health'), 'public');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/pdi/oauth/callback'), 'public');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/pdi/oauth/callback/'), 'public');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/cmdb/cis'), 'auth');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/pdi/status'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/test-connection'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/auto-connect'), 'auth');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/ai/decision-intelligence/payload'), 'auth');
  assert.equal(legacyRouteRequirement('GET', '/API/V1/PDI/status'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/Api/v1/Pdi/Provision-Execute'), 'canProvisionPdi');
});

test('legacy route policy: writes need the matching role permission', () => {
  assert.equal(legacyRouteRequirement('PATCH', '/api/v1/cmdb/cis/abc'), 'canManageCmdbAndPdi');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/ingest-offline'), 'canManageCmdbAndPdi');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/connect'), 'canConfigureServiceNowInstances');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/disconnect'), 'canConfigureServiceNowInstances');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/confirm-framework'), 'canConfigureServiceNowInstances');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/oauth/token'), 'canConfigureServiceNowInstances');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/provision-preview'), 'canProvisionPdi');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/pdi/provision-execute'), 'canProvisionPdi');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/simulation/chaos'), 'canRunChaos');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/simulation/resolve'), 'canRunChaos');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/governance/remediate-health'), 'canRemediateIre');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/decision-intelligence'), 'canRunAiAdvisor');

  assert.equal(ROLE_PERMISSIONS_MATRIX.admin.canConfigureServiceNowInstances, true);
  assert.equal(ROLE_PERMISSIONS_MATRIX.admin.canProvisionPdi, true);
  assert.equal(ROLE_PERMISSIONS_MATRIX.cmdb_consultant.canConfigureServiceNowInstances, false);
  assert.equal(ROLE_PERMISSIONS_MATRIX.cmdb_consultant.canProvisionPdi, false);
  assert.equal(ROLE_PERMISSIONS_MATRIX.project_manager.canConfigureServiceNowInstances, false);
  assert.equal(ROLE_PERMISSIONS_MATRIX.viewer.canConfigureServiceNowInstances, false);
});

test('legacy route policy: enterprise-router paths are left to the enterprise router', () => {
  assert.equal(legacyRouteRequirement('GET', '/api/v1/customers'), null);
  assert.equal(legacyRouteRequirement('POST', '/api/v1/auth/microsoft/initiate'), null);
  assert.equal(legacyRouteRequirement('GET', '/api/v1/governance/table-exceptions'), null);
  assert.equal(legacyRouteRequirement('GET', '/'), null);
});

test('date range and name validation', () => {
  assert.equal(checkDateRange('2027-01-01', '2027-02-01'), null);
  assert.match(checkDateRange('2027-02-01', '2027-01-01') || '', /cannot be before/);
  assert.match(checkDateRange('not-a-date', '2027-01-01') || '', /valid/);
  assert.equal(checkDateRange(undefined, undefined), null);
  assert.match(checkName('') || '', /required/);
  assert.match(checkName('x'.repeat(201)) || '', /200/);
  assert.equal(checkName('ok'), null);
});

test('project patch validation checks against stored dates', () => {
  const current = { startDate: '2027-01-01', targetEndDate: '2027-06-30' };
  assert.equal(validateProjectPatch(current, { description: 'x' }), null);
  assert.match(validateProjectPatch(current, { targetEndDate: '2026-12-01' }) || '', /before/);
  assert.match(validateProjectPatch(current, { budgetUsd: -5000 }) || '', /Budget/);
  assert.match(validateProjectPatch(current, { name: '   ' }) || '', /required/);
});

test('runGuarded ignores a second call while the first is in flight and reports errors', async () => {
  const messages: string[] = [];
  setErrorNotifier((m) => messages.push(m));
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const first = runGuarded('k', async () => {
    calls++;
    await gate;
  });
  const second = await runGuarded('k', async () => {
    calls++;
  });
  release();
  assert.equal(await first, true);
  assert.equal(second, false);
  assert.equal(calls, 1);

  const failed = await runGuarded('k2', async () => {
    throw new Error('HTTP 500');
  }, 'Add risk');
  assert.equal(failed, false);
  assert.deepEqual(messages, ['Add risk failed: HTTP 500']);
  // key is released after failure
  assert.equal(await runGuarded('k2', async () => {}), true);
});

test('servers are never offered as business applications', () => {
  const server = { id: 's1', name: 'linux-01', category: 'linux_server', tier: 5 } as any;
  const app = { id: 'a1', name: 'Payroll', category: 'business_application', tier: 2 } as any;
  assert.deepEqual(getAvailableBusinessApps([server]), []);
  assert.deepEqual(getAvailableBusinessApps([server, app]).map((c) => c.id), ['a1']);
});

test('demo login: on by default in dev/test/staging (incl. App Service), never in production', () => {
  const keys = ['NODE_ENV', 'APP_ENV', 'DEMO_LOGIN', 'WEBSITE_SITE_NAME', 'ENTRA_TENANT_ID', 'ENTRA_CLIENT_ID', 'ENTRA_CLIENT_SECRET', 'APP_URL', 'SESSION_SECRET'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const set = (env: Record<string, string>) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, env);
  };
  try {
    set({ NODE_ENV: 'production' });
    assert.equal(isDemoLoginEnabled(), false, 'production build without APP_ENV stays off');
    for (const NODE_ENV of ['development', 'test']) {
      set({ NODE_ENV });
      assert.equal(isDemoLoginEnabled(), true, `on by default for a local run under NODE_ENV=${NODE_ENV}`);
    }
    for (const APP_ENV of ['development', 'test', 'staging']) {
      set({ NODE_ENV: 'production', APP_ENV, WEBSITE_SITE_NAME: 'ci-compass-staging' });
      assert.equal(isDemoLoginEnabled(), true, `on by default when APP_ENV=${APP_ENV}`);
      for (const off of ['false', '0', 'off']) {
        set({ NODE_ENV: 'production', APP_ENV, DEMO_LOGIN: off });
        assert.equal(isDemoLoginEnabled(), false, `DEMO_LOGIN=${off} switches it off under ${APP_ENV}`);
      }
    }
    set({ DEMO_LOGIN: 'true' });
    assert.equal(getAppEnv(), 'development');
    assert.equal(isDemoLoginEnabled(), true, 'local dev');
    set({ WEBSITE_SITE_NAME: 'ci-compass' });
    assert.equal(isDemoLoginEnabled(), false, 'App Service without APP_ENV counts as production');
    set({ DEMO_LOGIN: 'true', WEBSITE_SITE_NAME: 'ci-compass' });
    assert.equal(getAppEnv(), 'production', 'App Service without APP_ENV counts as production');
    assert.equal(isDemoLoginEnabled(), false);
    set({ DEMO_LOGIN: 'true', WEBSITE_SITE_NAME: 'ci-compass', APP_ENV: 'staging' });
    assert.equal(isDemoLoginEnabled(), true, 'staging App Service may opt in');
    set({ DEMO_LOGIN: 'true', APP_ENV: 'production' });
    assert.equal(isDemoLoginEnabled(), false, 'never in production');
    set({ APP_ENV: 'production', NODE_ENV: 'development' });
    assert.equal(isDemoLoginEnabled(), false, 'never in production, even for a dev build');
    set({ DEMO_LOGIN: 'true', APP_ENV: 'prod' });
    assert.equal(getAppEnv(), 'production', 'unknown APP_ENV counts as production');
    assert.equal(isDemoLoginEnabled(), false);
    set({ APP_ENV: 'prod' });
    assert.equal(isDemoLoginEnabled(), false, 'unknown APP_ENV without DEMO_LOGIN stays off');
    set({
      DEMO_LOGIN: 'true',
      APP_ENV: 'test',
      ENTRA_TENANT_ID: '11111111-2222-4333-8444-555555555555',
      ENTRA_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ENTRA_CLIENT_SECRET: 'test-only',
      APP_URL: 'https://ci-compass.example.test',
      SESSION_SECRET: 'x',
    });
    assert.equal(isDemoLoginEnabled(), true, 'can run next to Entra while testing');
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('CMDB_CSDM_BUNDLES contains schema metadata only with no fabricated counts', async () => {
  const { CMDB_CSDM_BUNDLES } = await import('../src/data/cmdbCsdmBundles.ts');
  assert.ok(CMDB_CSDM_BUNDLES.length >= 8);
  for (const b of CMDB_CSDM_BUNDLES) {
    assert.equal((b as unknown as Record<string, unknown>).defaultStatNumber, undefined);
    assert.equal((b as unknown as Record<string, unknown>).comparisonBars, undefined);
    assert.ok(b.tables.length > 0);
    for (const t of b.tables) {
      assert.equal((t as unknown as Record<string, unknown>).sampleRecordCount, undefined);
    }
  }
});

