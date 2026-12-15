/**
 * Boots the production build (dist/server.cjs) in a scratch directory with no .env, so it never
 * reaches a real ServiceNow instance and exercises auth, RBAC and validation over HTTP + WebSocket.
 * Run `npm run build` first (npm test does this).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createTestDatabase, hasTestPg, serverDbEnv, TestDatabase } from './helpers/pg.ts';
import { startMockEntra, MockEntra } from './helpers/mockEntra.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER = path.join(ROOT, 'dist', 'server.cjs');

interface Booted {
  proc: ChildProcess;
  base: string;
  dir: string;
}

const PORT_BASE = 3900 + Math.floor(Math.random() * 450);
let bootCount = 0;
const testDbs: TestDatabase[] = [];

// Storage: a fresh PostgreSQL database per server when TEST_PG_ADMIN_URL is set, else embedded
// PostgreSQL 16 (PGlite) in each server's temporary scratch directory.
async function storageEnv(): Promise<Record<string, string>> {
  if (!hasTestPg) return { STORAGE_BACKEND: 'pglite', ALLOW_EMBEDDED_PG: 'true', SEED_DEMO_DATA: 'true' };
  const db = await createTestDatabase();
  testDbs.push(db);
  return serverDbEnv(db);
}

async function boot(env: Record<string, string>, reuseDir?: string): Promise<Booted> {
  assert.ok(fs.existsSync(SERVER), 'dist/server.cjs missing: run `npm run build` first');
  const storage = await storageEnv();
  const dir = reuseDir || fs.mkdtempSync(path.join(os.tmpdir(), 'csdm-it-'));
  // Distinct ports per boot (several servers run at once); random base avoids clashes between runs.
  const port = PORT_BASE + bootCount++;
  const cleanEnv: Record<string, string> = { PATH: process.env.PATH || '', HOME: process.env.HOME || dir };
  const proc = spawn(process.execPath, [SERVER], {
    cwd: dir,
    env: { ...cleanEnv, NODE_ENV: 'production', PORT: String(port), ...storage, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout!.on('data', (d) => (log += d));
  proc.stderr!.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return { proc, base, dir };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error(`server did not start:\n${log}`);
}

async function stop(b: Booted | undefined, keepDir = false): Promise<void> {
  if (!b) return;
  if (b.proc.exitCode === null && b.proc.signalCode === null) {
    const exited = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          b.proc.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        resolve();
      }, 2500);
      b.proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    try {
      b.proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    await exited;
  }
  b.proc.stdout?.destroy();
  b.proc.stderr?.destroy();
  if (!keepDir) {
    try {
      fs.rmSync(b.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      /* ignore locked Windows temp dir */
    }
  }
}

async function json(base: string, method: string, url: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, ct, data: ct.includes('json') ? await r.json() : await r.text() };
}

async function demoLogin(base: string, email: string): Promise<string> {
  const init = await json(base, 'POST', '/api/v1/auth/microsoft/initiate', { email });
  assert.equal(init.status, 200, JSON.stringify(init.data));
  const code = init.data.totpSetup.sandboxLiveCode;
  assert.match(code, /^\d{6}$/);
  const ver = await json(base, 'POST', '/api/v1/auth/mfa/verify', { challengeId: init.data.challengeId, code });
  assert.equal(ver.status, 200);
  return ver.data.token;
}

let demo: Booted | undefined;
const E2E_CLIENT = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const ENTRA_TENANT = '11111111-2222-4333-8444-555555555555';
let adminToken = '';
let viewerToken = '';
let consultantToken = '';

before(async () => {
  // Fake env PDI secrets on an unresolvable host: used to prove they are never sent elsewhere.
  demo = await boot({
    DEMO_LOGIN: 'true',
    SESSION_SECRET: 'test-only-demo-session-secret',
    CREDENTIAL_SEAL_KEY: 'test-only-seal-key-value-32-bytes',
    SERVICENOW_INSTANCE_URL: 'https://pdi.example.invalid',
    SERVICENOW_CLIENT_ID: 'env-client-id',
    SERVICENOW_CLIENT_SECRET: 'env-client-secret',
    SERVICENOW_USERNAME: 'env-admin',
    SERVICENOW_PASSWORD: 'env-password',
  });
  adminToken = await demoLogin(demo.base, 'admin@ci-compass.local');
  // Signed in up front: sign-in is rate limited per client, so tests should not add logins later.
  consultantToken = await demoLogin(demo.base, 'cmdb.architect@ci-compass.local');
  viewerToken = await demoLogin(demo.base, 'executive.viewer@ci-compass.local');
});

after(async () => {
  await stop(demo);
  await new Promise((r) => setTimeout(r, 200));
  for (const db of testDbs) await db.drop().catch(() => undefined);
});

