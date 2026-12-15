import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../src/types/csdm.ts';
import {
  MIN_BENCHMARK_INSTANCES,
  SCORE_VERSION,
  buildBenchmark,
  computeAssurance,
  fixIdempotencyKey,
  toScoreRecord,
  type AssuranceScoreRecord,
} from '../src/services/assurance.ts';
import { legacyRouteRequirement } from '../src/server/legacyRouteGuard.ts';
import { validateConsentPatch } from '../src/server/assuranceScores.ts';

const NOW = new Date('2026-12-05T12:00:00Z');

function ci(id: string, name: string, tier: number, category: string, extra: Partial<ConfigurationItem> = {}): ConfigurationItem {
  return {
    id,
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
    attributes: { vendor: 'Acme Software', attestedDate: '2026-06-01 09:00:00', attestationStatus: 'Attested' },
    ...extra,
  } as ConfigurationItem;
}
const rel = (s: string, t: string): CiRelationship => ({ id: `${s}>${t}`, sourceId: s, targetId: t } as CiRelationship);

// Payments: fully evidenced chain. HR: no owner, no mapping, criticality unset. Claims: stale db, unnamed vendor.
const CIS = [
  ci('sn-pay', 'Payments', 1, 'business_service'),
  ci('sn-pay-app', 'Payments Hub', 2, 'business_application'),
  ci('sn-pay-db', 'pay-db-01', 4, 'database'),
  ci('sn-hr', 'HR Portal', 1, 'business_service', { owner: '', supportGroup: '', criticality: 'unspecified' }),
  ci('sn-cl', 'Claims', 1, 'business_service'),
  ci('sn-cl-app', 'Claims Engine', 2, 'business_application', { attributes: { vendor: '', attestedDate: '2026-06-01 09:00:00' } }),
  ci('sn-cl-db', 'claims-db', 4, 'database', {
    sysUpdatedOn: '2025-01-01 00:00:00',
    discoverySource: '',
    attributes: { vendor: 'Acme Software', attestedDate: '2025-01-01 00:00:00', attestationStatus: 'Attested' },
  }),
];
const RELS = [rel('sn-pay', 'sn-pay-app'), rel('sn-pay-app', 'sn-pay-db'), rel('sn-cl', 'sn-cl-app'), rel('sn-cl-app', 'sn-cl-db')];
const PDI = { connected: true, ingestedTables: [], instanceUrl: 'https://acme.service-now.com' } as unknown as PdiConfig;
const OPS = {
  incidents: [
    { sysId: '1', number: 'INC1', state: 'New', cmdbCiId: 'sn-pay-db', openedAt: '2026-11-20 10:00:00', isMajorIncident: false },
    { sysId: '2', number: 'INC2', state: 'New', openedAt: '2026-11-21 10:00:00', isMajorIncident: false },
  ],
  changes: [],
} as unknown as PdiOperationalData;

const run = () => computeAssurance({ cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, now: NOW });

test('agent readiness: per-service checks follow the CMDB facts', () => {
  const a = run();
  const pay = a.services.find((s) => s.name === 'Payments')!;
  const hr = a.services.find((s) => s.name === 'HR Portal')!;
  const claims = a.services.find((s) => s.name === 'Claims')!;
  assert.equal(pay.agent.change_risk, 'pass');
  assert.equal(pay.agent.service_impact, 'pass');
  assert.equal(hr.agent.incident_routing, 'fail', 'no owner or support group');
  assert.equal(hr.checks.mapped_infra.status, 'fail');
  assert.equal(claims.checks.fresh_operational.status, 'fail', 'claims-db not updated since Jan 2025');
  assert.equal(claims.agent.change_risk, 'fail');
});

test('incident agents are blocked when most incidents name no CI or service', () => {
  const a = run();
  const gate = a.gates.find((g) => g.id === 'incident_routing')!;
  assert.equal(a.incidentLinkage.percent, 50);
  assert.equal(gate.status, 'blocked');
  assert.match(gate.instanceBlocker!, /50%/);
});

test('regulatory pack: only critical services are in scope; vendor and yearly review are checked', () => {
  const a = run();
  const inScope = a.services.filter((s) => s.critical).map((s) => s.name).sort();
  assert.ok(!inScope.includes('HR Portal'), 'criticality unset = not in scope');
  const claims = a.services.find((s) => s.name === 'Claims')!;
  assert.equal(claims.regulatory.dora_provider, 'fail');
  assert.equal(claims.regulatory.dora_review, 'fail');
  assert.equal(claims.regulatory.nis2_discovered, 'fail');
  const pay = a.services.find((s) => s.name === 'Payments')!;
  assert.ok(Object.values(pay.regulatory).every((v) => v === 'pass'));
  // Payments and Payments Hub pass every DORA check; Claims and Claims Engine fail some.
  assert.ok(a.scores.dora !== null && a.scores.dora < 100);
});

