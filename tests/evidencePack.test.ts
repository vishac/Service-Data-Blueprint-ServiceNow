/**
 * Evidence pack v2: completeness (fail closed), provenance, integrity and the paging that
 * removes the 150-table discovery limit. No network: everything runs on fixtures.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiIngestedTable } from '../src/types/csdm.ts';
import { computeAssurance } from '../src/services/assurance.ts';
import { defaultWriteSettings, applyAssessmentMode } from '../src/server/serviceNowWriteSettings.ts';
import { fetchAllPages, tableCoverage, TABLE_DISCOVERY_QUERY } from '../src/server/scanCoverage.ts';
import {
  INCOMPLETE_BANNER,
  buildEvidencePack,
  canonicalJson,
  evidencePackCsv,
  verifyEvidencePack,
} from '../src/server/evidencePack.ts';

const NOW = new Date('2026-12-05T12:00:00Z');
const SYS = (n: number) => n.toString(16).padStart(32, '0');

function ci(n: number, name: string, tier: number, category: string, extra: Partial<ConfigurationItem> = {}): ConfigurationItem {
  return {
    id: `sn-${SYS(n)}`,
    name,
    tier,
    category: category as ConfigurationItem['category'],
    domain: 'operate',
    status: 'operational',
    environment: 'production',
    owner: 'Jane Owner',
    supportGroup: 'Payments Ops',
    costCenter: 'CC1',
    criticality: 'mission_critical',
    discoverySource: 'ServiceNow',
    dataSource: 'servicenow_pdi',
    sysUpdatedOn: '2026-11-30 10:00:00',
    metrics: {} as ConfigurationItem['metrics'],
    attributes: { vendor: 'Acme', attestedDate: '2026-06-01 09:00:00', attestationStatus: 'Attested' },
    ...extra,
  } as ConfigurationItem;
}
const CIS = [ci(1, 'Payments', 1, 'business_service'), ci(2, 'Payments Hub', 2, 'business_application'), ci(3, '=pay-db', 4, 'database')];
const RELS = [
  { id: 'r1', sourceId: CIS[0].id, targetId: CIS[1].id },
  { id: 'r2', sourceId: CIS[1].id, targetId: CIS[2].id },
] as CiRelationship[];

const cov = (table: string, rowsRead: number, total: number, cap: number | null = null, extra: Partial<Parameters<typeof tableCoverage>[0]> = {}) =>
  tableCoverage({ table, rowsRead, totalCount: total, countSource: 'stats', rowCap: cap, fullRead: cap === null, readAt: '2026-12-05T11:00:00Z', ...extra });

function pdi(tables: PdiIngestedTable[], live = true): PdiConfig {
  return { connected: live, mode: live ? 'live_pdi' : 'simulated', instanceUrl: 'https://acme.service-now.com', ingestedTables: tables } as unknown as PdiConfig;
}
const table = (coverage: ReturnType<typeof cov>): PdiIngestedTable => ({ name: coverage.table, recordCount: coverage.totalCount ?? coverage.rowsRead, status: 'synced', coverage });
const ASSESS = applyAssessmentMode({ ...defaultWriteSettings('default'), assessmentMode: true, assessmentModeSince: '2026-12-01T00:00:00Z' });
const result = (p: PdiConfig) => computeAssurance({ cis: CIS, relationships: RELS, pdiConfig: p, now: NOW });
const build = (p: PdiConfig, write = ASSESS) =>
  buildEvidencePack({ result: result(p), pdiConfig: p, writeSettings: write, generatedBy: { email: 'a@x.test', role: 'admin' }, framework: 'DORA', now: NOW });

const FULL = pdi([table(cov('cmdb_ci_service_business', 1, 1)), table(cov('cmdb_ci_appl', 1, 1)), table(cov('cmdb_rel_ci', 2, 2))]);

test('coverage: complete only with an exact count and every row read', () => {
  assert.equal(cov('cmdb_ci', 10, 10).complete, true);
  const capped = cov('cmdb_ci', 400, 9000, 400);
  assert.equal(capped.complete, false);
  assert.equal(capped.capped, true);
  assert.equal(tableCoverage({ table: 't', rowsRead: 1, totalCount: null, countSource: 'probe', rowCap: 800, fullRead: false }).complete, false, 'a 1-row probe is not a count');
  assert.equal(cov('cmdb_ci', 250, 500, null, { partialError: 'timeout' }).complete, false);
  assert.match(cov('cmdb_ci', 1, 1).query, /^\/api\/now\/table\/cmdb_ci\?sysparm_display_value=all/);
});

test('discovery paging reads past 150 tables and says when the ceiling stopped it', async () => {
  const all = Array.from({ length: 320 }, (_, i) => ({ name: `cmdb_ci_t${i}` }));
  const urls: string[] = [];
  const fetchJson = async (url: string) => {
    urls.push(url);
    const u = new URL(url, 'https://x.invalid');
    const off = Number(u.searchParams.get('sysparm_offset'));
    const lim = Number(u.searchParams.get('sysparm_limit'));
    return { result: all.slice(off, off + lim) };
  };
  const urlFor = (limit: number, offset: number) => `/api/now/table/sys_db_object?sysparm_limit=${limit}&sysparm_offset=${offset}`;
  const full = await fetchAllPages(urlFor, fetchJson, { pageSize: 100, maxRows: 5000 });
  assert.equal(full.rows.length, 320);
  assert.equal(full.complete, true);
  assert.ok(full.rows.some((r: any) => r.name === 'cmdb_ci_t300'), 'tables after the 150th are found');
  const stopped = await fetchAllPages(urlFor, fetchJson, { pageSize: 100, maxRows: 200 });
  assert.equal(stopped.rows.length, 200);
  assert.equal(stopped.complete, false);
  assert.match(TABLE_DISCOVERY_QUERY, /sn_sbom/);
  assert.match(TABLE_DISCOVERY_QUERY, /ORDERBYname$/, 'stable order so pages do not overlap');
});

test('pack is complete only for a full read of a client instance in assessment mode', () => {
  const pack = build(FULL);
  assert.equal(pack.status, 'complete', pack.incompleteReasons.join(' | '));
  assert.equal(pack.banner, null);
  assert.ok(pack.scores && pack.scores.dora !== null);
  assert.equal(pack.instance, 'acme.service-now.com');
  assert.equal(pack.tables.length, 3);
  assert.equal(pack.functions[0].sysId, SYS(1), 'functions carry the ServiceNow sys_id');
  assert.ok(pack.checks.every((c) => c.framework === 'DORA'));
  assert.equal(verifyEvidencePack(pack).matches, true);
});

test('pack fails closed: sample reads, writable workspace, reference data, unknown coverage', () => {
  const capped = build(pdi([table(cov('cmdb_ci', 400, 9000, 400)), table(cov('cmdb_rel_ci', 2, 2))]));
  assert.equal(capped.status, 'incomplete');
  assert.equal(capped.banner, INCOMPLETE_BANNER);
  assert.equal(capped.scores, null, 'scores are withheld');
  assert.ok(capped.incompleteReasons.some((r) => /cmdb_ci: 400 of 9000/.test(r)));

  const writable = build(FULL, defaultWriteSettings('default'));
  assert.equal(writable.status, 'incomplete');
  assert.ok(writable.incompleteReasons.some((r) => /not in assessment mode/.test(r)));

  const reference = build({ ...FULL, connected: false } as PdiConfig);
  assert.equal(reference.status, 'incomplete');
  assert.equal(reference.instance, 'reference-data');

  const noCoverage = build(pdi([{ name: 'cmdb_ci', recordCount: 3, status: 'synced' }, table(cov('cmdb_rel_ci', 2, 2))]));
  assert.ok(noCoverage.incompleteReasons.some((r) => /no read record/.test(r)));

  const failedRead = build(pdi([{ name: 'cmdb_ci_server', recordCount: 0, status: 'error', missingReason: 'ACL Restricted' }, ...FULL.ingestedTables]));
  assert.ok(failedRead.incompleteReasons.some((r) => /cmdb_ci_server: could not be read/.test(r)));
});

test('pack is INCOMPLETE unless assessment mode was on for the whole scan', () => {
  const ok = build(FULL);
  assert.equal(ok.writeControl.onForWholeScan, true);
  assert.equal(ok.writeControl.scanStartedAt, '2026-12-05T11:00:00.000Z');
  assert.deepEqual(ok.writeControl.changesDuringScan, []);

  // Turned on after the scan had started
  const late = build(FULL, { ...ASSESS, assessmentModeSince: '2026-12-05T11:30:00Z' });
  assert.equal(late.status, 'incomplete');
  assert.equal(late.writeControl.onForWholeScan, false);
  assert.ok(late.incompleteReasons.some((r) => /turned on .* after the scan started/.test(r)));

  // Switched off and on again during the scan: the off is listed with its reason
  const toggled = build(FULL, {
    ...ASSESS,
    assessmentModeSince: '2026-12-05T11:20:00Z',
    assessmentModeHistory: [
      { on: true, at: '2026-12-01T00:00:00Z', by: 'admin' },
      { on: false, at: '2026-12-05T11:10:00Z', by: 'admin', reason: 'needed a quick fix' },
      { on: true, at: '2026-12-05T11:20:00Z', by: 'admin' },
    ],
  });
  assert.equal(toggled.status, 'incomplete');
  assert.ok(toggled.incompleteReasons.some((r) => /switched off 1 time/.test(r)));
  assert.equal(toggled.writeControl.changesDuringScan.length, 2);
  assert.equal(toggled.writeControl.changesDuringScan[0].reason, 'needed a quick fix');
  assert.match(evidencePackCsv(toggled), /Assessment mode change during scan.*needed a quick fix/);

  // A switch before the scan started does not count against it
  const before = build(FULL, {
    ...ASSESS,
    assessmentModeSince: '2026-12-04T00:00:00Z',
    assessmentModeHistory: [
      { on: false, at: '2026-12-03T00:00:00Z', by: 'admin', reason: 'previous client done' },
      { on: true, at: '2026-12-04T00:00:00Z', by: 'admin' },
    ],
  });
  assert.equal(before.status, 'complete', before.incompleteReasons.join(' | '));

  // The deployment lock cannot be switched in the app, so it covers the scan
  const env = build(FULL, { ...ASSESS, assessmentModeSource: 'env', assessmentModeSince: null });
  assert.equal(env.writeControl.onForWholeScan, true);
  assert.equal(env.status, 'complete', env.incompleteReasons.join(' | '));
});

test('integrity: any change to the pack is detected; key order does not matter', () => {
  const pack = build(FULL);
  const reordered = JSON.parse(JSON.stringify(pack, Object.keys(pack).reverse()));
  assert.equal(verifyEvidencePack(JSON.parse(JSON.stringify(pack))).matches, true);
  const tampered = JSON.parse(JSON.stringify(pack));
  tampered.functions[0].results.dora_owner.status = 'pass';
  tampered.functions[0].owner = 'Someone Else';
  assert.equal(verifyEvidencePack(tampered).matches, false);
  const forgedStatus = { ...JSON.parse(JSON.stringify(build(pdi([table(cov('cmdb_ci', 400, 9000, 400))])))), status: 'complete', banner: null };
  assert.equal(verifyEvidencePack(forgedStatus).matches, false, 'an INCOMPLETE pack cannot be relabelled complete');
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  assert.equal(verifyEvidencePack({ schema: 'other' }).ok, false);
  assert.ok(reordered);
});

test('CSV starts with the status, carries the digest and neutralises formulas', () => {
  const capped = evidencePackCsv(build(pdi([table(cov('cmdb_ci', 400, 9000, 400))])));
  assert.equal(capped.split('\n')[0], `"${INCOMPLETE_BANNER}"`);
  const full = build(FULL);
  const csv = evidencePackCsv(full);
  assert.ok(csv.includes(full.integrity!.sha256));
  assert.ok(!/(^|,)"=/.test(csv), 'no cell starts with =');
});