test('health is public', async () => {
  const r = await json(demo!.base, 'GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.status, 'operational');
});

test('CMDB / PDI / simulation / AI routes reject anonymous callers', async () => {
  const cases: [string, string][] = [
    ['GET', '/api/v1/cmdb/cis'],
    ['GET', '/api/v1/cmdb/relationships'],
    ['GET', '/api/v1/pdi/status'],
    ['GET', '/api/v1/governance/state'],
    ['GET', '/api/v1/ai/decision-intelligence/payload'],
    ['POST', '/api/v1/pdi/ingest-offline'],
    ['POST', '/api/v1/pdi/provision-execute'],
    ['POST', '/api/v1/pdi/connect'],
    ['POST', '/api/v1/simulation/chaos'],
    ['POST', '/api/v1/simulation/resolve'],
    ['POST', '/api/v1/governance/remediate-health'],
    ['POST', '/api/v1/ai/decision-intelligence'],
    ['GET', '/api/v1/assurance/scores'],
    ['POST', '/api/v1/assurance/scores'],
    ['GET', '/api/v1/assurance/consent'],
    ['PUT', '/api/v1/assurance/consent'],
    ['PATCH', '/api/v1/cmdb/cis/x'],
  ];
  for (const [m, u] of cases) {
    const r = await json(demo!.base, m, u, m === 'GET' ? undefined : {});
    assert.equal(r.status, 401, `${m} ${u} -> ${r.status}`);
  }
});

test('signed-in users can read; viewers cannot write', async () => {
  const read = await json(demo!.base, 'GET', '/api/v1/cmdb/cis', undefined, viewerToken);
  assert.equal(read.status, 200);
  for (const [m, u] of [
    ['POST', '/api/v1/pdi/ingest-offline'],
    ['POST', '/api/v1/simulation/chaos'],
    ['POST', '/api/v1/simulation/resolve'],
    ['POST', '/api/v1/pdi/provision-execute'],
    ['POST', '/api/v1/governance/remediate-health'],
  ]) {
    const r = await json(demo!.base, m, u, {}, viewerToken);
    assert.equal(r.status, 403, `${m} ${u} -> ${r.status}`);
  }
  const adminResolve = await json(demo!.base, 'POST', '/api/v1/simulation/resolve', {}, adminToken);
  assert.equal(adminResolve.status, 200);
});

test('assurance: offline JSON ingestion is removed, scores require live CMDB telemetry and viewers cannot write', async () => {
  const records = [
    { sys_id: 'aaa1', name: 'Zebra Payments Service', sys_class_name: 'cmdb_ci_service_business', owned_by: 'Pat Q', busines_criticality: '1 - most critical', vendor: 'Acme' },
    { sys_id: 'aaa2', name: 'zebra-db-01', sys_class_name: 'cmdb_ci_db_instance' },
  ];
  const ingest = await json(demo!.base, 'POST', '/api/v1/pdi/ingest-offline', { tableName: 'cmdb_ci', records, syncMode: 'replace' }, adminToken);
  assert.equal(ingest.status, 404, 'offline JSON ingestion route is removed');
  const history = await json(demo!.base, 'GET', '/api/v1/assurance/scores', undefined, viewerToken);
  assert.equal(history.status, 200);
  const raw = JSON.stringify(history.data);
  for (const leak of ['Zebra', 'zebra-db-01', 'Pat Q', 'aaa1']) assert.ok(!raw.includes(leak), `score history leaks ${leak}`);
  const viewerSave = await json(demo!.base, 'POST', '/api/v1/assurance/scores', {}, viewerToken);
  assert.equal(viewerSave.status, 403);
  const adminSave = await json(demo!.base, 'POST', '/api/v1/assurance/scores', {}, adminToken);
  assert.equal(adminSave.status, 409, 'no live CMDB data is loaded without a connected ServiceNow instance');
});

test('assurance: pooling consent is admin-only and refused for reference data', async () => {
  const consultantPut = await json(demo!.base, 'PUT', '/api/v1/assurance/consent', { pooling: true, contractReference: 'MSA 1 cl. 12' }, viewerToken);
  assert.equal(consultantPut.status, 403);
  const before = await json(demo!.base, 'GET', '/api/v1/assurance/scores', undefined, viewerToken);
  assert.equal(before.data.benchmark.youConsented, false);
  // No live instance is connected in this run (offline imports are not live), so consent is refused:
  // reference and offline data can never be pooled. Validation itself is unit-tested.
  const r = await json(demo!.base, 'PUT', '/api/v1/assurance/consent', { pooling: true, contractReference: 'MSA 1 cl. 12' }, adminToken);
  assert.equal(r.status, 409);
  assert.equal(before.data.consent, null);
});

test('external AI review is off unless an operator opts in', async () => {
  const r = await json(demo!.base, 'POST', '/api/v1/ai/decision-intelligence', {}, adminToken);
  assert.equal(r.status, 403);
  assert.equal(r.data.code, 'EXTERNAL_AI_DISABLED');
});

test('unknown API paths return JSON 404, not the SPA', async () => {
  const r = await json(demo!.base, 'GET', '/api/v1/does-not-exist', undefined, adminToken);
  assert.equal(r.status, 404);
  assert.match(r.ct, /json/);
});

test('without DEMO_LOGIN or Entra there is no sign-in at all and nothing leaks', async () => {
  const locked = await boot({});
  try {
    const cfg = await json(locked.base, 'GET', '/api/v1/auth/config');
    assert.equal(cfg.data.authMode, 'disabled');
    assert.deepEqual(cfg.data.directoryAccounts, []);
    const init = await json(locked.base, 'POST', '/api/v1/auth/microsoft/initiate', {
      email: 'admin@ci-compass.local',
    });
    assert.equal(init.status, 404);
    assert.equal(init.data.code, 'DEMO_LOGIN_DISABLED');
    assert.equal(JSON.stringify(init.data).includes('totp'), false);
    const verify = await json(locked.base, 'POST', '/api/v1/auth/mfa/verify', { challengeId: 'x', code: '000000' });
    assert.equal(verify.status, 404);
    const login = await fetch(`${locked.base}/api/v1/auth/microsoft/login`, { redirect: 'manual' });
    assert.equal(login.status, 404);
  } finally {
    await stop(locked);
  }
});

test('staging tier: demo roles stay available next to Entra, flagged and audited', async () => {
  const entraEnv = {
    APP_ENV: 'production',
    ENTRA_TENANT_ID: ENTRA_TENANT,
    ENTRA_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
    APP_URL: 'https://ci-compass.example.test',
    SESSION_SECRET: 'test-session-secret',
    DEMO_LOGIN: 'true',
  };
  const stagingEnv = {
    APP_ENV: 'staging',
    WEBSITE_SITE_NAME: 'ci-compass-staging',
    ENTRA_TENANT_ID: ENTRA_TENANT,
    ENTRA_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
    APP_URL: 'https://ci-compass-staging.example.test',
    SESSION_SECRET: 'test-session-secret',
  };
  const [staging, entra] = await Promise.all([boot(stagingEnv), boot(entraEnv)]);
  try {
    const cfg = await json(staging.base, 'GET', '/api/v1/auth/config');
    assert.equal(cfg.data.authMode, 'entra');
    assert.equal(cfg.data.appEnv, 'staging');
    assert.equal(cfg.data.demoLoginActive, true);
    assert.deepEqual(
      [...new Set(cfg.data.directoryAccounts.map((a: any) => a.role))].sort(),
      ['admin', 'cmdb_consultant', 'project_manager', 'viewer'],
      'one demo account per app role',
    );
    const login = await fetch(`${staging.base}/api/v1/auth/microsoft/login`, { redirect: 'manual' });
    assert.equal(login.status, 302, 'Microsoft sign-in also available');

    const admin = await demoLogin(staging.base, 'admin@ci-compass.local');
    const viewer = await demoLogin(staging.base, 'executive.viewer@ci-compass.local');
    // Demo users carry the real permission matrix
    assert.equal((await json(staging.base, 'GET', '/api/v1/admin/access-requests', undefined, viewer)).status, 403);
    assert.equal((await json(staging.base, 'GET', '/api/v1/admin/access-requests', undefined, admin)).status, 200);

    const audit = await json(staging.base, 'GET', '/api/v1/admin/audit-logs', undefined, admin);
    const actions = JSON.stringify(audit.data);
    assert.match(actions, /DEMO_LOGIN_ENABLED_AT_STARTUP/);
    assert.match(actions, /DEMO_LOGIN_SUCCESS/);

    // Same SESSION_SECRET, demo switched off (production tier): the demo session is refused.
    const after = await json(entra.base, 'GET', '/api/v1/users', undefined, admin);
    assert.equal(after.status, 401);
    assert.match(after.data.message, /Demo login has been switched off/);
  } finally {
    await Promise.all([stop(staging), stop(entra)]);
  }
});

test('session extend returns a fresh 8-hour token; logout ends every token of that sign-in', async () => {
  const staging = await boot({
    APP_ENV: 'staging',
    WEBSITE_SITE_NAME: 'ci-compass-staging',
    ENTRA_TENANT_ID: ENTRA_TENANT,
    ENTRA_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
    APP_URL: 'https://ci-compass-staging.example.test',
    SESSION_SECRET: 'test-session-secret',
  });
  try {
    const first = await demoLogin(staging.base, 'pm.lead@ci-compass.local');
    const ext = await json(staging.base, 'POST', '/api/v1/auth/session/extend', undefined, first);
    assert.equal(ext.status, 200);
    assert.ok(ext.data.token && ext.data.token !== first);
    assert.ok(ext.data.expiresAt * 1000 > Date.now() + 7.9 * 3600 * 1000);
    assert.equal((await json(staging.base, 'GET', '/api/v1/users', undefined, ext.data.token)).status, 200);
    assert.equal((await json(staging.base, 'POST', '/api/v1/auth/logout', undefined, ext.data.token)).status, 200);
    for (const tok of [first, ext.data.token]) {
      const r = await json(staging.base, 'GET', '/api/v1/users', undefined, tok);
      assert.equal(r.status, 401);
    }
    assert.equal((await json(staging.base, 'POST', '/api/v1/auth/session/extend')).status, 401);
  } finally {
    await stop(staging);
  }
});

async function entraSignIn(base: string, idp: MockEntra, claims: Record<string, unknown>) {
  const login = await fetch(`${base}/api/v1/auth/microsoft/login`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const loc = new URL(login.headers.get('location')!);
  assert.equal(loc.origin, idp.authorityHost);
  const tx = login.headers.getSetCookie().find((c) => c.startsWith('cic_oidc_tx='))!.split(';')[0];
  idp.expectNonce(loc.searchParams.get('nonce')!);
  idp.nextClaims = claims;
  const cb = await fetch(`${base}/api/v1/auth/microsoft/callback?code=e2e-code&state=${loc.searchParams.get('state')}`, {
    redirect: 'manual',
    headers: { cookie: tx },
  });
  assert.equal(cb.status, 302);
  const where = cb.headers.get('location')!;
  const handoff = cb.headers.getSetCookie().find((c) => c.startsWith('cic_sso_handoff='))?.split(';')[0];
  if (!handoff) return { where, session: null as any };
  const session = await json(base, 'POST', '/api/v1/auth/microsoft/session', undefined);
  // fetch has no cookie jar: send the handoff cookie explicitly
  const r = await fetch(`${base}/api/v1/auth/microsoft/session`, { method: 'POST', headers: { cookie: handoff } });
  return { where, session: { status: r.status, data: await r.json() }, withoutCookie: session };
}

test('Entra end to end: sign-in provisions the user, role comes from the token, persists, refuses no-role', async () => {
  const idp = await startMockEntra(ENTRA_TENANT, E2E_CLIENT);
  const entraE2E = await boot({
    APP_ENV: 'production',
    ENTRA_TENANT_ID: ENTRA_TENANT,
    ENTRA_CLIENT_ID: E2E_CLIENT,
    ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
    ENTRA_AUTHORITY_HOST: idp.authorityHost,
    NODE_EXTRA_CA_CERTS: idp.caFile,
    APP_URL: 'https://ci-compass-e2e.example.test',
    SESSION_SECRET: 'test-session-secret-e2e',
  });
  try {
    const oid = '0a0a0a0a-1111-4222-8333-444444444444';
    const first = await entraSignIn(entraE2E.base, idp, { oid, name: 'Erin Entra', preferred_username: 'erin@example.test', roles: ['CICompass.Admin'] });
    assert.equal(first.where, 'https://ci-compass-e2e.example.test/?sso=complete');
    assert.equal(first.withoutCookie.status, 401);
    assert.equal(first.session.status, 200, JSON.stringify(first.session.data));
    assert.equal(first.session.data.user.role, 'admin');
    assert.equal(first.session.data.user.azureOid, oid);
    const token = first.session.data.token;
    assert.equal(idp.tokenRequests.at(-1)!.get('client_secret'), 'test-only-not-a-secret');
    assert.ok(idp.tokenRequests.at(-1)!.get('code_verifier'));

    // The new user was saved (with PostgreSQL: written through the request hook) and is usable
    const me = await json(entraE2E.base, 'GET', '/api/v1/auth/me', undefined, token);
    assert.equal(me.status, 200);
    const users = await json(entraE2E.base, 'GET', '/api/v1/users', undefined, token);
    assert.equal(users.status, 200);
    assert.ok(users.data.data.some((u: any) => u.azureOid === oid));

    // Same person, role changed in Entra: same account, new role
    const second = await entraSignIn(entraE2E.base, idp, { oid, name: 'Erin Entra', roles: ['CICompass.Viewer'] });
    assert.equal(second.session.data.user.id, first.session.data.user.id);
    assert.equal(second.session.data.user.role, 'viewer');

    // No CI Compass role: refused before any account is created
    const none = await entraSignIn(entraE2E.base, idp, { oid: '0b0b0b0b-1111-4222-8333-444444444444', roles: [] });
    assert.equal(none.where, 'https://ci-compass-e2e.example.test/?sso_error=missing_role');
    assert.equal(none.session, null);
    const after = await json(entraE2E.base, 'GET', '/api/v1/users', undefined, token);
    assert.ok(!after.data.data.some((u: any) => u.azureOid === '0b0b0b0b-1111-4222-8333-444444444444'));
  } finally {
    await stop(entraE2E);
    idp.close();
  }
});

test('DEMO_LOGIN=true is ignored on Azure App Service without a non-production APP_ENV', async () => {
  const appService = await boot({ DEMO_LOGIN: 'true', WEBSITE_SITE_NAME: 'ci-compass-test' });
  try {
    const cfg = await json(appService.base, 'GET', '/api/v1/auth/config');
    assert.equal(cfg.data.authMode, 'disabled');
    assert.deepEqual(cfg.data.directoryAccounts, []);
    const init = await json(appService.base, 'POST', '/api/v1/auth/microsoft/initiate', { email: 'admin@ci-compass.local' });
    assert.equal(init.status, 404);
  } finally {
    await stop(appService);
  }
});

test('with Entra configured: only Microsoft sign-in, PKCE redirect, demo and access-request closed', async () => {
  const entra = await boot({
    APP_ENV: 'production',
    ENTRA_TENANT_ID: ENTRA_TENANT,
    ENTRA_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
    APP_URL: 'https://ci-compass.example.test',
    SESSION_SECRET: 'test-session-secret',
    DEMO_LOGIN: 'true',
  });
  try {
    const cfg = await json(entra.base, 'GET', '/api/v1/auth/config');
    assert.equal(cfg.data.authMode, 'entra');
    assert.equal(cfg.data.entraLiveConfigured, true);
    assert.deepEqual(cfg.data.directoryAccounts, []);

    const init = await json(entra.base, 'POST', '/api/v1/auth/microsoft/initiate', { email: 'admin@ci-compass.local' });
    assert.equal(init.status, 404);
    const req = await json(entra.base, 'POST', '/api/v1/auth/request-access', { email: 'x@example.test', fullName: 'X' });
    assert.equal(req.status, 404);

    const login = await fetch(`${entra.base}/api/v1/auth/microsoft/login`, { redirect: 'manual' });
    assert.equal(login.status, 302);
    const loc = new URL(login.headers.get('location')!);
    assert.equal(loc.origin + loc.pathname, `https://login.microsoftonline.com/${ENTRA_TENANT}/oauth2/v2.0/authorize`);
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(loc.searchParams.get('nonce'));
    assert.ok(loc.searchParams.get('state'));
    assert.equal(loc.searchParams.get('redirect_uri'), 'https://ci-compass.example.test/api/v1/auth/microsoft/callback');
    assert.match(login.headers.getSetCookie().join(), /cic_oidc_tx=.*HttpOnly.*SameSite=Lax.*Secure/);

    // Callback that did not start in this browser is refused before any token call
    const cb = await fetch(`${entra.base}/api/v1/auth/microsoft/callback?code=x&state=${loc.searchParams.get('state')}`, { redirect: 'manual' });
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), 'https://ci-compass.example.test/?sso_error=state_mismatch');

    const session = await json(entra.base, 'POST', '/api/v1/auth/microsoft/session');
    assert.equal(session.status, 401);
    const logout = await json(entra.base, 'GET', '/api/v1/auth/microsoft/logout-url');
    assert.match(logout.data.url, new RegExp(`^https://login\\.microsoftonline\\.com/${ENTRA_TENANT}/oauth2/v2\\.0/logout\\?`));

    // Data routes stay closed
    assert.equal((await json(entra.base, 'GET', '/api/v1/users')).status, 401);
  } finally {
    await stop(entra);
  }
});