test('vendor check is "not checkable" on data loaded before the vendor field was read', () => {
  const old = CIS.map((c) => ({ ...c, attributes: {} }));
  const a = computeAssurance({ cis: old, relationships: RELS, pdiConfig: PDI, now: NOW });
  assert.equal(a.trust.providerFieldRead, false);
  assert.ok(a.services.every((s) => s.checks.provider_named.status === 'not_checkable'));
});

test('no criticality anywhere = regulatory scope unknown, no invented score', () => {
  const none = CIS.map((c) => ({ ...c, criticality: 'unspecified' as const }));
  const a = computeAssurance({ cis: none, relationships: RELS, pdiConfig: PDI, now: NOW });
  assert.equal(a.regulatoryScope, 'none');
  assert.equal(a.scores.dora, null);
  assert.equal(a.scores.nis2, null);
});

test('fix items carry the accountable owner from the CMDB and flag nobody accountable', () => {
  const a = run();
  const hrFix = a.fixes.find((f) => f.ciName === 'HR Portal' && f.check === 'owner')!;
  assert.equal(hrFix.accountable, '');
  const claimsFix = a.fixes.find((f) => f.ciName === 'Claims' && f.check === 'provider_named')!;
  assert.equal(claimsFix.accountable, 'Jane Owner');
  assert.ok(claimsFix.pillars.includes('regulatory'));
  assert.equal(claimsFix.severity, 'high');
});

test('the score record holds no CI names, ids or owners', () => {
  const rec = toScoreRecord(run(), { id: 'r1', source: 'scan', instance: 'acme.service-now.com' });
  const json = JSON.stringify(rec);
  for (const leak of ['Payments', 'HR Portal', 'Claims', 'sn-pay', 'Jane Owner', 'Payments Ops', 'Acme Software']) {
    assert.ok(!json.includes(leak), `score record leaks "${leak}"`);
  }
  assert.equal(rec.scoreVersion, SCORE_VERSION);
  assert.equal(rec.population.servicesAndApps, 5);
});

test('benchmark: peers anonymised, demo/reference readings excluded, no percentile below the minimum', () => {
  const base = toScoreRecord(run(), { id: 'x', source: 'scan', instance: 'you.example' });
  const mk = (instance: string, overall: number, live = true, takenAt = '2026-12-01T00:00:00Z'): AssuranceScoreRecord => ({
    ...base,
    id: `${instance}-${takenAt}`,
    instance,
    live,
    takenAt,
    scores: { ...base.scores, overall },
  });
  const records = [mk('you.example', 70), mk('you.example', 40, true, '2026-11-01T00:00:00Z'), mk('peer-a.example', 50), mk('ref', 99, false)];
  const all = new Set(['you.example', 'peer-a.example', 'ref', ...Array.from({ length: 10 }, (_, i) => `p${i}.example`)]);
  const small = buildBenchmark(records, 'you.example', all);
  assert.equal(small.instances, 2, 'latest per live instance only');
  assert.equal(small.percentile, null);
  assert.equal(small.hiddenReason, 'cohort_too_small');
  assert.deepEqual(small.peers.map((p) => p.label), ['Your instance'], 'no peer score below the minimum cohort');
  assert.ok(!JSON.stringify(small).includes('peer-a.example'));
  const many = [...records, ...Array.from({ length: MIN_BENCHMARK_INSTANCES }, (_, i) => mk(`p${i}.example`, 10 * (i + 1)))];
  const b = buildBenchmark(many, 'you.example', all);
  assert.ok(b.percentile !== null && b.percentile > 50);
  assert.ok(b.peers.every((p) => p.label === 'Your instance' || /^Peer \d+$/.test(p.label)));
  assert.ok(!JSON.stringify(b).includes('.example'), 'no instance names in a benchmark');
});

