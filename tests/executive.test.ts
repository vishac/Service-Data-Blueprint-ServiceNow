import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../src/types/csdm.ts';
import type { CustomerScenarioRecord, ProjectValueCaseRecord } from '../src/types/enterprise.ts';
import { inferScenarioKind, runScenario } from '../src/services/scenarioRunner.ts';
import { computeExecutiveSummary } from '../src/services/executiveInsights.ts';
import { looksLikeDemo, sampledTables } from '../src/services/insightGraph.ts';

function ci(id: string, name: string, tier: number, category: string, extra: Partial<ConfigurationItem> = {}): ConfigurationItem {
  return {
    id,
    name,
    tier,
    category: category as ConfigurationItem['category'],
    domain: tier === 1 ? 'sell_consume' : tier === 2 ? 'design' : tier === 3 ? 'manage_technical_services' : 'operate',
    status: 'operational',
    environment: 'production',
    owner: 'Jane Owner',
    supportGroup: 'Payments Ops',
    costCenter: 'CC1',
    criticality: 'mission_critical',
    discoverySource: 'ServiceNow',
    dataSource: 'servicenow_pdi',
    metrics: {} as ConfigurationItem['metrics'],
    ...extra,
  } as ConfigurationItem;
}

const rel = (s: string, t: string): CiRelationship => ({ id: `${s}>${t}`, sourceId: s, targetId: t } as CiRelationship);

// Payments service -> app -> app service -> db server. Orphan HR service with no owner.
const CIS = [
  ci('sn-bs', 'Payments', 1, 'business_service'),
  ci('sn-app', 'Payments Hub', 2, 'business_application'),
  ci('sn-as', 'Payments Hub Prod', 3, 'application_service'),
  ci('sn-db', 'pay-db-01', 4, 'database', { discoverySource: '' }),
  ci('sn-hr', 'HR Portal', 1, 'business_service', { owner: '', supportGroup: '' }),
];
const RELS = [rel('sn-bs', 'sn-app'), rel('sn-app', 'sn-as'), rel('sn-as', 'sn-db')];
const PDI = { connected: true, ingestedTables: [] } as unknown as PdiConfig;
const OPS = {
  incidents: [
    { sysId: '1', number: 'INC1', shortDescription: 'DB down', priority: '1 - Critical', severity: '1', state: 'In Progress', cmdbCiId: 'sn-db', openedAt: '2026-11-20 10:00:00', isMajorIncident: true },
  ],
  changes: [{ sysId: 'c', number: 'CHG1', shortDescription: 'Patch DB', type: 'Normal', risk: 'High', state: 'Scheduled', cmdbCiId: 'sn-db' }],
  problems: [],
  alerts: [],
  discoveryStatuses: [],
  assets: [],
  softwareInstalls: [],
  licenses: [],
  relTypes: [],
} as unknown as PdiOperationalData;

const scen = (title: string, primaryServiceName = 'Payments', linkedTables: string[] = []): CustomerScenarioRecord =>
  ({ id: title, title, description: '', primaryServiceName, linkedTables, scenarioCode: 'T-1' } as unknown as CustomerScenarioRecord);

test('scenario kind is worked out from the seeded titles', () => {
  assert.equal(inferScenarioKind(scen('Core Banking Real-Time Payments P1 Blast Radius')), 'blast_radius');
  assert.equal(inferScenarioKind(scen('DORA Regulatory ICT Third-Party & SIAM Supplier Accountability')), 'ownership_evidence');
  assert.equal(inferScenarioKind(scen('High-Risk Change Request Collision on Settlement Cluster')), 'change_collision');
  assert.equal(inferScenarioKind(scen('AI Fraud Scoring Model Governance (Anti-AI Abdication)')), 'not_runnable');
  assert.equal(inferScenarioKind(scen('OT/IT Segmentation Firewall & Load Balancer SPOF Detection')), 'spof');
  assert.equal(inferScenarioKind(scen('Multisource IRE De-Duplication Backlog Containment')), 'data_quality');
  assert.equal(inferScenarioKind(scen('SAM Software License Compliance for E-Commerce Middleware')), 'license_compliance');
  assert.equal(inferScenarioKind(scen('Knowledge Base Deflection & AIOps Incident Triage')), 'not_runnable');
  assert.equal(inferScenarioKind(scen('Global Supply Chain & Customs Freight Control Tower', 'x', ['cmdb_ci_service_business'])), 'blast_radius');
});

test('blast radius run finds the incident and change on a dependency', () => {
  const r = runScenario({ scenario: scen('Payments Blast Radius'), cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI });
  assert.equal(r.target?.id, 'sn-bs');
  assert.equal(r.verdict, 'act');
  assert.ok(r.evidence.some((e) => e.ref === 'INC1'));
  assert.ok(r.evidence.some((e) => e.ref === 'CHG1'));
  assert.equal(r.metrics.find((m) => m.label === 'Open P1/P2 incidents')?.value, '1');
});