test('WebSocket requires a session token', async () => {
  const port = new URL(demo!.base).port;
  const anon = await new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('open', () => {
      ws.close();
      resolve('open');
    });
    ws.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
    ws.on('error', () => resolve('error'));
  });
  assert.equal(anon, '401');

  const first = await new Promise<any>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, ['csdm.v1', `auth.${adminToken}`]);
    ws.on('message', (m) => {
      ws.close();
      resolve(JSON.parse(String(m)));
    });
    ws.on('error', reject);
  });
  assert.equal(first.type, 'INIT_STATE');

  // A token in the query string is no longer accepted
  const viaQuery = await new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(adminToken)}`);
    ws.on('open', () => {
      ws.close();
      resolve('open');
    });
    ws.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
    ws.on('error', () => resolve('error'));
  });
  assert.equal(viaQuery, '401');
});

test('changing the case of the path does not bypass the guard', async () => {
  for (const [m, u] of [
    ['GET', '/API/v1/pdi/status'],
    ['GET', '/Api/V1/Cmdb/cis'],
    ['POST', '/API/v1/governance/remediate-health'],
    ['POST', '/api/V1/PDI/provision-execute'],
    ['POST', '/API/v1/pdi/oauth/token'],
    ['POST', '/api/v1/Simulation/Resolve/'],
  ]) {
    const r = await json(demo!.base, m, u, m === 'GET' ? undefined : {});
    assert.equal(r.status, 401, `${m} ${u} -> ${r.status}`);
  }
});

test('project and sprint validation', async () => {
  const projects = await json(demo!.base, 'GET', '/api/v1/projects', undefined, adminToken);
  const p = projects.data.data[0];
  assert.ok(p, 'seed has a project');
  const badDates = await json(demo!.base, 'PATCH', `/api/v1/projects/${p.id}`, { startDate: '2027-02-01', targetEndDate: '2027-01-01' }, adminToken);
  assert.equal(badDates.status, 400);
  const badBudget = await json(demo!.base, 'PATCH', `/api/v1/projects/${p.id}`, { budgetUsd: -5000 }, adminToken);
  assert.equal(badBudget.status, 400);
  const emptyName = await json(demo!.base, 'PATCH', `/api/v1/projects/${p.id}`, { name: '' }, adminToken);
  assert.equal(emptyName.status, 400);
  const badSprint = await json(demo!.base, 'POST', `/api/v1/projects/${p.id}/sprints`, { name: 'S', startDate: '2027-02-01', endDate: '2027-01-01' }, adminToken);
  assert.equal(badSprint.status, 400);
});

test('customer codes are unique', async () => {
  const body = { name: 'Dup Test', industry: 'Test', code: 'DUP-TEST-1' };
  const a = await json(demo!.base, 'POST', '/api/v1/customers', body, adminToken);
  assert.equal(a.status, 201);
  const b = await json(demo!.base, 'POST', '/api/v1/customers', body, adminToken);
  assert.equal(b.status, 409);
});

test('env ServiceNow secrets are never used for a caller-supplied instance', async () => {
  // Hosts outside the allowlist are refused outright (no request leaves the server)
  for (const instanceUrl of ['https://attacker.example.com', 'http://127.0.0.2', 'https://169.254.169.254', 'https://[::ffff:7f00:1]', 'http://dev1.service-now.com']) {
    const r = await json(demo!.base, 'POST', '/api/v1/pdi/oauth/token', { instanceUrl, grantType: 'password' }, adminToken);
    assert.equal(r.status, 400, `${instanceUrl} -> ${r.status}`);
  }
  // An allowed host that is not the configured instance gets no env fallback
  const other = 'https://someone-else.service-now.com';
  const tok = await json(demo!.base, 'POST', '/api/v1/pdi/oauth/token', { instanceUrl: other, grantType: 'password' }, adminToken);
  assert.equal(tok.status, 400);
  assert.match(tok.data.message, /Client ID and Client Secret are required/);
  const url = await json(demo!.base, 'POST', '/api/v1/pdi/oauth/url', { instanceUrl: other }, adminToken);
  assert.equal(url.status, 400);
  const ex = await json(demo!.base, 'POST', '/api/v1/pdi/oauth/exchange-code', { instanceUrl: other, codeOrUrl: 'x' }, adminToken);
  assert.equal(ex.status, 400);
  const conn = await json(demo!.base, 'POST', '/api/v1/pdi/connect', { instanceUrl: other }, adminToken);
  assert.equal(conn.status, 400);
  assert.match(conn.data.message, /username and password/);
});

test('2FA codes cannot be brute-forced', async () => {
  // Demo mode is the only place the app's own code check still runs; use an account no other test signs in with.
  const email = 'cmdb.architect@ci-compass.local';
  const wrong = async (challengeId: string) =>
    json(demo!.base, 'POST', '/api/v1/auth/mfa/verify', { challengeId, code: 'x00000' /* never a valid code */ });
  const start = async () =>
    (await json(demo!.base, 'POST', '/api/v1/auth/microsoft/initiate', { email })).data.challengeId as string;

  // A challenge dies after 5 wrong codes
  const c1 = await start();
  for (let i = 0; i < 5; i++) assert.equal((await wrong(c1)).status, 401);
  assert.match((await wrong(c1)).data.message, /expired/);

  // The account locks after 10 failures across challenges
  const c2 = await start();
  for (let i = 0; i < 5; i++) await wrong(c2);
  const c3 = await start();
  assert.equal((await wrong(c3)).status, 429);
});

test('ServiceNow write control: everyone sees it, only an admin changes it, every change is audited', async () => {
  const base = demo!.base;

  assert.equal((await json(base, 'GET', '/api/v1/admin/servicenow-write-settings')).status, 401);
  const view = await json(base, 'GET', '/api/v1/admin/servicenow-write-settings', undefined, viewerToken);
  assert.equal(view.status, 200);
  assert.equal(view.data.settings.writesEnabled, true, 'writes are ON by default');
  assert.equal(view.data.settings.writeMode, 'ire');

  // Non-admins cannot switch it or invoke Admin-only Provision 5 E2E Services
  for (const t of [viewerToken, consultantToken]) {
    const r = await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: false }, t);
    assert.equal(r.status, 403);
    const pExec = await json(base, 'POST', '/api/v1/pdi/provision-execute', { serviceKeys: ['enterprise_retail'] }, t);
    assert.equal(pExec.status, 403);
    const pPrev = await json(base, 'POST', '/api/v1/pdi/provision-preview', { serviceKeys: ['enterprise_retail'] }, t);
    assert.equal(pPrev.status, 403);
    const connDeny = await json(base, 'POST', '/api/v1/pdi/connect', { instanceUrl: 'https://dev1.service-now.com' }, t);
    assert.equal(connDeny.status, 403);
  }
  // Authenticated non-admins may test connection without mutating configuration
  const testRes = await json(base, 'POST', '/api/v1/pdi/test-connection', {}, consultantToken);
  assert.notEqual(testRes.status, 403);

  // Non-admins cannot set or alter customer servicenowInstanceUrl
  const custCreateDeny = await json(
    base,
    'POST',
    '/api/v1/customers',
    { name: 'PM Cust', industry: 'Tech', code: 'PM-CUST-SN', servicenowInstanceUrl: 'https://dev99.service-now.com' },
    consultantToken,
  );
  assert.equal(custCreateDeny.status, 403);
  const custList = await json(base, 'GET', '/api/v1/customers', undefined, adminToken);
  const firstCust = custList.data.data[0];
  if (firstCust) {
    const custPatchDeny = await json(
      base,
      'PATCH',
      `/api/v1/customers/${firstCust.id}`,
      { servicenowInstanceUrl: 'https://dev99.service-now.com' },
      consultantToken,
    );
    assert.equal(custPatchDeny.status, 403);
  }

  assert.equal((await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: false })).status, 401);
  assert.equal((await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writeMode: 'table' }, adminToken)).status, 400);
  assert.equal((await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: 'false' }, adminToken)).status, 400);

  const off = await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: false }, adminToken);
  assert.equal(off.status, 200);
  assert.equal(off.data.settings.writesEnabled, false);

  const audit = await json(base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  const entry = audit.data.data.find((a: any) => a.action === 'SERVICENOW_WRITE_SETTINGS_UPDATED');
  assert.ok(entry, 'setting change is in the audit log');
  assert.equal(entry.actorEmail, 'admin@ci-compass.local');
  assert.deepEqual(entry.details.changes.writesEnabled, { from: true, to: false });

  // OFF: write routes are refused for Admin and all path spellings before anything else runs
  for (const [t, p] of [
    [adminToken, '/api/v1/pdi/provision-execute'],
    [adminToken, '/API/v1/PDI/Provision-Execute'],
  ] as const) {
    const r = await json(base, 'POST', p, { serviceKeys: ['enterprise_retail'] }, t);
    assert.equal(r.status, 423, `${p} -> ${r.status}`);
    assert.equal(r.data.code, 'SERVICENOW_WRITES_DISABLED');
  }
  // A dry run passes the gate (it then fails here only because no PDI is connected)
  const dry = await json(base, 'POST', '/api/v1/pdi/provision-execute', { dryRun: true }, adminToken);
  assert.notEqual(dry.status, 423);
  // Non-admins still cannot reach the provisioning route at all
  assert.equal((await json(base, 'POST', '/api/v1/pdi/provision-execute', { dryRun: true }, viewerToken)).status, 403);
  assert.equal((await json(base, 'POST', '/api/v1/pdi/provision-execute', { dryRun: true }, consultantToken)).status, 403);

  // Back ON: the gate lets the request through (it then fails only because no PDI is connected)
  const on = await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: true }, adminToken);
  assert.equal(on.data.settings.writesEnabled, true);
  const run = await json(base, 'POST', '/api/v1/pdi/provision-execute', {}, adminToken);
  assert.notEqual(run.status, 423);
});

// ---------------------------------------------------------------------------------------------
// Autosave: idempotent creates, strict PATCH validation, permissions and audit
// ---------------------------------------------------------------------------------------------

// Sign-ins are rate limited, so each persona signs in once for the whole file.
let pmTokenCache = '';
async function pmLogin(): Promise<string> {
  if (!pmTokenCache) pmTokenCache = await demoLogin(demo!.base, 'pm.lead@ci-compass.local');
  return pmTokenCache;
}

async function jsonH(base: string, method: string, url: string, body: unknown, token: string, headers: Record<string, string>) {
  const r = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

async function firstProject() {
  const projects = await json(demo!.base, 'GET', '/api/v1/projects', undefined, adminToken);
  return projects.data.data[0];
}

test('autosave: a retried create with the same Idempotency-Key returns the first record, no duplicate', async () => {
  const p = await firstProject();
  const key = `it-${Date.now()}-risk-key`;
  const body = { title: 'Autosave idempotency risk', likelihood: 2, impact: 3 };
  const a = await jsonH(demo!.base, 'POST', `/api/v1/projects/${p.id}/risks`, body, adminToken, { 'Idempotency-Key': key });
  assert.equal(a.status, 201);
  const b = await jsonH(demo!.base, 'POST', `/api/v1/projects/${p.id}/risks`, body, adminToken, { 'Idempotency-Key': key });
  assert.equal(b.status, 200);
  assert.equal(b.data.replayed, true);
  assert.equal(b.data.data.id, a.data.data.id);
  const all = await json(demo!.base, 'GET', '/api/v1/risks', undefined, adminToken);
  assert.equal(all.data.data.filter((r: any) => r.title === body.title).length, 1);

  // Same for every create that forms autosave.
  const creates: [string, Record<string, unknown>][] = [
    [`/api/v1/projects/${p.id}/stories`, { title: 'Autosave story' }],
    [`/api/v1/projects/${p.id}/milestones`, { title: 'Autosave milestone', phaseNumber: 2 }],
    [`/api/v1/projects/${p.id}/action-plans`, { title: 'Autosave action' }],
    [`/api/v1/projects/${p.id}/sprints`, { name: 'Autosave sprint', startDate: '2027-01-01', endDate: '2027-01-14' }],
    ['/api/v1/customers', { name: 'Autosave Customer', industry: 'Retail' }],
  ];
  for (const [url, b2] of creates) {
    const k = `it-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const first = await jsonH(demo!.base, 'POST', url, b2, adminToken, { 'Idempotency-Key': k });
    assert.equal(first.status, 201, `${url}: ${JSON.stringify(first.data)}`);
    const again = await jsonH(demo!.base, 'POST', url, b2, adminToken, { 'Idempotency-Key': k });
    assert.equal(again.status, 200, url);
    assert.equal(again.data.data.id, first.data.data.id, url);
  }

  // Another user's identical key does not replay someone else's record.
  const pmToken = await pmLogin();
  const other = await jsonH(demo!.base, 'POST', '/api/v1/customers', { name: 'PM Customer', industry: 'Retail' }, pmToken, { 'Idempotency-Key': key });
  assert.equal(other.status, 201);

  const bad = await jsonH(demo!.base, 'POST', `/api/v1/projects/${p.id}/risks`, body, adminToken, { 'Idempotency-Key': 'no spaces allowed here' });
  assert.equal(bad.status, 400);
});