test('benchmark pools only consenting instances; no consent = no peers', () => {
  const base = toScoreRecord(run(), { id: 'x', source: 'scan', instance: 'you.example' });
  const mk = (instance: string, overall: number): AssuranceScoreRecord => ({ ...base, id: instance, instance, live: true, scores: { ...base.scores, overall } });
  const records = [mk('you.example', 70), ...Array.from({ length: 8 }, (_, i) => mk(`p${i}.example`, 10 * (i + 1)))];
  const none = buildBenchmark(records, 'you.example');
  assert.equal(none.instances, 0, 'opt-in: nobody is pooled by default');
  assert.equal(none.hiddenReason, 'no_consent');
  assert.equal(none.peers.length, 1);
  const othersOnly = new Set(Array.from({ length: 8 }, (_, i) => `p${i}.example`));
  const noGive = buildBenchmark(records, 'you.example', othersOnly);
  assert.equal(noGive.hiddenReason, 'no_consent', 'an instance that does not share sees no peers');
  assert.equal(noGive.peers.filter((p) => !p.isYou).length, 0);
  const some = new Set(['you.example', 'p0.example', 'p1.example', 'p2.example', 'p3.example']);
  const pooled = buildBenchmark(records, 'you.example', some);
  assert.equal(pooled.instances, 5);
  assert.equal(pooled.hiddenReason, null);
  assert.equal(pooled.peers.length, 5, 'non-consenting instances are left out');
});

test('consent needs a contract reference to switch pooling on', () => {
  assert.ok(validateConsentPatch({ pooling: true }).error);
  assert.ok(validateConsentPatch({ pooling: true, contractReference: 'x' }).error);
  assert.ok(validateConsentPatch({ pooling: 'yes', contractReference: 'MSA 1' }).error);
  assert.ok(validateConsentPatch({ pooling: true, contractReference: 'MSA 1', extra: 1 }).error);
  assert.deepEqual(validateConsentPatch({ pooling: true, contractReference: ' MSA 2027-014 cl. 12.3 ' }).patch, { pooling: true, contractReference: 'MSA 2027-014 cl. 12.3' });
  assert.deepEqual(validateConsentPatch({ pooling: false }).patch, { pooling: false, contractReference: '' });
});

test('assurance routes: reading needs a session, saving a reading needs CMDB rights', () => {
  assert.equal(legacyRouteRequirement('GET', '/api/v1/assurance/scores'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/assurance/scores'), 'canManageCmdbAndPdi');
  assert.equal(legacyRouteRequirement('POST', '/API/v1/Assurance/scores'), 'canManageCmdbAndPdi');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/assurance/evidence-pack/verify'), 'auth');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/assurance/evidence-pack'), 'auth');
  assert.equal(legacyRouteRequirement('GET', '/api/v1/assurance/consent'), 'auth');
  assert.equal(legacyRouteRequirement('PUT', '/api/v1/assurance/consent'), 'canManageBenchmarkConsent');
  assert.equal(legacyRouteRequirement('PUT', '/API/v1/assurance/Consent/'), 'canManageBenchmarkConsent');
});

test('fix assignment keys are stable and match the server Idempotency-Key format', () => {
  const k = fixIdempotencyKey('2c9f1a6e-0000-4000-8000-000000000001', 'sn-abc:provider_named');
  assert.match(k, /^[A-Za-z0-9_-]{8,80}$/);
  assert.equal(k, fixIdempotencyKey('2c9f1a6e-0000-4000-8000-000000000001', 'sn-abc:provider_named'));
  assert.notEqual(k, fixIdempotencyKey('2c9f1a6e-0000-4000-8000-000000000001', 'sn-abc:owner'));
});

test('yearly review needs CI attestation: an update date is not a review', () => {
  const withAttest = (overrides: Record<string, Record<string, string>>) =>
    CIS.map((c) => (overrides[c.id] ? ({ ...c, attributes: { ...c.attributes, ...overrides[c.id] } } as ConfigurationItem) : c));
  const review = (cis: ConfigurationItem[]) =>
    computeAssurance({ cis, relationships: RELS, pdiConfig: PDI, now: NOW }).services.find((s) => s.name === 'Payments')!;

  // Recently updated but never attested: fails, so sys_updated_on cannot stand in for a review.
  const never = review(withAttest({ 'sn-pay-db': { attestedDate: '' } }));
  assert.equal(never.checks.fresh_yearly.status, 'pass');
  assert.equal(never.regulatory.dora_review, 'fail');
  assert.match(never.checks.attested_yearly.detail, /never attested/);

  const rejected = review(withAttest({ 'sn-pay-db': { attestationStatus: 'Rejected' } }));
  assert.equal(rejected.regulatory.dora_review, 'fail');

  // Data loaded without the attestation fields: not checkable, never a pass.
  const noField = CIS.map((c) => {
    const { attestedDate: _d, attestationStatus: _s, ...rest } = (c.attributes || {}) as Record<string, unknown>;
    return { ...c, attributes: rest } as ConfigurationItem;
  });
  const unknown = review(noField);
  assert.equal(unknown.regulatory.dora_review, 'not_checkable');
  assert.match(unknown.checks.attested_yearly.detail, /not a review/);
});