test('a scenario whose service is not in the CMDB asks for a target instead of guessing', () => {
  const r = runScenario({ scenario: scen('Core Banking Blast Radius', 'Core Banking & Real-Time Payments'), cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI });
  assert.equal(r.verdict, 'needs_target');
  assert.equal(r.metrics.length, 0);
});

test('blast radius cannot run on the whole scope; ownership can', () => {
  const b = runScenario({ scenario: scen('X Blast Radius', 'nope'), cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, targetOverride: 'scope' });
  assert.equal(b.verdict, 'needs_target');
  const o = runScenario({ scenario: scen('DORA owner check', 'nope'), cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, targetOverride: 'scope' });
  assert.equal(o.kind, 'ownership_evidence');
  assert.equal(o.metrics.find((m) => m.label === 'No owner')?.value, '1');
});

test('not runnable scenarios say so and give no numbers', () => {
  const r = runScenario({ scenario: scen('AI Fraud Scoring Model Governance'), cis: CIS, relationships: RELS, pdiConfig: PDI });
  assert.equal(r.verdict, 'not_runnable');
  assert.equal(r.metrics.length, 0);
});

test('change collision flags a change on a CI with an open incident', () => {
  const r = runScenario({ scenario: scen('Change collision', 'Payments'), cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI });
  assert.equal(r.metrics.find((m) => m.label === 'Collisions')?.value, '1');
});

test('executive summary: no money figure without user inputs and one with them', () => {
  const none = computeExecutiveSummary({ cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, now: new Date('2026-12-05') });
  const cost = none.outcomes.find((o) => o.id === 'cost')!;
  assert.equal(cost.figure, null);
  assert.equal(cost.status, 'unknown');

  const vc = {
    id: 'v', projectId: 'p', updatedBy: 'u', updatedAt: '',
    inputs: { currency: 'EUR', blendedRate: 100, remediationHoursPerMonth: 10, remediationAutomationPct: 50, incidentsPerMonth: 0, incidentsWithCiIssuePct: 0, minutesLostPerAffectedIncident: 0, triageImprovementPct: 0, migrationMappingHours: 0, migrationAutomationPct: 0, oneTimeCost: 0, annualRunCost: 0 },
  } as ProjectValueCaseRecord;
  const withVc = computeExecutiveSummary({ cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, valueCase: vc });
  // 10 h * 12 * 100 * 50% = 6000
  assert.equal(withVc.outcomes.find((o) => o.id === 'cost')!.figure, '€6,000');
});

test('executive summary: risk, visibility, accountability and regulatory use the graph', () => {
  const s = computeExecutiveSummary({ cis: CIS, relationships: RELS, operationalData: OPS, pdiConfig: PDI, now: new Date('2026-12-05') });
  const byId = Object.fromEntries(s.outcomes.map((o) => [o.id, o]));
  assert.equal(byId.service_risk.figure, '3 of 4'); // Payments, Payments Hub and Payments Hub Prod reach the DB; HR does not
  assert.equal(byId.impact_visibility.figure, '75%'); // HR Portal is not mapped
  assert.equal(byId.accountability.figure, '75%');
  assert.equal(byId.regulatory.figure, '0 of 4'); // undiscovered DB and unmapped HR
  assert.equal(s.trend.at(-2)?.p1p2, 1); // November 2026
});

test('executive summary: regulatory readiness is unknown when no criticality is set', () => {
  const cis = CIS.map((c) => ({ ...c, criticality: 'unspecified' as const }));
  const s = computeExecutiveSummary({ cis, relationships: RELS, operationalData: OPS, pdiConfig: PDI });
  assert.equal(s.outcomes.find((o) => o.id === 'regulatory')!.status, 'unknown');
  assert.ok(s.decisions.some((d) => d.id === 'scope'));
});

test('demo-name heuristic and sampled-table warning', () => {
  assert.ok(looksLikeDemo('DEMO_Active directory service'));
  assert.ok(looksLikeDemo('ATF:TEST2'));
  assert.ok(looksLikeDemo('Demo_INC0010033'));
  assert.ok(!looksLikeDemo('Payments Hub'));
  assert.ok(!looksLikeDemo('Contested assets'));
  const pdi = { connected: true, ingestedTables: [{ name: 'incident', recordCount: 900, status: 'synced' }] } as unknown as PdiConfig;
  const s = sampledTables(pdi, OPS, RELS);
  assert.deepEqual(s.map((x) => [x.table, x.loaded, x.total]), [['incident', 1, 900]]);
});