test('autosave: PATCH rejects malformed input with the field name and writes nothing', async () => {
  const p = await firstProject();
  const created = await json(demo!.base, 'POST', `/api/v1/projects/${p.id}/risks`, { title: 'Validation risk', likelihood: 2, impact: 2 }, adminToken);
  const id = created.data.data.id;
  const cases: [Record<string, unknown>, string][] = [
    [{ likelihood: 7 }, 'likelihood'],
    [{ status: 'deleted' }, 'status'],
    [{ title: '' }, 'title'],
    [{ title: { $ne: null } }, 'title'],
    [{ title: 'ok', impact: 'high' }, 'impact'],
  ];
  for (const [body, field] of cases) {
    const r = await json(demo!.base, 'PATCH', `/api/v1/risks/${id}`, body, adminToken);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.field, field, JSON.stringify(body));
  }
  const after = await json(demo!.base, 'GET', '/api/v1/risks', undefined, adminToken);
  const risk = after.data.data.find((r: any) => r.id === id);
  assert.equal(risk.title, 'Validation risk', 'rejected PATCH changed nothing');

  // A valid field-level PATCH saves and recomputes the score.
  const ok = await json(demo!.base, 'PATCH', `/api/v1/risks/${id}`, { likelihood: 5, impact: 4 }, adminToken);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.data.severityScore, 20);

  const ms = await json(demo!.base, 'PATCH', `/api/v1/projects/${p.id}`, { targetEndDate: '1999-01-01' }, adminToken);
  assert.equal(ms.status, 400);
  assert.equal(ms.data.field, 'targetEndDate');

  const cust = await json(demo!.base, 'GET', '/api/v1/customers', undefined, adminToken);
  const c0 = cust.data.data[0];
  const badEmail = await json(demo!.base, 'PATCH', `/api/v1/customers/${c0.id}`, { primaryContactEmail: 'nope' }, adminToken);
  assert.equal(badEmail.status, 400);
  assert.equal(badEmail.data.field, 'primaryContactEmail');
  const badTier = await json(demo!.base, 'PATCH', `/api/v1/customers/${c0.id}`, { tier: { evil: true } }, adminToken);
  assert.equal(badTier.status, 400);
  const c1Res = await json(demo!.base, 'POST', '/api/v1/customers', { name: 'Alt Customer', industry: 'Tech', code: 'CUST-ALT-CODE' }, adminToken);
  assert.equal(c1Res.status, 201);
  const dupCode = await json(demo!.base, 'PATCH', `/api/v1/customers/${c0.id}`, { code: 'CUST-ALT-CODE' }, adminToken);
  assert.equal(dupCode.status, 409);
  assert.equal(dupCode.data.field, 'code');
});

test('autosave: every saved change is in the audit log with the changed field names', async () => {
  const p = await firstProject();
  const created = await json(demo!.base, 'POST', `/api/v1/projects/${p.id}/action-plans`, { title: 'Audit me' }, adminToken);
  const id = created.data.data.id;
  const r = await json(demo!.base, 'PATCH', `/api/v1/action-plans/${id}`, { title: 'Audit me v2', csdmTableRef: 'cmdb_ci_appl' }, adminToken);
  assert.equal(r.status, 200);
  const logs = await json(demo!.base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  const entry = logs.data.data.find((l: any) => l.action === 'ACTION_PLAN_UPDATED' && l.entityId === id);
  assert.ok(entry, 'update audited');
  assert.deepEqual(entry.details.fields, ['title', 'csdmTableRef']);
  assert.ok(logs.data.data.find((l: any) => l.action === 'ACTION_PLAN_CREATED' && l.entityId === id), 'create audited');
});

test('autosave: role limits still apply (consultant may only move stories; viewer cannot write)', async () => {
  const p = await firstProject();
  const story = await json(demo!.base, 'POST', `/api/v1/projects/${p.id}/stories`, { title: 'Role test story' }, adminToken);
  const sid = story.data.data.id;
  const users = await json(demo!.base, 'GET', '/api/v1/users', undefined, adminToken);
  const cUser = users.data.data.find((u: any) => u.email === 'cmdb.architect@ci-compass.local');
  const add = await json(demo!.base, 'POST', `/api/v1/projects/${p.id}/members`, { userId: cUser.id, projectRole: 'cmdb_consultant' }, adminToken);
  assert.equal(add.status, 200);
  const consultant = consultantToken;
  const move = await json(demo!.base, 'PATCH', `/api/v1/stories/${sid}`, { status: 'in_progress' }, consultant);
  assert.equal(move.status, 200, JSON.stringify(move.data));
  const retitle = await json(demo!.base, 'PATCH', `/api/v1/stories/${sid}`, { title: 'Hijacked' }, consultant);
  assert.equal(retitle.status, 403);
  assert.equal(retitle.data.field, 'title');
  const viewerWrite = await json(demo!.base, 'PATCH', `/api/v1/stories/${sid}`, { status: 'done' }, viewerToken);
  assert.equal(viewerWrite.status, 403);
  const viewerCreate = await jsonH(demo!.base, 'POST', `/api/v1/projects/${p.id}/risks`, { title: 'x' }, viewerToken, { 'Idempotency-Key': 'viewer-key-123456' });
  assert.equal(viewerCreate.status, 403);
});

test('autosave: a user cannot edit milestones, risks, actions or sprints of a project they are not on', async () => {
  const cust = await json(demo!.base, 'GET', '/api/v1/customers', undefined, adminToken);
  const proj = await json(demo!.base, 'POST', '/api/v1/projects', { customerId: cust.data.data[0].id, name: 'Admin-only project', managerId: (await json(demo!.base, 'GET', '/api/v1/users', undefined, adminToken)).data.data.find((u: any) => u.role === 'admin').id }, adminToken);
  assert.equal(proj.status, 201, JSON.stringify(proj.data));
  const pid = proj.data.data.id;
  const ws = await json(demo!.base, 'GET', `/api/v1/projects/${pid}/workspace`, undefined, adminToken);
  const risk = await json(demo!.base, 'POST', `/api/v1/projects/${pid}/risks`, { title: 'Private risk' }, adminToken);
  const action = await json(demo!.base, 'POST', `/api/v1/projects/${pid}/action-plans`, { title: 'Private action' }, adminToken);
  const sprint = await json(demo!.base, 'POST', `/api/v1/projects/${pid}/sprints`, { name: 'Private sprint' }, adminToken);
  const consultant = consultantToken;
  const pmToken = await pmLogin();
  const targets: [string, Record<string, unknown>, string][] = [
    [`/api/v1/milestones/${ws.data.data.milestones[0].id}`, { title: 'x' }, pmToken],
    [`/api/v1/sprints/${sprint.data.data.id}`, { name: 'x' }, pmToken],
    [`/api/v1/risks/${risk.data.data.id}`, { status: 'closed' }, consultant],
    [`/api/v1/action-plans/${action.data.data.id}`, { status: 'completed' }, consultant],
  ];
  for (const [url, body, token] of targets) {
    const r = await json(demo!.base, 'PATCH', url, body, token);
    // 403 from the project check; with PostgreSQL the row is outside the caller's tenant scope and is
    // not even loaded, so the answer is 404. Either way nothing is written.
    assert.ok([403, 404].includes(r.status), `${url} -> ${r.status} ${JSON.stringify(r.data)}`);
  }
});

test('autosave targets never reach ServiceNow: the enterprise routes have no ServiceNow client', () => {
  // Autosave only calls /api/v1 enterprise routes (customers, projects, charter, milestones, sprints,
  // stories, risks, action plans, scenarios, Azure settings). Those live in enterpriseRoutes.ts,
  // which must not import or call any ServiceNow / PDI code: every ServiceNow write goes through the
  // separately gated PDI routes.
  const src = fs.readFileSync(path.join(ROOT, 'src/server/enterpriseRoutes.ts'), 'utf8');
  const autosaveSrc = fs.readFileSync(path.join(ROOT, 'src/server/autosaveSupport.ts'), 'utf8');
  const lifecycleSrc = fs.readFileSync(path.join(ROOT, 'src/server/lifecycleRoutes.ts'), 'utf8');
  for (const s of [src, autosaveSrc, lifecycleSrc]) {
    assert.doesNotMatch(s, /from ['"][^'"]*(pdiProvisioner|pdiMapper|servicenow|ireWrite)[^'"]*['"]/i);
    assert.doesNotMatch(s, /\bfetch\(|axios|https?\.request\(/);
  }
  const client = fs.readFileSync(path.join(ROOT, 'src/services/autosave.ts'), 'utf8');
  assert.doesNotMatch(client, /\/pdi\/|servicenow/i);
});

// ------------------------------------------------------------------------------------------------
// Customer / project lifecycle, cloning, demo data, Value & ROI and CI inspector persistence
// ------------------------------------------------------------------------------------------------

async function userId(email: string): Promise<string> {
  const users = await json(demo!.base, 'GET', '/api/v1/users', undefined, adminToken);
  return users.data.data.find((u: any) => u.email === email).id;
}

/** A fresh customer and project created by the admin, optionally managed by someone else. */
async function freshProject(label: string, managerEmail = 'admin@ci-compass.local') {
  const code = `CUST-T${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const c = await json(demo!.base, 'POST', '/api/v1/customers', { name: `${label} customer`, code, industry: 'Retail' }, adminToken);
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const p = await json(
    demo!.base,
    'POST',
    '/api/v1/projects',
    { customerId: c.data.data.id, name: `${label} project`, managerId: await userId(managerEmail) },
    adminToken,
  );
  assert.equal(p.status, 201, JSON.stringify(p.data));
  return { customer: c.data.data, project: p.data.data };
}

test('delete: needs the typed code and only the admin or the creator may delete', async () => {
  // Created by the admin, managed by the PM: the PM can open it but did not create it.
  const { customer, project } = await freshProject('Delete-rules', 'pm.lead@ci-compass.local');
  const pm = await pmLogin();

  const impact = await json(demo!.base, 'GET', `/api/v1/projects/${project.id}/delete-impact`, undefined, pm);
  assert.equal(impact.status, 200);
  assert.equal(impact.data.data.canDelete, false);
  const byPm = await json(demo!.base, 'DELETE', `/api/v1/projects/${project.id}`, { confirmCode: project.code }, pm);
  assert.equal(byPm.status, 403);
  const custByPm = await json(demo!.base, 'DELETE', `/api/v1/customers/${customer.id}`, { confirmCode: customer.code }, pm);
  assert.equal(custByPm.status, 403);

  const noCode = await json(demo!.base, 'DELETE', `/api/v1/projects/${project.id}`, {}, adminToken);
  assert.equal(noCode.status, 400);
  assert.equal(noCode.data.field, 'confirmCode');
  const wrongCode = await json(demo!.base, 'DELETE', `/api/v1/projects/${project.id}`, { confirmCode: 'PRJ-WRONG' }, adminToken);
  assert.equal(wrongCode.status, 400);

  const viewerDel = await json(demo!.base, 'DELETE', `/api/v1/customers/${customer.id}`, { confirmCode: customer.code }, viewerToken);
  assert.ok([403, 404].includes(viewerDel.status), String(viewerDel.status));

  // The PM deletes a project they created themselves.
  const own = await json(demo!.base, 'POST', '/api/v1/projects', { customerId: customer.id, name: 'PM own project', managerId: await userId('pm.lead@ci-compass.local') }, pm);
  assert.equal(own.status, 201, JSON.stringify(own.data));
  const ownDel = await json(demo!.base, 'DELETE', `/api/v1/projects/${own.data.data.id}`, { confirmCode: own.data.data.code.toLowerCase() }, pm);
  assert.equal(ownDel.status, 200, JSON.stringify(ownDel.data));
});

test('delete: a customer goes with its projects and everything in them and is audited', async () => {
  const { customer, project } = await freshProject('Cascade');
  const pid = project.id;
  await json(demo!.base, 'POST', `/api/v1/projects/${pid}/risks`, { title: 'Cascade risk' }, adminToken);
  await json(demo!.base, 'POST', `/api/v1/projects/${pid}/stories`, { title: 'Cascade story' }, adminToken);
  assert.equal((await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { blendedRate: 90 }, adminToken)).status, 200);
  assert.equal((await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/ci-overrides/ci-cascade-1`, { owner: 'Ops' }, adminToken)).status, 200);
  const second = await json(demo!.base, 'POST', '/api/v1/projects', { customerId: customer.id, name: 'Cascade second project', managerId: await userId('admin@ci-compass.local') }, adminToken);
  assert.equal(second.status, 201);

  const impact = await json(demo!.base, 'GET', `/api/v1/customers/${customer.id}/delete-impact`, undefined, adminToken);
  assert.equal(impact.status, 200);
  assert.equal(impact.data.data.projects.length, 2);
  assert.ok(impact.data.data.counts.project_risks >= 1);
  assert.ok(impact.data.data.counts.stories >= 1);
  assert.equal(impact.data.data.counts.project_value_cases, 1);
  assert.equal(impact.data.data.counts.ci_overrides, 1);

  const del = await json(demo!.base, 'DELETE', `/api/v1/customers/${customer.id}`, { confirmCode: customer.code }, adminToken);
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.equal(del.data.data.projectsRemoved, 2);

  const projects = await json(demo!.base, 'GET', '/api/v1/projects', undefined, adminToken);
  assert.ok(!projects.data.data.some((p: any) => p.customerId === customer.id));
  const risks = await json(demo!.base, 'GET', '/api/v1/risks', undefined, adminToken);
  assert.ok(!risks.data.data.some((r: any) => r.projectId === pid));
  const gone = await json(demo!.base, 'GET', `/api/v1/projects/${pid}/value-case`, undefined, adminToken);
  assert.equal(gone.status, 404);
  const logs = await json(demo!.base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  const entry = logs.data.data.find((l: any) => l.action === 'CUSTOMER_DELETED' && l.entityId === customer.id);
  assert.ok(entry, 'customer delete audited');
  assert.equal(entry.details.projects.length, 2);
});

test('clone: copies only chosen plan parts, no people or sponsor and never from a project the caller cannot see', async () => {
  const pmEmail = 'pm.lead@ci-compass.local';
  const pm = await pmLogin();
  const src = await freshProject('Clone-source', pmEmail);
  const dst = await freshProject('Clone-target', pmEmail);
  const hidden = await freshProject('Clone-hidden'); // admin only: the PM is not on it

  const charter = await json(
    demo!.base,
    'PUT',
    `/api/v1/projects/${src.project.id}/charter`,
    { executiveSummary: 'Source summary', objectives: ['Obj A'], sponsorName: 'Source Sponsor' },
    adminToken,
  );
  assert.equal(charter.status, 200, JSON.stringify(charter.data));
  const story = await json(demo!.base, 'POST', `/api/v1/projects/${src.project.id}/stories`, { title: 'Clone me', assigneeId: await userId(pmEmail) }, adminToken);
  assert.equal(story.status, 201, JSON.stringify(story.data));
  await json(demo!.base, 'POST', `/api/v1/projects/${src.project.id}/risks`, { title: 'Clone risk' }, adminToken);
  await json(demo!.base, 'POST', `/api/v1/projects/${hidden.project.id}/risks`, { title: 'Hidden risk' }, adminToken);

  const badParts = await json(demo!.base, 'POST', `/api/v1/projects/${dst.project.id}/clone`, { sourceProjectId: src.project.id, parts: ['charter', 'secrets'] }, pm);
  assert.equal(badParts.status, 400);
  assert.equal(badParts.data.field, 'parts');

  const crossTenant = await json(demo!.base, 'POST', `/api/v1/projects/${dst.project.id}/clone`, { sourceProjectId: hidden.project.id, parts: ['risks'] }, pm);
  assert.equal(crossTenant.status, 404);
  assert.equal(crossTenant.data.field, 'sourceProjectId');

  const consultant = consultantToken;
  const noRole = await json(demo!.base, 'POST', `/api/v1/projects/${dst.project.id}/clone`, { sourceProjectId: src.project.id, parts: ['risks'] }, consultant);
  assert.equal(noRole.status, 403);

  const ok = await json(demo!.base, 'POST', `/api/v1/projects/${dst.project.id}/clone`, { sourceProjectId: src.project.id, parts: ['charter', 'stories', 'risks'] }, pm);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.data.counts.charter, 1);
  assert.equal(ok.data.data.counts.milestones, undefined, 'milestones not chosen, not copied');

  const ws = await json(demo!.base, 'GET', `/api/v1/projects/${dst.project.id}/workspace`, undefined, pm);
  assert.equal(ws.status, 200);
  const d = ws.data.data;
  assert.equal(d.charter.executiveSummary, 'Source summary');
  assert.deepEqual(d.charter.objectives, ['Obj A']);
  assert.notEqual(d.charter.sponsorName, 'Source Sponsor', 'sponsor is not copied');
  const copied = d.stories.find((s: any) => s.title === 'Clone me');
  assert.ok(copied, 'story copied');
  assert.equal(copied.assigneeId, null, 'assignee is not copied');
  assert.equal(copied.status, 'backlog');
  assert.ok(d.risks.some((r: any) => r.title === 'Clone risk'));
  assert.ok(!d.risks.some((r: any) => r.title === 'Hidden risk'));

  const logs = await json(demo!.base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  assert.ok(logs.data.data.find((l: any) => l.action === 'PROJECT_PLAN_CLONED' && l.entityId === dst.project.id));
});

test('clone scenarios: into a customer the caller can see, never from one they cannot', async () => {
  const pmEmail = 'pm.lead@ci-compass.local';
  const pm = await pmLogin();
  const mine = await freshProject('Scen-mine', pmEmail);
  const other = await freshProject('Scen-other', pmEmail);
  const hidden = await freshProject('Scen-hidden');
  const s1 = await json(demo!.base, 'POST', `/api/v1/customers/${other.customer.id}/scenarios`, { title: 'Visible scenario', description: 'Visible', primaryServiceName: 'Other Co Payments' }, adminToken);
  assert.equal(s1.status, 201, JSON.stringify(s1.data));
  const s2 = await json(demo!.base, 'POST', `/api/v1/customers/${hidden.customer.id}/scenarios`, { title: 'Hidden scenario', description: 'Hidden' }, adminToken);
  assert.equal(s2.status, 201);

  const denied = await json(demo!.base, 'POST', `/api/v1/customers/${mine.customer.id}/scenarios/clone`, { scenarioIds: [s2.data.data.id] }, pm);
  assert.equal(denied.status, 404);
  const ok = await json(demo!.base, 'POST', `/api/v1/customers/${mine.customer.id}/scenarios/clone`, { scenarioIds: [s1.data.data.id] }, pm);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.data[0].customerId, mine.customer.id);
  assert.equal(ok.data.data[0].primaryServiceName, '', 'customer-specific service name not copied');
  assert.equal(ok.data.data[0].status, 'planned');
});

test('value case: saved per project in the database, validated and limited to project members', async () => {
  const { project } = await freshProject('Value');
  const pid = project.id;
  const empty = await json(demo!.base, 'GET', `/api/v1/projects/${pid}/value-case`, undefined, adminToken);
  assert.equal(empty.status, 200);
  assert.equal(empty.data.data, null);

  const bad = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { remediationAutomationPct: 150 }, adminToken);
  assert.equal(bad.status, 400);
  assert.equal(bad.data.field, 'remediationAutomationPct');
  const badCur = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { currency: 'BTC' }, adminToken);
  assert.equal(badCur.status, 400);
  const usdCur = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { currency: 'USD' }, adminToken);
  assert.equal(usdCur.status, 400);
  assert.equal(usdCur.data.field, 'currency');

  const ok = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { blendedRate: 95, incidentsPerMonth: 120 }, adminToken);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const again = await json(demo!.base, 'GET', `/api/v1/projects/${pid}/value-case`, undefined, adminToken);
  assert.equal(again.data.data.inputs.currency, 'EUR');
  assert.equal(again.data.data.inputs.blendedRate, 95);
  assert.equal(again.data.data.inputs.incidentsPerMonth, 120);
  assert.equal(again.data.data.inputs.oneTimeCost, 0, 'untouched inputs stay empty, no invented figures');

  const outsider = await pmLogin();
  const read = await json(demo!.base, 'GET', `/api/v1/projects/${pid}/value-case`, undefined, outsider);
  assert.ok([403, 404].includes(read.status), String(read.status));
  const write = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { blendedRate: 1 }, outsider);
  assert.ok([403, 404].includes(write.status), String(write.status));
  const viewer = await json(demo!.base, 'PUT', `/api/v1/projects/${pid}/value-case`, { blendedRate: 1 }, viewerToken);
  assert.ok([403, 404].includes(viewer.status), String(viewer.status));
});

