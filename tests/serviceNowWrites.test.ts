/**
 * ServiceNow write control: IRE write path, admin switch, dry run and a source scan that fails if a
 * create/update/delete request to ServiceNow is added outside src/server/serviceNowWriter.ts.
 * Everything runs against a mock transport; no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createServiceNowWriter,
  ServiceNowAssessmentModeError,
  ServiceNowWritesDisabledError,
  type SnHttp,
} from '../src/server/serviceNowWriter.ts';
import {
  applyAssessmentMode,
  ASSESSMENT_BLOCKED_ROUTES,
  ASSESSMENT_MODE_ENV,
  defaultWriteSettings,
  InMemoryWriteSettingsStore,
  isAssessmentBlockedRoute,
  isServiceNowWriteRoute,
  SERVICENOW_WRITE_ROUTES,
  validateWriteSettingsPatch,
  type ServiceNowWriteSettings,
} from '../src/server/serviceNowWriteSettings.ts';
import { executePdiProvisioning, IRE_CI_CLASSES } from '../src/server/pdiProvisioner.ts';

const BASE = 'https://pdi.example.invalid';

interface Call {
  url: string;
  method: string;
  body?: any;
}

/** Fake ServiceNow: answers reads with empty results and IRE / Table API writes with new sys_ids. */
function fakeServiceNow() {
  const calls: Call[] = [];
  let seq = 0;
  const http: SnHttp = async (url, _auth, method, body) => {
    calls.push({ url, method, body });
    const ok = (data: unknown) => ({ ok: true, status: 200, data, rawText: JSON.stringify(data) });
    if (method === 'GET') {
      if (url.includes('/api/now/table/cmdb_rel_type')) {
        return ok({ result: ['Depends on::Used by', 'Runs on::Runs', 'Contains::Contained by', 'Consumes::Consumed by'].map((n, i) => ({ sys_id: `rt${i}`, name: n })) });
      }
      return ok({ result: [] });
    }
    if (url.includes('/api/now/identifyreconcile')) {
      const isQuery = url.includes('/identifyreconcile/query');
      return ok({
        result: {
          items: ((body as any).items || []).map((it: any) => ({
            className: it.className,
            operation: 'INSERT',
            sysId: isQuery ? 'Unknown' : `ci${++seq}`,
            errors: [],
          })),
          relations: ((body as any).relations || []).map(() => ({ className: 'cmdb_rel_ci', operation: 'INSERT', sysId: `rel${++seq}`, errors: [] })),
        },
      });
    }
    if (url.includes('/api/now/table/')) return { ok: true, status: 201, data: { result: { sys_id: `rec${++seq}` } }, rawText: '' };
    return { ok: false, status: 404, data: null, rawText: '' };
  };
  return { http, calls };
}

const settingsGetter = (s: Partial<ServiceNowWriteSettings>) => async () => ({ ...defaultWriteSettings('default'), ...s });
const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET');

test('writer: writes OFF throws before any request leaves the server', async () => {
  const { http, calls } = fakeServiceNow();
  const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({ writesEnabled: false }) });
  await assert.rejects(w.identifyReconcile([{ className: 'cmdb_ci_linux_server', values: { name: 'a' } }]), ServiceNowWritesDisabledError);
  await assert.rejects(w.tableInsert('sys_user', { user_name: 'a' }), ServiceNowWritesDisabledError);
  await assert.rejects(w.tableUpdate('sys_user', 'abc', { title: 'x' }), ServiceNowWritesDisabledError);
  assert.equal(calls.length, 0);
});

