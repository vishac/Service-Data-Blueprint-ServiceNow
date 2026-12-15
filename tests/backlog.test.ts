import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKLOG_META_ID, backlogToCsv, checkBacklogBody, csvCell, seedBacklogOnce } from '../src/server/backlog.ts';
import { BACKLOG_SEED } from '../src/server/backlogSeed.ts';
import { BACKLOG_PRIORITIES, BACKLOG_STATUSES, BACKLOG_TYPES, ROLE_PERMISSIONS_MATRIX } from '../src/types/enterprise.ts';
import { TABLES } from '../src/server/db/tables.ts';

const ALLOWED_SOURCES = [
  'https://claude.ai/artifact/TujWX4hRdDEQUFzvFJxemC', // strategy doc
  'https://claude.ai/artifact/QGrmHBhw1y8LY8PP57ZRHu', // market gaps research
  'https://claude.ai/artifact/9Apk9ctN7o4eoGYhBdNVTe', // ServiceNow strategy research
  'https://claude.ai/artifact/XkJBzPzFRaKKAioS86zDmE', // financial case research
  'https://github.com/vishac/CSDM-CMDB-Latest-Version-Dec2026/blob/main/docs/', // repo docs
];

test('backlog: only admins hold canManageBacklog', () => {
  for (const [role, perms] of Object.entries(ROLE_PERMISSIONS_MATRIX)) {
    assert.equal(perms.canManageBacklog, role === 'admin', role);
  }
});

test('backlog: tables are global (product work, not tenant data)', () => {
  for (const name of ['admin_backlog', 'admin_backlog_meta']) {
    const def = TABLES.find((t) => t.table === name);
    assert.ok(def, `${name} is mapped`);
    assert.equal(def!.tenant.kind, 'global');
  }
});

test('backlog seed: every item is sourced, valid and unique', () => {
  const keys = new Set<string>();
  assert.ok(BACKLOG_SEED.length >= 20);
  for (const s of BACKLOG_SEED) {
    assert.ok(!keys.has(s.seedKey), `duplicate seedKey ${s.seedKey}`);
    keys.add(s.seedKey);
    assert.ok(ALLOWED_SOURCES.some((p) => s.sourceUrl.startsWith(p)), `${s.seedKey}: source ${s.sourceUrl} is not a project source`);
    assert.ok(s.sourceLabel.length > 0, `${s.seedKey}: source label`);
    assert.ok((BACKLOG_TYPES as readonly string[]).includes(s.type));
    assert.ok((BACKLOG_PRIORITIES as readonly string[]).includes(s.priority));
    assert.ok((BACKLOG_STATUSES as readonly string[]).includes(s.status));
    const { seedKey: _k, ...body } = s;
    const r = checkBacklogBody(body);
    assert.ok(r.ok, `${s.seedKey}: ${r.ok === false ? r.message : ''}`);
  }
  // The known open items the owner listed are all present.
  for (const k of [
    'rotate-pdi-credentials',
    'entra-live-test',
    'azure-app-service-postgres',
    'nordic-pilots',
    'pooling-clause',
    'norway-nis2-labels',
    'row-caps-aggregate-api',
    'cmdb-rows-in-memory',
    'writes-default-before-regulated-pilot',
    'sbom-ai-asset-checks',
    'ci-inspector-per-customer',
  ]) {
    assert.ok(keys.has(k), `missing seed item ${k}`);
  }
});

test('backlog seed runs once; deleted seed items do not come back', () => {
  const state: any = {};
  const n = seedBacklogOnce(state, 'u1', '2026-12-05T00:00:00Z');
  assert.equal(n, BACKLOG_SEED.length);
  assert.equal(state.admin_backlog_meta[0].id, BACKLOG_META_ID);
  assert.equal(state.admin_backlog_meta[0].seededCount, n);
  state.admin_backlog.splice(0, 3);
  assert.equal(seedBacklogOnce(state, 'u1'), 0);
  assert.equal(state.admin_backlog.length, BACKLOG_SEED.length - 3);
  // Ids are unique.
  assert.equal(new Set(state.admin_backlog.map((i: any) => i.id)).size, state.admin_backlog.length);
});

test('backlog validation names the bad field', () => {
  const bad = (body: unknown, field: string) => {
    const r = checkBacklogBody(body);
    assert.equal(r.ok, false);
    assert.equal((r as any).field, field);
  };
  bad({ title: '' }, 'title');
  bad({ type: 'epic' }, 'type');
  bad({ status: 'doing' }, 'status');
  bad({ priority: 'urgent' }, 'priority');
  bad({ targetQuarter: '2027-Q5' }, 'targetQuarter');
  bad({ sourceUrl: 'http://example.com' }, 'sourceUrl');
  bad({ sourceUrl: 'javascript:alert(1)' }, 'sourceUrl');
  bad({ tags: ['ok', 'not ok!'] }, 'tags');
  bad({ createdBy: 'someone' }, 'createdBy');
  bad({ seedKey: 'x' }, 'seedKey');
  const ok = checkBacklogBody({ title: ' A ', tags: ['Go Live', 'go-live'], targetQuarter: '' });
  assert.ok(ok.ok);
  assert.deepEqual((ok as any).values, { title: 'A', tags: ['go-live'], targetQuarter: '' });
});

test('backlog CSV escapes quotes and never starts a cell with a formula', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell(['a', 'b']), 'a; b');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
  const csv = backlogToCsv([{ id: '1', title: 'T, with comma', tags: ['x'] } as any]);
  const [head, row] = csv.trim().split('\r\n');
  assert.match(head, /^id,title,description,type,priority,status,owner,targetQuarter,theme,tags,sourceLabel,sourceUrl,createdAt,updatedAt$/);
  assert.match(row, /^1,"T, with comma",/);
});