test('CI inspector edits: saved per customer, validated, CMDB roles only, invisible to other customers', async () => {
  const a = await freshProject('CI-A');
  const b = await freshProject('CI-B');
  const consultantEmail = 'cmdb.architect@ci-compass.local';
  const add = await json(demo!.base, 'POST', `/api/v1/projects/${a.project.id}/members`, { userId: await userId(consultantEmail), projectRole: 'cmdb_consultant' }, adminToken);
  assert.equal(add.status, 200);
  const consultant = consultantToken;

  const ok = await json(demo!.base, 'PUT', `/api/v1/projects/${a.project.id}/ci-overrides/ci-web-01`, { owner: 'Platform Team', criticality: 'business_critical', ciName: 'web-01' }, consultant);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.data.customerId, a.customer.id);

  const badCrit = await json(demo!.base, 'PUT', `/api/v1/projects/${a.project.id}/ci-overrides/ci-web-01`, { criticality: 'apocalyptic' }, consultant);
  assert.equal(badCrit.status, 400);
  assert.equal(badCrit.data.field, 'criticality');
  const extra = await json(demo!.base, 'PUT', `/api/v1/projects/${a.project.id}/ci-overrides/ci-web-01`, { owner: 'x', customerId: b.customer.id }, consultant);
  assert.equal(extra.status, 400, 'unknown fields such as customerId are refused');
  const badId = await json(demo!.base, 'PUT', `/api/v1/projects/${a.project.id}/ci-overrides/${encodeURIComponent('bad id/..')}`, { owner: 'x' }, consultant);
  assert.ok([400, 404].includes(badId.status), String(badId.status));

  const pm = await pmLogin();
  const pmWrite = await json(demo!.base, 'PUT', `/api/v1/projects/${a.project.id}/ci-overrides/ci-web-01`, { owner: 'PM' }, pm);
  assert.ok([403, 404].includes(pmWrite.status), String(pmWrite.status));
  const crossTenant = await json(demo!.base, 'PUT', `/api/v1/projects/${b.project.id}/ci-overrides/ci-web-01`, { owner: 'Intruder' }, consultant);
  assert.ok([403, 404].includes(crossTenant.status), String(crossTenant.status));

  const listA = await json(demo!.base, 'GET', `/api/v1/projects/${a.project.id}/ci-overrides`, undefined, consultant);
  assert.equal(listA.status, 200);
  assert.equal(listA.data.data.find((o: any) => o.ciId === 'ci-web-01').owner, 'Platform Team');
  const listB = await json(demo!.base, 'GET', `/api/v1/projects/${b.project.id}/ci-overrides`, undefined, adminToken);
  assert.equal(listB.data.data.length, 0, 'customer B does not see customer A edits');

  const logs = await json(demo!.base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  assert.ok(logs.data.data.find((l: any) => l.action === 'CI_OVERRIDE_SAVED' && l.details?.customerId === a.customer.id));
});