test('writer: IRE call targets identifyreconcile with the admin data source', async () => {
  const { http, calls } = fakeServiceNow();
  const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({ ireDataSource: 'CI Compass' }) });
  const r = await w.identifyReconcile([{ className: 'cmdb_ci_linux_server', values: { name: 'a' } }]);
  assert.equal(r.items[0].operation, 'INSERT');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE}/api/now/identifyreconcile?sysparm_data_source=CI%20Compass`);
});

test('writer: dry run uses IRE /query and never sends a Table API write, even with writes OFF', async () => {
  const { http, calls } = fakeServiceNow();
  const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: true, http, getSettings: settingsGetter({ writesEnabled: false }) });
  await w.identifyReconcile([{ className: 'cmdb_ci_linux_server', values: { name: 'a' } }]);
  const ins = await w.tableInsert('sys_user', { user_name: 'a' });
  assert.ok(ins.ok && ins.sysId?.startsWith('dryrun:'));
  assert.deepEqual(calls.map((c) => c.url.split('?')[0]), [`${BASE}/api/now/identifyreconcile/query`]);
});

test('writer: non-CMDB switch OFF blocks Table API writes but not IRE', async () => {
  const { http, calls } = fakeServiceNow();
  const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({ nonCmdbTableWrites: false }) });
  const ins = await w.tableInsert('incident', { short_description: 'x' });
  assert.equal(ins.ok, false);
  assert.match(ins.blockedReason!, /switched off/);
  await w.identifyReconcile([{ className: 'cmdb_ci_lb', values: { name: 'lb' } }]);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/identifyreconcile'));
});

test('writer: switching writes OFF stops a run that is already going', async () => {
  const { http, calls } = fakeServiceNow();
  const store = new InMemoryWriteSettingsStore();
  const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: () => store.get('default') });
  await w.tableInsert('sys_user', { user_name: 'a' });
  await store.update('default', { writesEnabled: false }, 'admin-1');
  await assert.rejects(w.tableInsert('sys_user', { user_name: 'b' }), ServiceNowWritesDisabledError);
  assert.equal(writes(calls).length, 1);
});

test('provisioning (writes ON): every CI and relationship goes through IRE, never the Table API', async () => {
  const { http, calls } = fakeServiceNow();
  const writer = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({}) });
  const result = await executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http });

  const tableWrites = writes(calls).filter((c) => c.url.includes('/api/now/table/'));
  const tableWriteTargets = new Set(tableWrites.map((c) => c.url.split('/api/now/table/')[1].split(/[/?]/)[0]));
  for (const ci of IRE_CI_CLASSES) assert.ok(!tableWriteTargets.has(ci), `${ci} was written with the Table API`);
  assert.ok(!tableWriteTargets.has('cmdb_rel_ci'), 'cmdb_rel_ci was written with the Table API');

  const ireCalls = writes(calls).filter((c) => c.url.includes('/api/now/identifyreconcile?'));
  assert.ok(ireCalls.length > 0);
  const relCalls = ireCalls.filter((c) => Array.isArray(c.body.relations));
  assert.ok(relCalls.length >= 14, `expected >=14 IRE relationship payloads, got ${relCalls.length}`);
  for (const c of relCalls) {
    assert.equal(c.body.items.length, 2);
    assert.deepEqual(Object.keys(c.body.relations[0]).sort(), ['child', 'parent', 'type']);
    assert.match(c.body.relations[0].type, /::/);
  }
  // discovery_source comes from sysparm_data_source, not the payload
  for (const c of ireCalls) for (const it of c.body.items) assert.equal(it.values.discovery_source, undefined);

  assert.equal(result.dryRun, false);
  assert.equal(result.writeMode, 'ire');
  const rel = result.tableResults.find((t) => t.tableName === 'cmdb_rel_ci')!;
  assert.equal(rel.via, 'ire');
  assert.ok(rel.created >= 14);
  assert.equal(result.tableResults.find((t) => t.tableName === 'cmdb_ci_linux_server')!.via, 'ire');
  assert.equal(result.tableResults.find((t) => t.tableName === 'sys_user')!.via, 'table_api');
});

test('provisioning (writes OFF): aborts with zero write requests', async () => {
  const { http, calls } = fakeServiceNow();
  const writer = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({ writesEnabled: false }) });
  await assert.rejects(executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http }), ServiceNowWritesDisabledError);
  assert.equal(writes(calls).length, 0);
});

test('provisioning (dry run): only IRE /query requests are sent and results are reported', async () => {
  const { http, calls } = fakeServiceNow();
  const writer = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: true, http, getSettings: settingsGetter({ writesEnabled: false }) });
  const result = await executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http });
  for (const c of writes(calls)) assert.ok(c.url.includes('/api/now/identifyreconcile/query'), `unexpected write ${c.method} ${c.url}`);
  // No placeholder id leaks into a payload sent to ServiceNow
  for (const c of writes(calls)) assert.ok(!JSON.stringify(c.body).includes('dryrun:'));
  assert.equal(result.dryRun, true);
  assert.ok(result.createdCount > 0);
  assert.ok(result.writeLog.ireCalls > 0);
  assert.ok(result.writeLog.tableApiWrites > 0);
});

test('provisioning (IRE-only): non-CMDB records are skipped and reported', async () => {
  const { http, calls } = fakeServiceNow();
  const writer = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({ nonCmdbTableWrites: false }) });
  const result = await executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http });
  assert.equal(writes(calls).filter((c) => c.url.includes('/api/now/table/')).length, 0);
  assert.ok(result.writeLog.blockedTableApiWrites > 0);
  assert.match(result.tableResults.find((t) => t.tableName === 'sys_user')!.error || '', /switched off/);
});

test('IRE errors are reported per class, not swallowed', async () => {
  const base = fakeServiceNow();
  const http: SnHttp = async (url, auth, method, body) => {
    if (method === 'POST' && url.includes('/identifyreconcile') && body?.items?.[0]?.className === 'cmdb_ci_business_capability') {
      const data = { result: { items: [{ className: 'cmdb_ci_business_capability', operation: 'NO_CHANGE', sysId: 'Unknown', errors: [{ error: 'MISSING_MATCHING_ATTRIBUTES', message: 'no identifier rule' }] }] } };
      return { ok: true, status: 200, data, rawText: '' };
    }
    return base.http(url, auth, method, body);
  };
  const writer = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun: false, http, getSettings: settingsGetter({}) });
  const result = await executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http });
  const cap = result.tableResults.find((t) => t.tableName === 'cmdb_ci_business_capability')!;
  assert.equal(cap.skipped, 1);
  assert.match(cap.error!, /MISSING_MATCHING_ATTRIBUTES/);
});

test('settings: validation rejects unknown keys and bad values', () => {
  assert.ok(validateWriteSettingsPatch({ writesEnabled: false }).patch);
  assert.match(validateWriteSettingsPatch({ writesEnabled: 'no' }).error!, /true or false/);
  assert.match(validateWriteSettingsPatch({ writeMode: 'table' }).error!, /Unknown setting/);
  assert.match(validateWriteSettingsPatch({ ireDataSource: 'x;drop' }).error!, /ireDataSource/);
  assert.match(validateWriteSettingsPatch({}).error!, /No setting/);
  const d = defaultWriteSettings('t1');
  assert.equal(d.writesEnabled, true);
  assert.equal(d.writeMode, 'ire');
});

test('settings: write routes are recognised whatever the case', () => {
  assert.ok(isServiceNowWriteRoute('POST', '/api/v1/pdi/provision-execute'));
  assert.ok(isServiceNowWriteRoute('post', '/API/v1/PDI/Provision-Execute/'));
  assert.equal(isServiceNowWriteRoute('POST', '/api/v1/pdi/provision-preview'), null);
});

test('source scan: no create/update/delete request to ServiceNow outside serviceNowWriter.ts', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const files = ['server.ts', ...fs.readdirSync(path.join(root, 'src/server')).map((f) => `src/server/${f}`)].filter(
    (f) => f.endsWith('.ts') && !f.endsWith('serviceNowWriter.ts'),
  );
  // Allowed: OAuth token exchange with ServiceNow (authentication, changes no ServiceNow data);
  // the settings module's route list; the enterprise router (talks to its own store, not ServiceNow).
  const allowed = (file: string, context: string) =>
    context.includes('oauth_token.do') ||
    file.endsWith('serviceNowWriteSettings.ts') ||
    file.endsWith('enterpriseRoutes.ts');
  const offenders: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const re = /['"](POST|PATCH|PUT|DELETE)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const context = src.slice(Math.max(0, m.index - 400), m.index + 50);
      const isFetch = /fetch\(|snRawRequest\(|http\(/.test(context);
      if (isFetch && !allowed(f, context)) offenders.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(offenders, [], `ServiceNow write outside serviceNowWriter.ts: ${offenders.join(', ')}`);
});

// ---------------------------------------------------------------------------------------------
// Assessment mode: writes and provisioning locked off, dry runs included
// ---------------------------------------------------------------------------------------------

test('assessment mode: the writer refuses every call, dry run included and nothing leaves the server', async () => {
  for (const dryRun of [false, true]) {
    const { http, calls } = fakeServiceNow();
    // Even a stored writesEnabled: true cannot re-open writes once the mode is on.
    const getSettings = async () => applyAssessmentMode({ ...defaultWriteSettings('default'), writesEnabled: true, assessmentMode: true });
    const w = createServiceNowWriter({ baseUrl: BASE, authHeader: 'x', dryRun, http, getSettings });
    await assert.rejects(w.identifyReconcile([{ className: 'cmdb_ci_linux_server', values: { name: 'a' } }]), ServiceNowAssessmentModeError);
    await assert.rejects(w.tableInsert('sys_user', { user_name: 'a' }), ServiceNowAssessmentModeError);
    await assert.rejects(w.tableUpdate('sys_user', 'abc', { title: 'x' }), ServiceNowAssessmentModeError);
    assert.equal(calls.length, 0, `dryRun=${dryRun}: no request may be sent`);
  }
  // Subclass: existing stop-the-run checks (instanceof ServiceNowWritesDisabledError) catch it too.
  assert.ok(new ServiceNowAssessmentModeError() instanceof ServiceNowWritesDisabledError);
  assert.equal(new ServiceNowAssessmentModeError().statusCode, 423);
});

test('assessment mode: a provisioning dry run stops before any IRE or Table API call', async () => {
  const { http, calls } = fakeServiceNow();
  const writer = createServiceNowWriter({
    baseUrl: BASE,
    authHeader: 'x',
    dryRun: true,
    http,
    getSettings: async () => applyAssessmentMode({ ...defaultWriteSettings('default'), assessmentMode: true }),
  });
  await assert.rejects(executePdiProvisioning(BASE, 'x', ['enterprise_retail'], 'all', { writer, http }), ServiceNowAssessmentModeError);
  assert.equal(writes(calls).length, 0);
});

test('assessment mode: effective settings force writes off; the env lock wins and is never stored', async () => {
  const prev = process.env[ASSESSMENT_MODE_ENV];
  try {
    delete process.env[ASSESSMENT_MODE_ENV];
    const plain = applyAssessmentMode(defaultWriteSettings('default'));
    assert.equal(plain.assessmentMode, false);
    assert.equal(plain.writesEnabled, true, 'outside assessment mode the owner default (writes on) is kept');

    const locked = applyAssessmentMode({ ...defaultWriteSettings('default'), assessmentMode: true, writesEnabled: true, nonCmdbTableWrites: true });
    assert.deepEqual([locked.writesEnabled, locked.nonCmdbTableWrites, locked.assessmentModeSource], [false, false, 'setting']);

    process.env[ASSESSMENT_MODE_ENV] = 'true';
    const env = applyAssessmentMode(defaultWriteSettings('default'));
    assert.deepEqual([env.assessmentMode, env.writesEnabled, env.assessmentModeSource], [true, false, 'env']);

    const store = new InMemoryWriteSettingsStore();
    await store.update('default', { ireDataSource: 'X' }, 'admin');
    delete process.env[ASSESSMENT_MODE_ENV];
    const after = await store.get('default');
    assert.equal(after.assessmentMode, false, 'an env lock is not persisted as a workspace setting');
    assert.equal(after.writesEnabled, false, 'but writes stay off until an admin turns them on');
  } finally {
    if (prev === undefined) delete process.env[ASSESSMENT_MODE_ENV];
    else process.env[ASSESSMENT_MODE_ENV] = prev;
  }
});

test('assessment mode: turning it on stores writes off and a start time; clearing it leaves writes off', async () => {
  const store = new InMemoryWriteSettingsStore();
  const on = await store.update('default', { assessmentMode: true }, 'admin');
  assert.equal(on.assessmentMode, true);
  assert.equal(on.writesEnabled, false);
  assert.ok(on.assessmentModeSince);
  const cleared = await store.update('default', { assessmentMode: false }, 'operator:x');
  assert.equal(cleared.assessmentMode, false);
  assert.equal(cleared.assessmentModeSince, null);
  assert.equal(cleared.writesEnabled, false, 'clearing the mode does not silently re-open writes');
});

test('assessment mode: every switch is kept in the history with who and why; no-op patches add nothing', async () => {
  const store = new InMemoryWriteSettingsStore();
  await store.update('default', { assessmentMode: true }, 'admin-1');
  await store.update('default', { assessmentMode: true }, 'admin-1');
  await store.update('default', { ireDataSource: 'X' }, 'admin-1');
  const off = await store.update('default', { assessmentMode: false }, 'admin-2', 'assessment finished');
  assert.deepEqual(
    off.assessmentModeHistory!.map((e) => [e.on, e.by, e.reason ?? null]),
    [
      [true, 'admin-1', null],
      [false, 'admin-2', 'assessment finished'],
    ],
  );
});

test('assessment mode: every ServiceNow write route is also refused outright in assessment mode', () => {
  for (const r of SERVICENOW_WRITE_ROUTES) {
    assert.ok(isAssessmentBlockedRoute(r.method, r.path), `${r.method} ${r.path} must be in ASSESSMENT_BLOCKED_ROUTES`);
  }
  assert.ok(isAssessmentBlockedRoute('post', '/API/v1/pdi/Provision-Preview/'), 'case and trailing slash do not bypass it');
  assert.ok(ASSESSMENT_BLOCKED_ROUTES.some((r) => r.path === '/api/v1/pdi/ire-evaluate'));
  assert.equal(isAssessmentBlockedRoute('POST', '/api/v1/pdi/scan'), false, 'reading the CMDB is still allowed');
});

test('assessment mode: the admin patch accepts only a boolean', () => {
  assert.deepEqual(validateWriteSettingsPatch({ assessmentMode: true }).patch, { assessmentMode: true });
  assert.ok(validateWriteSettingsPatch({ assessmentMode: 'yes' }).error);
});
