/**
 * PostgreSQL storage: tenant isolation (row-level security and the request data layer),
 * persistence across restarts, write conflicts, privileges and the JSON import.
 * Skipped unless TEST_PG_ADMIN_URL is set (see tests/helpers/pg.ts and docs/TESTING.md).
 * The API part boots dist/server.cjs: run `npm run build` first (npm test does this).
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { createTestDatabase, hasTestPg, serverDbEnv, TestDatabase } from './helpers/pg.ts';
import { buildInitialSeedState } from '../src/server/database.ts';
import { PgStore, createPool } from '../src/server/db/pgStore.ts';
import { runMigrations } from '../src/server/db/migrate.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER = path.join(ROOT, 'dist', 'server.cjs');

// Seed ids (src/server/database.ts buildInitialSeedState)
const U = {
  admin: '11111111-1111-4111-8111-111111111101',
  pm: '11111111-1111-4111-8111-111111111102',
  consultant: '11111111-1111-4111-8111-111111111103', // projects p1 p2 p4 p5 -> customers c1 c2 c4 c5
  viewer: '11111111-1111-4111-8111-111111111104', // projects p1 p3 -> customers c1 c3
};
const C = {
  c1: '22222222-2222-4222-8222-222222222201',
  c2: '22222222-2222-4222-8222-222222222202',
  c3: '22222222-2222-4222-8222-222222222203',
  c4: '22222222-2222-4222-8222-222222222204',
  c5: '22222222-2222-4222-8222-222222222205',
};
const P = {
  p1: '33333333-3333-4333-8333-333333333301',
  p2: '33333333-3333-4333-8333-333333333302',
  p3: '33333333-3333-4333-8333-333333333303',
};

function buildMultiTenantTestState() {
  const base = buildInitialSeedState();
  const ts = new Date().toISOString();
  base.customers = [
    { id: C.c1, code: 'CUST-01', name: 'Customer 1', industry: 'Banking', region: 'EU', tier: 'Enterprise', primaryContactName: '', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: C.c2, code: 'CUST-02', name: 'Customer 2', industry: 'Retail', region: 'US', tier: 'Enterprise', primaryContactName: '', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: C.c3, code: 'CUST-03', name: 'Customer 3', industry: 'Tech', region: 'EU', tier: 'Mid-Market', primaryContactName: '', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: C.c4, code: 'CUST-04', name: 'Customer 4', industry: 'Health', region: 'APAC', tier: 'Strategic', primaryContactName: '', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: C.c5, code: 'CUST-05', name: 'Customer 5', industry: 'Auto', region: 'EMEA', tier: 'Enterprise', primaryContactName: '', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: U.admin, createdAt: ts, updatedAt: ts },
  ];
  base.projects = [
    { id: P.p1, customerId: C.c1, code: 'PRJ-01', name: 'Project 1', description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: U.pm, createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: P.p2, customerId: C.c2, code: 'PRJ-02', name: 'Project 2', description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: U.pm, createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: P.p3, customerId: C.c3, code: 'PRJ-03', name: 'Project 3', description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: U.pm, createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: '33333333-3333-4333-8333-333333333304', customerId: C.c4, code: 'PRJ-04', name: 'Project 4', description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: U.pm, createdBy: U.admin, createdAt: ts, updatedAt: ts },
    { id: '33333333-3333-4333-8333-333333333305', customerId: C.c5, code: 'PRJ-05', name: 'Project 5', description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: U.pm, createdBy: U.admin, createdAt: ts, updatedAt: ts },
  ];
  base.project_members = [
    { id: '77777777-7777-4777-8777-777777777701', projectId: P.p1, userId: U.admin, projectRole: 'architect', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777702', projectId: P.p1, userId: U.pm, projectRole: 'project_manager', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777703', projectId: P.p1, userId: U.consultant, projectRole: 'cmdb_consultant', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777704', projectId: P.p1, userId: U.viewer, projectRole: 'viewer', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777705', projectId: P.p2, userId: U.consultant, projectRole: 'cmdb_consultant', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777706', projectId: P.p3, userId: U.viewer, projectRole: 'viewer', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777707', projectId: '33333333-3333-4333-8333-333333333304', userId: U.consultant, projectRole: 'cmdb_consultant', assignedBy: U.admin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777708', projectId: '33333333-3333-4333-8333-333333333305', userId: U.consultant, projectRole: 'cmdb_consultant', assignedBy: U.admin, assignedAt: ts },
  ];
  base.customer_table_exceptions = [
    { id: 'ex-1', customerId: C.c1, projectId: P.p1, tableName: 'cmdb_ci_server', reachabilityStatus: 'reachable_empty', csdmVersion: 'both', reasonCategory: 'Out of Phase Scope', justification: 'Test exception', affectedKpiIds: [], status: 'approved', approvedBy: U.admin, approvedAt: ts, requestedBy: U.consultant, createdAt: ts, updatedAt: ts },
  ];
  base.customer_scenarios = [
    { id: 'sc-1', customerId: C.c1, projectId: P.p1, scenarioCode: 'SC-01', title: 'Test Scenario', industryDomain: 'Banking', csdmFocus: 'Foundation', targetStage: 'Walk', description: '', expectedOutcome: '', primaryServiceName: 'Service', linkedTables: [], priority: 'medium', status: 'validated', createdBy: U.admin, createdAt: ts },
  ];
  return base;
}

const skip = hasTestPg ? false : 'TEST_PG_ADMIN_URL not set';
const MIGRATIONS = fs
  .readdirSync(path.join(ROOT, 'db', 'migrations'))
  .filter((f) => /^\d{3}_.+\.sql$/.test(f) && !f.endsWith('.down.sql'))
  .map((f) => f.replace(/\.sql$/, ''))
  .sort();
const LATEST_MIGRATION = MIGRATIONS[MIGRATIONS.length - 1];

// ------------------------------------------------------------------ helpers
async function withScope<T>(url: string, tenants: string[], fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url, options: '-c role=ci_compass_app' });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_ids', $1, true)", [tenants.join(',')]);
    const out = await fn(c);
    await c.query('ROLLBACK');
    return out;
  } finally {
    await c.end();
  }
}

async function expectPgError(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (err: any) => {
    assert.equal(err.code, code, `expected SQLSTATE ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

interface Booted {
  proc: ChildProcess;
  base: string;
  dir: string;
  log: () => string;
}

async function boot(env: Record<string, string>): Promise<Booted> {
  assert.ok(fs.existsSync(SERVER), 'dist/server.cjs missing: run `npm run build` first');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csdm-pg-'));
  const port = 4400 + Math.floor(Math.random() * 500);
  const proc = spawn(process.execPath, [SERVER], {
    cwd: dir,
    env: { PATH: process.env.PATH || '', HOME: dir, NODE_ENV: 'production', PORT: String(port), DEMO_LOGIN: 'true', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout!.on('data', (d) => (log += d));
  proc.stderr!.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`${base}/api/health/storage`);
      if (r.ok) return { proc, base, dir, log: () => log };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error(`server did not start:\n${log}`);
}

async function stop(b: Booted | undefined) {
  if (!b) return;
  const exited = new Promise((r) => b.proc.once('exit', r));
  b.proc.kill();
  await exited;
  fs.rmSync(b.dir, { recursive: true, force: true });
}

async function call(base: string, method: string, url: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}

async function login(base: string, email: string): Promise<string> {
  const init = await call(base, 'POST', '/api/v1/auth/microsoft/initiate', undefined, { email });
  assert.equal(init.status, 200, JSON.stringify(init.data));
  const ver = await call(base, 'POST', '/api/v1/auth/mfa/verify', undefined, {
    challengeId: init.data.challengeId,
    code: init.data.totpSetup.sandboxLiveCode,
  });
  assert.equal(ver.status, 200, JSON.stringify(ver.data));
  return ver.data.token;
}

// ------------------------------------------------------------------ database level
describe('row-level security (database level)', { skip }, () => {
  let db: TestDatabase;
  before(async () => {
    db = await createTestDatabase();
    const pool = createPool(db.adminUrl, { appRole: null });
    await runMigrations(pool, () => undefined);
    const c = await pool.connect();
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE ci_compass_owner');
    await PgStore.insertAll(c, buildMultiTenantTestState(), { upsert: false });
    await c.query('COMMIT');
    c.release();
    await pool.end();
  });
  after(async () => {
    await db?.drop();
  });

  test('no tenant scope = no customer rows at all (fail closed)', async () => {
    await withScope(db.appUrl, [], async (c) => {
      for (const t of ['customers', 'projects', 'project_members', 'stories', 'customer_table_exceptions', 'customer_scenarios']) {
        const r = await c.query(`SELECT count(*)::int AS n FROM ${t}`);
        assert.equal(r.rows[0].n, 0, t);
      }
      // global tables stay readable (login needs users)
      const u = await c.query('SELECT count(*)::int AS n FROM users');
      assert.ok(u.rows[0].n >= 4);
    });
  });

  test('a scope shows only its own tenant, in every customer-owned table', async () => {
    await withScope(db.appUrl, [C.c1], async (c) => {
      for (const t of ['customers', 'projects', 'project_members', 'project_charters', 'sprints', 'stories', 'customer_table_exceptions', 'customer_scenarios']) {
        const r = await c.query(`SELECT DISTINCT tenant_id FROM ${t}`);
        assert.ok(r.rows.every((x) => x.tenant_id === C.c1), `${t} leaked ${JSON.stringify(r.rows)}`);
      }
      const other = await c.query('SELECT id FROM projects WHERE id = $1', [P.p2]);
      assert.equal(other.rowCount, 0, 'project of customer 2 is visible to customer 1 scope');
    });
  });

  test('cannot insert, update or delete another tenant\'s rows', async () => {
    await withScope(db.appUrl, [C.c1], async (c) => {
      await expectPgError(
        c.query(`INSERT INTO projects (id, tenant_id, doc) VALUES ('x-p', $1, '{}')`, [C.c2]),
        '42501',
      );
    });
    await withScope(db.appUrl, [C.c1], async (c) => {
      const up = await c.query(`UPDATE projects SET doc = '{}' WHERE id = $1`, [P.p2]);
      assert.equal(up.rowCount, 0);
      const del = await c.query('DELETE FROM customers WHERE id = $1', [C.c2]);
      assert.equal(del.rowCount, 0);
      // moving one of my rows into another tenant is refused by WITH CHECK
      await expectPgError(c.query('UPDATE projects SET tenant_id = $1 WHERE id = $2', [C.c2, P.p1]), '42501');
    });
  });

  test('a child row cannot point at another tenant\'s project, even with both tenants in scope', async () => {
    await withScope(db.appUrl, [C.c1, C.c2], async (c) => {
      await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      await expectPgError(
        c.query(`INSERT INTO stories (id, tenant_id, project_id, doc) VALUES ('x-s', $1, $2, '{}')`, [C.c1, P.p2]),
        '23503',
      );
    });
  });

  test('value cases and CI inspector edits (migration 003) are tenant-isolated too', async () => {
    await withScope(db.appUrl, [C.c1, C.c2], async (c) => {
      await c.query(`INSERT INTO project_value_cases (id, tenant_id, project_id, doc) VALUES ('vc1', $1, $2, '{}')`, [C.c1, P.p1]);
      await c.query(`INSERT INTO project_value_cases (id, tenant_id, project_id, doc) VALUES ('vc2', $1, $2, '{}')`, [C.c2, P.p2]);
      await c.query(`INSERT INTO ci_overrides (id, tenant_id, project_id, doc) VALUES ('o1', $1, NULL, '{"ciId":"ci-1"}')`, [C.c1]);
      await c.query(`INSERT INTO ci_overrides (id, tenant_id, project_id, doc) VALUES ('o2', $1, NULL, '{"ciId":"ci-1"}')`, [C.c2]);
      // The same CI can carry different edits per customer, but only one per customer.
      await c.query('SAVEPOINT dup');
      await expectPgError(c.query(`INSERT INTO ci_overrides (id, tenant_id, doc) VALUES ('o3', $1, '{"ciId":"ci-1"}')`, [C.c1]), '23505');
      await c.query('ROLLBACK TO SAVEPOINT dup');
      await c.query("SELECT set_config('app.tenant_ids', $1, true)", [C.c1]);
      for (const t of ['project_value_cases', 'ci_overrides']) {
        const r = await c.query(`SELECT DISTINCT tenant_id FROM ${t}`);
        assert.deepEqual(r.rows, [{ tenant_id: C.c1 }], t);
      }
      const del = await c.query(`DELETE FROM ci_overrides WHERE id = 'o2'`);
      assert.equal(del.rowCount, 0, "cannot delete another tenant's CI edit");
      await expectPgError(c.query(`INSERT INTO ci_overrides (id, tenant_id, doc) VALUES ('o4', $1, '{"ciId":"ci-9"}')`, [C.c2]), '42501');
    });
    await withScope(db.appUrl, [C.c1, C.c2], async (c) => {
      await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      await expectPgError(
        c.query(`INSERT INTO project_value_cases (id, tenant_id, project_id, doc) VALUES ('vcx', $1, $2, '{}')`, [C.c1, P.p2]),
        '23503',
      );
    });
  });

  test('tenant scope per user: admin all, members only their customers, suspended none', async () => {
    const pool = createPool(db.appUrl);
    try {
      const scope = async (uid: string) =>
        ((await pool.query('SELECT app_tenants_for_user($1) AS t', [uid])).rows[0].t as string[]).sort();
      assert.deepEqual(await scope(U.admin), Object.values(C).sort());
      assert.deepEqual(await scope(U.viewer), [C.c1, C.c3].sort());
      assert.deepEqual(await scope(U.consultant), [C.c1, C.c2, C.c4, C.c5].sort());
      assert.deepEqual(await scope('no-such-user'), []);
    } finally {
      await pool.end();
    }
    const admin = new pg.Client({ connectionString: db.adminUrl });
    await admin.connect();
    await admin.query(`UPDATE users SET doc = jsonb_set(doc, '{status}', '"suspended"') WHERE id = $1`, [U.viewer]);
    const r = await admin.query('SELECT app_tenants_for_user($1) AS t', [U.viewer]);
    assert.deepEqual(r.rows[0].t, []);
    await admin.query(`UPDATE users SET doc = jsonb_set(doc, '{status}', '"approved"') WHERE id = $1`, [U.viewer]);
    await admin.end();
  });

  test('app role: audit log is append-only, no DDL, cannot switch RLS off', async () => {
    await withScope(db.appUrl, [C.c1], async (c) => {
      await c.query(`INSERT INTO audit_logs (id, doc) VALUES ('a-test', '{}')`);
    });
    await withScope(db.appUrl, [], (c) => expectPgError(c.query(`UPDATE audit_logs SET doc = '{}'`), '42501'));
    await withScope(db.appUrl, [], (c) => expectPgError(c.query('DELETE FROM audit_logs'), '42501'));
    await withScope(db.appUrl, [], (c) => expectPgError(c.query('CREATE TABLE evil (x int)'), '42501'));
    await withScope(db.appUrl, [], (c) => expectPgError(c.query('ALTER TABLE projects DISABLE ROW LEVEL SECURITY'), '42501'));
  });

  test('data layer: concurrent edits of the same record give a conflict, not a silent overwrite', async () => {
    const store = new PgStore(createPool(db.appUrl));
    try {
      const a = await store.load(U.admin);
      const b = await store.load(U.admin);
      (a.state.projects.find((p) => p.id === P.p1) as any).name = 'Renamed by A';
      (b.state.projects.find((p) => p.id === P.p1) as any).name = 'Renamed by B';
      assert.equal(await store.flush(a), true);
      await assert.rejects(store.flush(b), (err: any) => err.status === 409);
      const c = await store.load(U.admin);
      assert.equal(c.state.projects.find((p) => p.id === P.p1)!.name, 'Renamed by A');
    } finally {
      await store.pool.end();
    }
  });

  test('data layer: a snapshot never contains other tenants and cannot write into them', async () => {
    const store = new PgStore(createPool(db.appUrl));
    try {
      const v = await store.load(U.viewer);
      assert.deepEqual(new Set(v.state.customers.map((c) => c.id)), new Set([C.c1, C.c3]));
      assert.ok(v.state.projects.every((p) => p.customerId === C.c1 || p.customerId === C.c3));
      assert.ok(v.state.customer_table_exceptions.every((x) => x.customerId === C.c1 || x.customerId === C.c3));
      // Forge a project for customer 2 into the viewer's snapshot: the write is refused.
      v.state.projects.push({ ...(v.state.projects[0] as any), id: 'forged-project', customerId: C.c2, code: 'FORGED' });
      await assert.rejects(store.flush(v), (err: any) => err.status === 403);
      // Forge a story for a project the viewer cannot see: refused before reaching SQL.
      const v2 = await store.load(U.viewer);
      v2.state.stories.push({ ...(v2.state.stories[0] as any), id: 'forged-story', projectId: P.p2 });
      await assert.rejects(store.flush(v2), (err: any) => err.status === 403);
    } finally {
      await store.pool.end();
    }
  });
});

// ------------------------------------------------------------------ JSON import
describe('JSON import', { skip }, () => {
  let db: TestDatabase;
  let file: string;
  before(async () => {
    db = await createTestDatabase();
    const pool = createPool(db.adminUrl, { appRole: null });
    await runMigrations(pool, () => undefined);
    await pool.end();
    const state = buildMultiTenantTestState() as any;
    state.customers[0].name = 'Vanguard Capital (old sample name)';
    state.stories.push({ ...state.stories[0], id: 'orphan-story', projectId: 'missing-project' });
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'csdm-import-')), 'enterprise_platform.db.json');
    fs.writeFileSync(file, JSON.stringify(state));
  });
  after(async () => {
    await db?.drop();
  });

  const runImport = (...extra: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', path.join(ROOT, 'scripts/db-import-json.ts'), file, ...extra], {
      cwd: ROOT,
      env: { PATH: process.env.PATH || '', DOTENV_CONFIG_PATH: '/dev/null', DB_MIGRATION_URL: db.adminUrl },
      encoding: 'utf8',
    });

  test('dry run writes nothing; import is repeatable and skips orphans', async () => {
    const dry = runImport('--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    const admin = new pg.Client({ connectionString: db.adminUrl });
    await admin.connect();
    try {
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM customers')).rows[0].n, 0);

      const first = runImport();
      assert.equal(first.status, 0, first.stderr + first.stdout);
      assert.match(first.stdout, /skip stories orphan-story/);
      assert.match(first.stdout, /Vanguard renamed to Northwind/);
      const counts = async () =>
        (await admin.query(`SELECT (SELECT count(*) FROM customers)::int c, (SELECT count(*) FROM stories)::int s,
                                   (SELECT sum(version) FROM projects)::int v`)).rows[0];
      const afterFirst = await counts();
      assert.equal(afterFirst.c, 5);

      const second = runImport();
      assert.equal(second.status, 0, second.stderr);
      assert.deepEqual(await counts(), afterFirst, 'second import changed rows');
      const name = (await admin.query('SELECT doc->>$2 AS n FROM customers WHERE id = $1', [C.c1, 'name'])).rows[0].n;
      assert.match(name, /^Northwind/);
    } finally {
      await admin.end();
    }
  });
});

// ------------------------------------------------------------------ API level
describe('API on PostgreSQL: tenant isolation and persistence', { skip }, () => {
  let db: TestDatabase;
  let srv: Booted | undefined;
  let admin = '';
  let viewer = '';
  let consultant = '';

  before(async () => {
    db = await createTestDatabase();
    const pool = createPool(db.adminUrl, { appRole: null });
    await runMigrations(pool, () => undefined);
    const c = await pool.connect();
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE ci_compass_owner');
    await PgStore.insertAll(c, buildMultiTenantTestState(), { upsert: false });
    await c.query('COMMIT');
    c.release();
    await pool.end();

    srv = await boot(serverDbEnv(db));
    admin = await login(srv.base, 'admin@ci-compass.local');
    viewer = await login(srv.base, 'executive.viewer@ci-compass.local');
    consultant = await login(srv.base, 'cmdb.architect@ci-compass.local');
  });
  after(async () => {
    await stop(srv);
    await db?.drop();
  });

  test('storage health reports PostgreSQL and the schema version', async () => {
    const r = await call(srv!.base, 'GET', '/api/health/storage');
    assert.equal(r.status, 200);
    assert.equal(r.data.backend, 'postgres');
    assert.equal(r.data.schema, LATEST_MIGRATION);
  });

  test('customers list is limited to the caller\'s tenants', async () => {
    const ids = async (t: string) => ((await call(srv!.base, 'GET', '/api/v1/customers', t)).data.data as any[]).map((c) => c.id).sort();
    assert.deepEqual(await ids(admin), Object.values(C).sort());
    assert.deepEqual(await ids(viewer), [C.c1, C.c3].sort());
    assert.deepEqual(await ids(consultant), [C.c1, C.c2, C.c4, C.c5].sort());
  });

  test('asking for another tenant by id returns nothing (exceptions, scenarios, projects)', async () => {
    const ex = await call(srv!.base, 'GET', `/api/v1/governance/table-exceptions?customerId=${C.c2}`, viewer);
    assert.equal(ex.status, 200);
    assert.deepEqual(ex.data.data, []);
    const sc = await call(srv!.base, 'GET', `/api/v1/customers/scenarios?customerId=${C.c2}`, viewer);
    assert.equal(sc.status, 200);
    assert.deepEqual(sc.data.data, []);
    const ws = await call(srv!.base, 'GET', `/api/v1/projects/${P.p2}/workspace`, viewer);
    assert.equal(ws.status, 404);
  });

  test('another tenant\'s story cannot be read or changed', async () => {
    const created = await call(srv!.base, 'POST', `/api/v1/projects/${P.p3}/stories`, admin, {
      title: 'Tenant 3 only story',
      description: 'Created by admin in customer 3',
      type: 'task',
      priority: 'low',
      storyPoints: 1,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const storyId = created.data.data.id;
    const list = await call(srv!.base, 'GET', '/api/v1/stories', consultant);
    assert.ok(!(list.data.data as any[]).some((s) => s.id === storyId), 'consultant sees customer 3 story');
    const patch = await call(srv!.base, 'PATCH', `/api/v1/stories/${storyId}`, consultant, { status: 'done' });
    assert.equal(patch.status, 404);
    const check = await call(srv!.base, 'GET', '/api/v1/stories', admin);
    assert.notEqual((check.data.data as any[]).find((s) => s.id === storyId).status, 'done');
  });

  test('ServiceNow write switch: admin-only, stored in PostgreSQL, enforced, survives in the table', async () => {
    const get = await call(srv!.base, 'GET', '/api/v1/admin/servicenow-write-settings', viewer);
    assert.equal(get.status, 200);
    assert.equal(get.data.settings.writesEnabled, true);
    assert.equal((await call(srv!.base, 'PUT', '/api/v1/admin/servicenow-write-settings', consultant, { writesEnabled: false })).status, 403);
    const off = await call(srv!.base, 'PUT', '/api/v1/admin/servicenow-write-settings', admin, { writesEnabled: false });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    const adminDb = new pg.Client({ connectionString: db.adminUrl });
    await adminDb.connect();
    try {
      const row = await adminDb.query("SELECT doc FROM servicenow_write_settings WHERE id = 'default'");
      assert.equal(row.rows[0]?.doc?.writesEnabled, false, 'setting not written to PostgreSQL');
      const audit = await adminDb.query("SELECT count(*)::int AS n FROM audit_logs WHERE doc->>'action' = 'SERVICENOW_WRITE_SETTINGS_UPDATED'");
      assert.equal(audit.rows[0].n, 1);
    } finally {
      await adminDb.end();
    }
    const blocked = await call(srv!.base, 'POST', '/api/v1/pdi/provision-execute', admin, {});
    assert.equal(blocked.status, 423);
    const on = await call(srv!.base, 'PUT', '/api/v1/admin/servicenow-write-settings', admin, { writesEnabled: true });
    assert.equal(on.data.settings.writesEnabled, true);
    assert.notEqual((await call(srv!.base, 'POST', '/api/v1/pdi/provision-execute', admin, {})).status, 423);
  });

  test('records survive a restart (the redeploy reset is gone)', async () => {
    const code = `CUST-PERSIST-${Date.now().toString(36).toUpperCase()}`;
    const created = await call(srv!.base, 'POST', '/api/v1/customers', admin, {
      code,
      name: 'Persistence Check Ltd',
      industry: 'Testing',
      region: 'EMEA',
      tier: 'Enterprise',
    });
    assert.ok(created.status === 200 || created.status === 201, JSON.stringify(created.data));
    await stop(srv);
    srv = await boot(serverDbEnv(db));
    admin = await login(srv.base, 'admin@ci-compass.local');
    const list = await call(srv.base, 'GET', '/api/v1/customers', admin);
    assert.ok((list.data.data as any[]).some((c) => c.code === code), 'customer lost after restart');
    assert.doesNotMatch(srv.log(), /seeded the fictional demo records/, 'restart re-seeded the database');
  });
});

// ------------------------------------------------------------------ start-up guards
function startAndCapture(env: Record<string, string>): { status: number | null; out: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csdm-start-'));
  const r = spawnSync(process.execPath, [SERVER], {
    cwd: dir,
    env: { PATH: process.env.PATH || '', HOME: dir, NODE_ENV: 'production', PORT: '0', DOTENV_CONFIG_PATH: '/dev/null', ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

test('production without a database refuses to start (no silent JSON file that resets on deploy)', () => {
  const r = startAndCapture({});
  assert.notEqual(r.status, 0);
  assert.match(r.out, /No database configured/);
});

describe('start-up schema check', { skip }, () => {
  let db: TestDatabase;
  before(async () => {
    db = await createTestDatabase();
  });
  after(async () => {
    await db?.drop();
  });
  test('with migrations off, an unmigrated database stops the server', () => {
    const r = startAndCapture({ DATABASE_URL: db.appUrl, DB_MIGRATE_ON_START: 'false' });
    assert.notEqual(r.status, 0);
    assert.match(r.out, /Run the migrations|permission denied|does not exist/);
  });
});

// ------------------------------------------------------------------ portability
describe('migration readiness: schema, rollback, export/import, readiness check', { skip }, () => {
  let db: TestDatabase;
  const tool = (name: string, args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, [path.join(ROOT, 'dist', `${name}.cjs`), ...args], {
      cwd: ROOT,
      env: { PATH: process.env.PATH || '', DOTENV_CONFIG_PATH: '/dev/null', ...env },
      encoding: 'utf8',
    });

  before(async () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'db-migrate.cjs')), 'run `npm run build` first');
    db = await createTestDatabase();
  });
  after(async () => {
    await db?.drop();
  });

  test('migrations go up, all the way down and up again, in a custom PG_SCHEMA', async () => {
    const env = { DB_MIGRATION_URL: db.adminUrl, PG_SCHEMA: 'env_a' };
    assert.equal(tool('db-migrate', [], env).status, 0);
    const refused = tool('db-migrate', ['--down'], env);
    assert.notEqual(refused.status, 0, 'rollback without --yes must refuse');
    const down = tool('db-migrate', ['--down', '0', '--yes'], env);
    assert.equal(down.status, 0, down.stderr);
    assert.match(down.stdout, new RegExp(`Reverted: ${[...MIGRATIONS].reverse().join(', ')}`));
    const up = tool('db-migrate', [], env);
    assert.equal(up.status, 0, up.stderr);
    const admin = new pg.Client({ connectionString: db.adminUrl });
    await admin.connect();
    try {
      const t = await admin.query(
        `SELECT schemaname, count(*)::int AS n FROM pg_tables WHERE schemaname IN ('env_a','public') GROUP BY 1`,
      );
      assert.deepEqual(t.rows, [{ schemaname: 'env_a', n: 40 }], 'tables must all be in env_a, none in public');
    } finally {
      await admin.end();
    }
  });

  test('export from one schema and import into another gives identical records', async () => {
    // Fill env_a with the demo records, export, import into env_b, export again, compare.
    process.env.PG_SCHEMA = 'env_a';
    try {
      const pool = createPool(db.adminUrl, { appRole: null });
      const c = await pool.connect();
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE ci_compass_owner');
      await PgStore.insertAll(c, buildMultiTenantTestState(), { upsert: false });
      await c.query('COMMIT');
      c.release();
      await pool.end();
    } finally {
      delete process.env.PG_SCHEMA;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csdm-export-'));
    const a = path.join(dir, 'a.json');
    const b = path.join(dir, 'b.json');
    const ex = tool('db-export-json', [a], { DB_MIGRATION_URL: db.adminUrl, PG_SCHEMA: 'env_a' });
    assert.equal(ex.status, 0, ex.stderr);
    assert.equal(fs.statSync(a).mode & 0o077, 0, 'export file must not be readable by others');
    assert.equal(tool('db-migrate', [], { DB_MIGRATION_URL: db.adminUrl, PG_SCHEMA: 'env_b' }).status, 0);
    const im = tool('db-import-json', [a], { DB_MIGRATION_URL: db.adminUrl, PG_SCHEMA: 'env_b' });
    assert.equal(im.status, 0, im.stderr + im.stdout);
    assert.equal(tool('db-export-json', [b], { DB_MIGRATION_URL: db.adminUrl, PG_SCHEMA: 'env_b' }).status, 0);
    const ja = JSON.parse(fs.readFileSync(a, 'utf8'));
    const jb = JSON.parse(fs.readFileSync(b, 'utf8'));
    for (const key of Object.keys(ja)) {
      if (Array.isArray(ja[key])) assert.deepEqual(jb[key], ja[key], `${key} differs after export/import`);
    }
    assert.ok(ja.customers.length === 5 && ja.users.length >= 4);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the app runs in a custom schema and the readiness check passes there', async () => {
    const env = { ...serverDbEnv(db), PG_SCHEMA: 'env_b', DB_MIGRATE_ON_START: 'false' };
    const srv = await boot(env);
    try {
      const token = await login(srv.base, 'admin@ci-compass.local');
      const r = await call(srv.base, 'GET', '/api/v1/customers', token);
      assert.equal(r.data.data.length, 5);
    } finally {
      await stop(srv);
    }
    const ready = tool('readiness', [], {
      DATABASE_URL: db.appUrl,
      PG_SCHEMA: 'env_b',
      NODE_ENV: 'production',
      SESSION_SECRET: 'x'.repeat(40),
      DB_MIGRATE_ON_START: 'false',
    });
    assert.equal(ready.status, 0, ready.stdout + ready.stderr);
    assert.match(ready.stdout, /row-level security\s+on for all 28/);
    assert.match(ready.stdout, /fail-closed check\s+no customer rows/);
    const notReady = tool('readiness', [], { DATABASE_URL: db.appUrl, PG_SCHEMA: 'env_b', NODE_ENV: 'production' });
    assert.equal(notReady.status, 1, 'missing SESSION_SECRET must fail readiness in production');
  });
});