test('legacy CI PATCH only accepts owner and criticality', async () => {
  const evil = await json(demo!.base, 'PATCH', '/api/v1/cmdb/cis/any-id', { id: 'other', status: 'critical' }, adminToken);
  assert.equal(evil.status, 400);
  const badCrit = await json(demo!.base, 'PATCH', '/api/v1/cmdb/cis/any-id', { criticality: 'apocalyptic' }, adminToken);
  assert.equal(badCrit.status, 400);
  const okShape = await json(demo!.base, 'PATCH', '/api/v1/cmdb/cis/no-such-ci', { owner: 'Ops' }, adminToken);
  assert.equal(okShape.status, 404, 'valid body reaches the lookup');
  const viewer = await json(demo!.base, 'PATCH', '/api/v1/cmdb/cis/no-such-ci', { owner: 'Ops' }, viewerToken);
  assert.equal(viewer.status, 403);
});

test('demo data routes removed in favor of live ServiceNow telemetry', async () => {
  const pm = await pmLogin();
  assert.equal((await json(demo!.base, 'GET', '/api/v1/admin/demo-data', undefined, pm)).status, 404);
  assert.equal((await json(demo!.base, 'POST', '/api/v1/admin/demo-data', undefined, adminToken)).status, 404);
  assert.equal((await json(demo!.base, 'DELETE', '/api/v1/admin/demo-data', undefined, adminToken)).status, 404);

  const customers = await json(demo!.base, 'GET', '/api/v1/customers', undefined, adminToken);
  assert.ok(!customers.data.data.some((c: any) => c.isDemo));
  const projects = await json(demo!.base, 'GET', '/api/v1/projects', undefined, adminToken);
  assert.ok(!projects.data.data.some((p: any) => p.isDemo));
  assert.ok(projects.data.data.every((p: any) => p.budgetUsd === 0));
});

test('PostgreSQL store: a deleted customer does not come back after a restart', async () => {
  const b = await boot({ DEMO_LOGIN: 'true' });
  let b2: Booted | undefined;
  try {
    const tok = await demoLogin(b.base, 'admin@ci-compass.local');
    const created = await json(b.base, 'POST', '/api/v1/customers', { name: 'Restart Test Org', industry: 'Banking', code: 'CUST-DEL-RESTART' }, tok);
    assert.equal(created.status, 201);
    const victim = created.data.data;
    const del = await json(b.base, 'DELETE', `/api/v1/customers/${victim.id}`, { confirmCode: victim.code }, tok);
    assert.equal(del.status, 200, JSON.stringify(del.data));
    await stop(b, true);
    b2 = await boot({ DEMO_LOGIN: 'true' }, b.dir);
    const tok2 = await demoLogin(b2.base, 'admin@ci-compass.local');
    const again = await json(b2.base, 'GET', '/api/v1/customers', undefined, tok2);
    assert.ok(!again.data.data.some((c: any) => c.id === victim.id), 'deleted customer stays deleted');
  } finally {
    await stop(b2);
    await stop(b);
  }
});

// ---------------------------------------------------------------------------------------------
// Admin product backlog
// ---------------------------------------------------------------------------------------------
test('backlog: admin only, seeded once from sources, autosave-safe, audited, exportable', async () => {
  const base = demo!.base;
  const pm = await pmLogin();
  assert.equal((await json(base, 'GET', '/api/v1/admin/backlog')).status, 401);
  for (const tok of [viewerToken, consultantToken, pm]) {
    assert.equal((await json(base, 'GET', '/api/v1/admin/backlog', undefined, tok)).status, 403);
    assert.equal((await json(base, 'POST', '/api/v1/admin/backlog', { title: 'x' }, tok)).status, 403);
    assert.equal((await json(base, 'GET', '/api/v1/admin/backlog/export?format=csv', undefined, tok)).status, 403);
  }

  const first = await json(base, 'GET', '/api/v1/admin/backlog', undefined, adminToken);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const seeded = first.data.data.length;
  assert.ok(seeded >= 20);
  assert.ok(first.data.data.every((i: any) => /^https:\/\//.test(i.sourceUrl) && i.sourceLabel));
  assert.ok(first.data.meta?.seededAt);

  // Delete a seed item: it must not come back on the next load.
  const victim = first.data.data[0];
  assert.equal((await json(base, 'DELETE', `/api/v1/admin/backlog/${victim.id}`, undefined, adminToken)).status, 200);
  const second = await json(base, 'GET', '/api/v1/admin/backlog', undefined, adminToken);
  assert.equal(second.data.seededNow, 0);
  assert.equal(second.data.data.length, seeded - 1);
  assert.ok(!second.data.data.some((i: any) => i.id === victim.id));

  // Create twice with the same Idempotency-Key: one record.
  const key = 'backlog-test-key-0001';
  const c1 = await jsonH(base, 'POST', '/api/v1/admin/backlog', { title: 'Backlog test item', type: 'bug' }, adminToken, { 'Idempotency-Key': key });
  assert.equal(c1.status, 201, JSON.stringify(c1.data));
  const c2 = await jsonH(base, 'POST', '/api/v1/admin/backlog', { title: 'Backlog test item', type: 'bug' }, adminToken, { 'Idempotency-Key': key });
  assert.equal(c2.status, 200);
  assert.equal(c2.data.data.id, c1.data.data.id);
  assert.equal(c1.data.data.idempotencyKey, undefined, 'the key is not sent back');
  const id = c1.data.data.id;

  // PATCH: bad values name the field and change nothing; good values save.
  const bad = await json(base, 'PATCH', `/api/v1/admin/backlog/${id}`, { status: 'doing', title: 'changed' }, adminToken);
  assert.equal(bad.status, 400);
  assert.equal(bad.data.field, 'status');
  const unknownField = await json(base, 'PATCH', `/api/v1/admin/backlog/${id}`, { createdBy: 'x' }, adminToken);
  assert.equal(unknownField.status, 400);
  const ok = await json(base, 'PATCH', `/api/v1/admin/backlog/${id}`, { status: 'in_progress', targetQuarter: '2027-Q2', tags: ['Go Live'] }, adminToken);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.data.status, 'in_progress');
  assert.equal(ok.data.data.title, 'Backlog test item');
  assert.deepEqual(ok.data.data.tags, ['go-live']);

  // Audit trail.
  const logs = await json(base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  const actions = logs.data.data.filter((l: any) => l.entityType === 'admin_backlog').map((l: any) => l.action);
  for (const a of ['BACKLOG_SEEDED', 'BACKLOG_ITEM_DELETED', 'BACKLOG_ITEM_CREATED', 'BACKLOG_ITEM_UPDATED']) assert.ok(actions.includes(a), a);
  const upd = logs.data.data.find((l: any) => l.action === 'BACKLOG_ITEM_UPDATED' && l.entityId === id);
  assert.deepEqual(upd.details.status, { from: 'backlog', to: 'in_progress' });

  // Export.
  const csv = await fetch(`${base}/api/v1/admin/backlog/export?format=csv`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type') || '', /text\/csv/);
  const text = await csv.text();
  assert.match(text.split('\r\n')[0], /^id,title,/);
  assert.ok(text.includes('Backlog test item'));
  const js = await json(base, 'GET', '/api/v1/admin/backlog/export?format=json', undefined, adminToken);
  assert.equal(js.status, 200);
  assert.equal(js.data.items.length, seeded);
  assert.equal((await json(base, 'GET', '/api/v1/admin/backlog/export?format=xml', undefined, adminToken)).status, 400);

  // Delete the test item.
  assert.equal((await json(base, 'DELETE', `/api/v1/admin/backlog/${id}`, undefined, adminToken)).status, 200);
  assert.equal((await json(base, 'DELETE', `/api/v1/admin/backlog/${id}`, undefined, adminToken)).status, 404);
});

test('portfolio: admin and PM only, scoped per user, exports open and are audited', async () => {
  const base = demo!.base;
  const pm = await pmLogin();
  const pmEmail = 'pm.lead@ci-compass.local';
  // One project the PM manages and one the PM is not on.
  const mine = await freshProject('Portfolio-mine', pmEmail);
  const hidden = await freshProject('Portfolio-hidden');
  const r = await json(base, 'POST', `/api/v1/projects/${hidden.project.id}/risks`, { title: 'Hidden portfolio risk', likelihood: 5, impact: 5 }, adminToken);
  assert.equal(r.status, 201, JSON.stringify(r.data));

  // Permissions, on the server.
  assert.equal((await json(base, 'GET', '/api/v1/portfolio')).status, 401);
  assert.equal((await json(base, 'GET', '/api/v1/portfolio/export?format=pdf')).status, 401);
  for (const tok of [viewerToken, consultantToken]) {
    assert.equal((await json(base, 'GET', '/api/v1/portfolio', undefined, tok)).status, 403);
    assert.equal((await json(base, 'GET', '/api/v1/portfolio/export?format=pdf', undefined, tok)).status, 403);
    assert.equal((await json(base, 'GET', '/api/v1/portfolio/export?format=xlsx', undefined, tok)).status, 403);
  }

  // Scope: the PM sees exactly the projects GET /projects gives them; the admin sees everything.
  const admin = await json(base, 'GET', '/api/v1/portfolio?status=all', undefined, adminToken);
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const adminIds = admin.data.data.projects.map((p: any) => p.id);
  assert.ok(adminIds.includes(hidden.project.id) && adminIds.includes(mine.project.id));
  const pmView = await json(base, 'GET', '/api/v1/portfolio?status=all', undefined, pm);
  assert.equal(pmView.status, 200);
  const pmIds = pmView.data.data.projects.map((p: any) => p.id).sort();
  const pmProjects = (await json(base, 'GET', '/api/v1/projects', undefined, pm)).data.data.map((p: any) => p.id).sort();
  assert.deepEqual(pmIds, pmProjects);
  assert.ok(pmIds.includes(mine.project.id));
  assert.ok(!pmIds.includes(hidden.project.id));
  assert.ok(!JSON.stringify(pmView.data).includes('Hidden portfolio risk'), 'no data from projects outside scope');
  assert.ok(!JSON.stringify(pmView.data).includes('Portfolio-hidden customer'));

  // Filters: one customer only.
  const one = await json(base, 'GET', `/api/v1/portfolio?customerId=${mine.customer.id}`, undefined, pm);
  assert.deepEqual(one.data.data.projects.map((p: any) => p.id), [mine.project.id]);

  // Bad format.
  assert.equal((await json(base, 'GET', '/api/v1/portfolio/export?format=docx', undefined, adminToken)).status, 400);

  // PDF as the PM: opens, footer, nothing out of scope.
  const pdfRes = await fetch(`${base}/api/v1/portfolio/export?format=pdf&status=all`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
  assert.match(pdfRes.headers.get('content-disposition') || '', /attachment; filename="engagement-portfolio-\d{4}-\d{2}-\d{2}\.pdf"/);
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: new Uint8Array(await pdfRes.arrayBuffer()) });
  const pdf = await parser.getText();
  await parser.destroy();
  for (const page of pdf.pages) assert.match(page.text, /Generated \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC by .*Internal – not for client distribution/);
  assert.match(pdf.text, /Portfolio-mine project/);
  assert.doesNotMatch(pdf.text, /Portfolio-hidden|Hidden portfolio risk/);

  // Excel as the admin, filtered to the hidden customer: only that customer.
  const xRes = await fetch(`${base}/api/v1/portfolio/export?format=xlsx&customerId=${hidden.customer.id}`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(xRes.status, 200);
  assert.match(xRes.headers.get('content-type') || '', /spreadsheetml/);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xRes.arrayBuffer()));
  const rk = wb.getWorksheet('Risk register')!;
  assert.equal(rk.getRow(6).getCell(5).value, 'Hidden portfolio risk');
  assert.equal(rk.getRow(6).getCell(2).value, 25);
  assert.match(String(rk.getCell('A3').value), /Internal – not for client distribution/);
  const eng = wb.getWorksheet('Engagements')!;
  assert.equal(eng.getRow(6).getCell(3).value, 'Portfolio-hidden project');
  assert.equal(eng.getRow(7).getCell(2).value, null, 'filter honoured: one engagement');

  // Audit: one entry per export, with format and filters.
  const logs = await json(base, 'GET', '/api/v1/admin/audit-logs', undefined, adminToken);
  const exports = logs.data.data.filter((l: any) => l.action === 'PORTFOLIO_EXPORTED');
  const pmPdf = exports.find((l: any) => l.actorEmail === pmEmail && l.details.format === 'pdf');
  assert.ok(pmPdf, 'PM PDF export audited');
  assert.equal(pmPdf.details.filters.status, 'all');
  const adminXlsx = exports.find((l: any) => l.actorEmail === 'admin@ci-compass.local' && l.details.format === 'xlsx');
  assert.ok(adminXlsx, 'admin Excel export audited');
  assert.equal(adminXlsx.details.filters.customerId, hidden.customer.id);
  assert.equal(adminXlsx.details.engagements, 1);
  // Refused exports leave no audit entry.
  assert.ok(!exports.some((l: any) => l.actorRole === 'viewer' || l.actorRole === 'cmdb_consultant'));
});

// ---------------------------------------------------------------------------------------------
// Assessment mode: an admin can lock writes off, nobody can unlock them in the app
// ---------------------------------------------------------------------------------------------

test('assessment mode: admin turns it on, writes and provisioning are refused, admin turns it off only with a reason', async () => {
  const b = await boot({ DEMO_LOGIN: 'true' });
  try {
    const admin = await demoLogin(b.base, 'admin@ci-compass.local');
    const consultant = await demoLogin(b.base, 'cmdb.architect@ci-compass.local');
    const put = (body: unknown, t = admin) => json(b.base, 'PUT', '/api/v1/admin/servicenow-write-settings', body, t);

    const start = await json(b.base, 'GET', '/api/v1/admin/servicenow-write-settings', undefined, admin);
    assert.equal(start.data.settings.assessmentMode, false);
    assert.equal(start.data.settings.writesEnabled, true, 'outside assessment mode the default stays writes ON');

    assert.equal((await put({ assessmentMode: true }, consultant)).status, 403, 'only an admin can turn it on');
    const on = await put({ assessmentMode: true });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    assert.equal(on.data.settings.assessmentMode, true);
    assert.equal(on.data.settings.writesEnabled, false);
    assert.equal(on.data.settings.nonCmdbTableWrites, false);

    // Writes cannot be re-opened while the mode is on, not even together with turning it off
    for (const body of [
      { writesEnabled: true },
      { nonCmdbTableWrites: true },
      { writesEnabled: true, assessmentMode: false, reason: 'assessment finished' },
    ]) {
      const r = await put(body);
      assert.equal(r.status, 409, `${JSON.stringify(body)} -> ${r.status}`);
      assert.equal(r.data.code, 'ASSESSMENT_MODE_LOCKED');
    }
    for (const body of [{ assessmentMode: false }, { assessmentMode: false, reason: 'short' }]) {
      const r = await put(body);
      assert.equal(r.status, 400, `${JSON.stringify(body)} -> ${r.status}`);
      assert.equal(r.data.code, 'ASSESSMENT_OFF_REASON_REQUIRED');
    }
    assert.equal((await put({ assessmentMode: false, reason: 'assessment finished' }, consultant)).status, 403, 'only an admin can turn it off');
    const still = await json(b.base, 'GET', '/api/v1/admin/servicenow-write-settings', undefined, admin);
    assert.equal(still.data.settings.assessmentMode, true);
    assert.equal(still.data.settings.writesEnabled, false);

    // Provisioning, dry runs and IRE tools are refused for Admin and non-admins remain blocked (403)
    for (const [t, p, body] of [
      [admin, '/api/v1/pdi/provision-execute', {}],
      [admin, '/api/v1/pdi/provision-execute', { dryRun: true }],
      [admin, '/API/v1/PDI/Provision-Execute', { dryRun: true }],
      [admin, '/api/v1/pdi/provision-preview', {}],
      [admin, '/api/v1/pdi/ire-evaluate', { name: 'x' }],
    ] as const) {
      const r = await json(b.base, 'POST', p, body, t);
      assert.equal(r.status, 423, `${p} ${JSON.stringify(body)} -> ${r.status}`);
      assert.equal(r.data.code, 'ASSESSMENT_MODE');
    }
    const consultantDenied = await json(b.base, 'POST', '/API/v1/PDI/Provision-Execute', { dryRun: true }, consultant);
    assert.equal(consultantDenied.status, 403);

    const audit = await json(b.base, 'GET', '/api/v1/admin/audit-logs', undefined, admin);
    assert.ok(audit.data.data.some((a: any) => a.action === 'ASSESSMENT_MODE_ENABLED'), 'turning it on is audited');

    // Admin turns it off with a reason: audited, recorded in the history, writes stay off
    const off = await put({ assessmentMode: false, reason: 'assessment finished' });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    assert.equal(off.data.settings.assessmentMode, false);
    assert.equal(off.data.settings.writesEnabled, false, 'clearing the mode does not re-open writes by itself');
    const hist = off.data.settings.assessmentModeHistory;
    assert.deepEqual(hist.map((e: any) => e.on), [true, false]);
    assert.equal(hist[1].reason, 'assessment finished');
    const audit2 = await json(b.base, 'GET', '/api/v1/admin/audit-logs', undefined, admin);
    const cleared = audit2.data.data.find((a: any) => a.action === 'ASSESSMENT_MODE_CLEARED');
    assert.ok(cleared, 'turning it off is audited');
    assert.equal(cleared.details.reason, 'assessment finished');
    assert.equal(cleared.details.via, 'admin');
    assert.equal((await put({ writesEnabled: true })).status, 200, 'after the mode is off an admin can switch writes on again on purpose');
  } finally {
    await stop(b);
  }
});

test('assessment mode: the deployment setting locks every workspace from start-up', async () => {
  const b = await boot({ DEMO_LOGIN: 'true', CI_COMPASS_ASSESSMENT_MODE: 'true' });
  try {
    const admin = await demoLogin(b.base, 'admin@ci-compass.local');
    const s = await json(b.base, 'GET', '/api/v1/admin/servicenow-write-settings', undefined, admin);
    assert.equal(s.data.settings.assessmentMode, true);
    assert.equal(s.data.settings.assessmentModeSource, 'env');
    assert.equal(s.data.settings.writesEnabled, false);
    assert.equal((await json(b.base, 'PUT', '/api/v1/admin/servicenow-write-settings', { writesEnabled: true }, admin)).status, 409);
    const envOff = await json(b.base, 'PUT', '/api/v1/admin/servicenow-write-settings', { assessmentMode: false, reason: 'try to clear the env lock' }, admin);
    assert.equal(envOff.status, 409);
    assert.equal(envOff.data.code, 'ASSESSMENT_MODE_ENV_LOCKED', 'an admin cannot clear the deployment lock');
    assert.equal((await json(b.base, 'POST', '/api/v1/pdi/provision-execute', { dryRun: true }, admin)).status, 423);
  } finally {
    await stop(b);
  }
});

test('assessment mode: the operator script clears it, with a reason in the audit log and writes stay off', { skip: hasTestPg }, async () => {
  const b = await boot({ DEMO_LOGIN: 'true' });
  let b2: Booted | undefined;
  try {
    const admin = await demoLogin(b.base, 'admin@ci-compass.local');
    assert.equal((await json(b.base, 'PUT', '/api/v1/admin/servicenow-write-settings', { assessmentMode: true }, admin)).status, 200);
    await stop(b, true);

    const { spawnSync } = await import('node:child_process');
    const run = (args: string[]) =>
      // The built script, as an operator runs it on the server (node dist/assessment-mode.cjs).
      spawnSync(process.execPath, [path.join(ROOT, 'dist', 'assessment-mode.cjs'), ...args], {
        cwd: b.dir,
        env: { PATH: process.env.PATH || '', HOME: b.dir, STORAGE_BACKEND: 'pglite', ALLOW_EMBEDDED_PG: 'true', NODE_ENV: 'production' },
        encoding: 'utf8',
      });
    const noReason = run(['off', '--by', 'test-operator']);
    assert.equal(noReason.status, 2, 'a reason is required');
    const off = run(['off', '--by', 'test-operator', '--reason', 'assessment finished']);
    assert.equal(off.status, 0, off.stderr + off.stdout);
    assert.match(off.stdout, /assessment mode OFF, writes OFF/);

    b2 = await boot({ DEMO_LOGIN: 'true' }, b.dir);
    const admin2 = await demoLogin(b2.base, 'admin@ci-compass.local');
    const s = await json(b2.base, 'GET', '/api/v1/admin/servicenow-write-settings', undefined, admin2);
    assert.equal(s.data.settings.assessmentMode, false);
    assert.equal(s.data.settings.writesEnabled, false, 'clearing the mode does not re-open writes by itself');
    const audit = await json(b2.base, 'GET', '/api/v1/admin/audit-logs', undefined, admin2);
    const cleared = audit.data.data.find((a: any) => a.action === 'ASSESSMENT_MODE_CLEARED');
    assert.ok(cleared, 'clearing is audited');
    assert.equal(cleared.details.reason, 'assessment finished');
  } finally {
    await stop(b2);
    await stop(b);
  }
});

// ---------------------------------------------------------------------------------------------
// Evidence pack v2: built and hashed on the server, fail closed, audited, verifiable
// ---------------------------------------------------------------------------------------------

test('evidence pack: rejects offline JSON ingest, requires auth and refuses when no live CMDB telemetry exists', async () => {
  const base = demo!.base;
  const records = [
    { sys_id: 'bbb1', name: 'Ledger Service', sys_class_name: 'cmdb_ci_service_business', owned_by: 'Kim', busines_criticality: '1 - most critical', vendor: 'Acme' },
  ];
  assert.equal((await json(base, 'POST', '/api/v1/pdi/ingest-offline', { tableName: 'cmdb_ci', records, syncMode: 'replace' }, adminToken)).status, 404);
  assert.equal((await json(base, 'GET', '/api/v1/assurance/evidence-pack')).status, 401);

  const r = await fetch(`${base}/api/v1/assurance/evidence-pack?format=json&framework=DORA`, { headers: { Authorization: `Bearer ${viewerToken}` } });
  assert.equal(r.status, 409, 'evidence pack fails closed when no live ServiceNow CMDB scan is present');

  const bad = await json(
    base,
    'POST',
    '/api/v1/assurance/evidence-pack/verify',
    { schema: 'ci-compass-evidence/2', status: 'complete', integrity: { algorithm: 'sha256', sha256: '0'.repeat(64) } },
    viewerToken,
  );
  assert.equal(bad.status, 200);
  assert.equal(bad.data.matches, false);
  assert.equal((await json(base, 'POST', '/api/v1/assurance/evidence-pack/verify', { schema: 'x' }, viewerToken)).status, 400);
});

test('zero-copy mode endpoints: enforce auth/RBAC, validate sys_id and stay allowed in assessment mode', async () => {
  const base = demo!.base;
  assert.equal((await json(base, 'POST', '/api/v1/pdi/zero-copy')).status, 401);
  assert.equal((await json(base, 'GET', '/api/v1/pdi/zero-copy/tasks')).status, 401);
  assert.equal((await json(base, 'GET', '/api/v1/pdi/zero-copy/blast-radius/0123456789abcdef0123456789abcdef')).status, 401);

  assert.equal((await json(base, 'POST', '/api/v1/pdi/zero-copy', {}, viewerToken)).status, 403);
  const badId = await json(base, 'GET', '/api/v1/pdi/zero-copy/blast-radius/not-a-valid-sysid', undefined, viewerToken);
  assert.equal(badId.status, 400);

  // Even when Assessment Mode is ON, read-only Zero-Copy routes must NOT return 423 Locked
  assert.equal((await json(base, 'PUT', '/api/v1/admin/servicenow-write-settings', { assessmentMode: true }, adminToken)).status, 200);
  const badIdInAssessment = await json(base, 'GET', '/api/v1/pdi/zero-copy/blast-radius/bad', undefined, adminToken);
  assert.equal(badIdInAssessment.status, 400);
  const zcInAssessment = await json(base, 'POST', '/api/v1/pdi/zero-copy', {}, adminToken);
  assert.notEqual(zcInAssessment.status, 423);
});

test('unified KPIs (overall + per-project), RBAC, trends, multi-instance, gap workflows, Big-4 debate & learning', async () => {
  const base = demo!.base;
  assert.equal((await json(base, 'GET', '/api/v1/kpis/dashboard')).status, 401);

  const projsRes = await json(base, 'GET', '/api/v1/projects', undefined, adminToken);
  const project = projsRes.data.data[0];
  assert.ok(project?.id);

  // RBAC: viewer gets filtered KPIs, admin gets full catalog
  const viewerDash = await json(base, 'GET', '/api/v1/kpis/dashboard', undefined, viewerToken);
  const adminDash = await json(base, 'GET', '/api/v1/kpis/dashboard', undefined, adminToken);
  assert.equal(viewerDash.status, 200);
  assert.equal(adminDash.status, 200);
  assert.equal(viewerDash.data.scope, 'overall');
  assert.ok(viewerDash.data.dashboard.kpis.length < adminDash.data.dashboard.kpis.length);

  // Per-project KPI dashboard fails closed on snapshot before an instance is registered
  const projDash = await json(base, 'GET', `/api/v1/kpis/dashboard?projectId=${encodeURIComponent(project.id)}`, undefined, adminToken);
  assert.equal(projDash.status, 200);
  assert.equal(projDash.data.scope, 'project');

  assert.equal((await json(base, 'POST', '/api/v1/kpis/snapshot', { projectId: project.id }, viewerToken)).status, 403);
  const preInstSnap = await json(base, 'POST', '/api/v1/kpis/snapshot', { projectId: project.id }, adminToken);
  assert.equal(preInstSnap.status, 400);

  // Multi-instance registration SSRF + secret redaction + schema/policy endpoints + regulatory isolation metadata
  const isoCust = await json(
    base,
    'POST',
    '/api/v1/customers',
    {
      name: 'Nordic Financial Corp',
      industry: 'Financial Services',
      sector: 'financial_services',
      regulatoryFrameworks: ['GDPR', 'DORA', 'NIS2'],
      isolationTier: 'dedicated_schema',
      dataResidencyRegion: 'eu-north-1',
    },
    adminToken,
  );
  assert.equal(isoCust.status, 201);
  assert.equal(isoCust.data.data.isolationTier, 'dedicated_schema');
  assert.deepEqual(isoCust.data.data.regulatoryFrameworks, ['GDPR', 'DORA', 'NIS2']);

  const badInst = await json(base, 'POST', '/api/v1/instances', { customerId: project.customerId, name: 'Bad', instanceUrl: 'http://127.0.0.1' }, adminToken);
  assert.equal(badInst.status, 400);
  const goodInst = await json(
    base,
    'POST',
    '/api/v1/instances',
    { customerId: project.customerId, projectId: project.id, name: 'Prod Brazil', instanceUrl: 'https://acme-brazil.service-now.com', clientId: 'cid', clientSecret: 'super-secret' },
    adminToken,
  );
  assert.equal(goodInst.status, 201);
  assert.equal(goodInst.data.data.sealedCredentials, undefined);
  assert.equal(goodInst.data.data.hasStoredCredentials, true);

  const schemaRes = await json(base, 'GET', `/api/v1/instances/${goodInst.data.data.id}/schema-registry`, undefined, adminToken);
  assert.equal(schemaRes.status, 200);
  assert.ok(Array.isArray(schemaRes.data.tables));
  assert.ok(Array.isArray(schemaRes.data.profiles));
  const policyRes = await json(base, 'GET', `/api/v1/instances/${goodInst.data.data.id}/policy-logs`, undefined, adminToken);
  assert.equal(policyRes.status, 200);
  assert.ok(Array.isArray(policyRes.data.logs));

  // Snapshot + daily/weekly/monthly trends once an instance is registered
  const snapRes = await json(base, 'POST', '/api/v1/kpis/snapshot', { projectId: project.id, instanceId: goodInst.data.data.id }, adminToken);
  assert.equal(snapRes.status, 201);
  assert.ok(snapRes.data.scanRun?.evidenceDigestSha256);

  const dailyRes = await json(base, 'GET', `/api/v1/kpis/trends?granularity=daily&projectId=${encodeURIComponent(project.id)}`, undefined, adminToken);
  const weeklyRes = await json(base, 'GET', '/api/v1/kpis/trends?granularity=weekly', undefined, adminToken);
  const monthlyRes = await json(base, 'GET', '/api/v1/kpis/trends?granularity=monthly', undefined, adminToken);
  assert.equal(dailyRes.status, 200);
  assert.ok(dailyRes.data.points.length > 0 && weeklyRes.data.points.length > 0 && monthlyRes.data.points.length > 0);

  // Gap -> Workflow + Big-4 Debate + Human Oversight + Learning Feed
  const gapsRes = await json(base, 'GET', `/api/v1/gaps?projectId=${encodeURIComponent(project.id)}`, undefined, adminToken);
  assert.ok(gapsRes.data.data.length > 0);
  const wfRes = await json(
    base,
    'POST',
    '/api/v1/workflows/from-gap',
    { gapId: gapsRes.data.data[0].id, projectId: project.id, targetSystem: 'in_app_sdlc' },
    adminToken,
  );
  assert.equal(wfRes.status, 201);
  assert.ok(wfRes.data.workflow.servicenowScriptJs.includes('Glide'));

  const debRes = await json(base, 'POST', '/api/v1/debates/run', { projectId: project.id, topic: 'Brazil Upgrade' }, adminToken);
  assert.equal(debRes.status, 201);
  assert.equal(debRes.data.session.rounds.length, 3);
  const decRes = await json(
    base,
    'POST',
    `/api/v1/debates/${debRes.data.session.id}/decision`,
    { decision: 'approved', rationale: 'Signed off in integration test' },
    adminToken,
  );
  assert.equal(decRes.status, 201);

  const learnRes = await json(base, 'GET', '/api/v1/learning/best-practices', undefined, viewerToken);
  assert.equal(learnRes.status, 200);
  assert.ok(learnRes.data.practices.length >= 4);
});

test('admin impersonation: admin only, enforces target RBAC, blocks nesting, audits start/stop/actions and revokes on exit', async () => {
  const base = demo!.base;
  const pm = await pmLogin();
  const adminId = await userId('admin@ci-compass.local');
  const viewerId = await userId('executive.viewer@ci-compass.local');
  const pmId = await userId('pm.lead@ci-compass.local');

  // Anonymous and non-admin callers are denied
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: viewerId })).status, 401);
  assert.equal((await json(base, 'POST', '/api/v1/auth/stop-impersonate')).status, 401);
  for (const tok of [viewerToken, consultantToken, pm]) {
    const denied = await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: viewerId }, tok);
    assert.equal(denied.status, 403);
  }

  // Invalid targets: missing, unknown, self or non-impersonating stop
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', {}, adminToken)).status, 400);
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: 'no-such-user' }, adminToken)).status, 404);
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: adminId }, adminToken)).status, 400);
  assert.equal((await json(base, 'POST', '/api/v1/auth/stop-impersonate', {}, adminToken)).status, 400);

  // Start impersonating the viewer
  const startViewer = await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: viewerId }, adminToken);
  assert.equal(startViewer.status, 200, JSON.stringify(startViewer.data));
  const impViewerTok = startViewer.data.token as string;
  assert.equal(startViewer.data.user.id, viewerId);
  assert.equal(startViewer.data.user.role, 'viewer');
  assert.equal(startViewer.data.impersonatedBy.email, 'admin@ci-compass.local');

  // Target RBAC is enforced and nested impersonation is blocked
  const meViewer = await json(base, 'GET', '/api/v1/auth/me', undefined, impViewerTok);
  assert.equal(meViewer.status, 200);
  assert.equal(meViewer.data.user.email, 'executive.viewer@ci-compass.local');
  assert.equal(meViewer.data.impersonatedBy.email, 'admin@ci-compass.local');
  assert.equal((await json(base, 'GET', '/api/v1/admin/audit-logs', undefined, impViewerTok)).status, 403);
  assert.equal((await json(base, 'GET', '/api/v1/portfolio', undefined, impViewerTok)).status, 403);
  assert.equal((await json(base, 'POST', '/api/v1/customers', { name: 'Blocked Viewer Cust', industry: 'IT' }, impViewerTok)).status, 403);
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: pmId }, impViewerTok)).status, 403);

  // Sliding renewal keeps impersonatedBy intact
  const ext = await json(base, 'POST', '/api/v1/auth/session/extend', {}, impViewerTok);
  assert.equal(ext.status, 200);
  assert.equal(ext.data.impersonatedBy.email, 'admin@ci-compass.local');

  // Exit impersonation restores admin and revokes the impersonation token
  const stopViewer = await json(base, 'POST', '/api/v1/auth/stop-impersonate', {}, impViewerTok);
  assert.equal(stopViewer.status, 200, JSON.stringify(stopViewer.data));
  const restoredAdminTok = stopViewer.data.token as string;
  assert.equal(stopViewer.data.user.role, 'admin');
  assert.equal(stopViewer.data.impersonatedBy, null);
  assert.equal((await json(base, 'GET', '/api/v1/auth/me', undefined, impViewerTok)).status, 401);

  // Impersonating PM tags PM mutations with impersonatedBy in the audit log
  const startPm = await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: pmId }, restoredAdminTok);
  assert.equal(startPm.status, 200);
  const impPmTok = startPm.data.token as string;
  const custCreate = await json(base, 'POST', '/api/v1/customers', { name: 'Impersonated PM Customer', industry: 'Retail' }, impPmTok);
  assert.equal(custCreate.status, 201, JSON.stringify(custCreate.data));
  const stopPm = await json(base, 'POST', '/api/v1/auth/stop-impersonate', {}, impPmTok);
  assert.equal(stopPm.status, 200);
  const finalAdminTok = stopPm.data.token as string;

  // Suspended user cannot be impersonated; another admin cannot be impersonated
  const susp = await json(base, 'PATCH', `/api/v1/admin/users/${viewerId}`, { status: 'suspended' }, finalAdminTok);
  assert.equal(susp.status, 200);
  assert.equal((await json(base, 'POST', '/api/v1/auth/impersonate', { targetUserId: viewerId }, finalAdminTok)).status, 400);
  assert.equal((await json(base, 'PATCH', `/api/v1/admin/users/${viewerId}`, { status: 'approved' }, finalAdminTok)).status, 200);

  // Audit logs contain start, stop and attributed PM mutation
  const logs = await json(base, 'GET', '/api/v1/admin/audit-logs', undefined, finalAdminTok);
  assert.equal(logs.status, 200);
  const entries = logs.data.data as any[];
  assert.ok(entries.some((e) => e.action === 'IMPERSONATION_STARTED' && e.actorEmail === 'admin@ci-compass.local' && e.entityId === viewerId));
  assert.ok(entries.some((e) => e.action === 'IMPERSONATION_STOPPED' && e.actorEmail === 'admin@ci-compass.local' && e.entityId === viewerId));
  const pmCustAudit = entries.find((e) => e.action === 'CUSTOMER_CREATED' && e.entityId === custCreate.data.data.id);
  assert.ok(pmCustAudit, 'customer create while impersonating is audited');
  assert.equal(pmCustAudit.actorEmail, 'pm.lead@ci-compass.local');
  assert.equal(pmCustAudit.details.impersonatedBy, 'admin@ci-compass.local');
});



