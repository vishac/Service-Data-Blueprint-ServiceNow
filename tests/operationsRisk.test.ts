import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  clusterProblemIncidents,
  computeCsdmOutcomeIndex,
  computeOperationsBlastRadius,
  evaluateServiceNowChangeRisk,
  summarizeOperationalQueues,
} from '../src/services/operationsRisk.ts';
import { registerAiOperationsRoutes } from '../src/server/aiOperationsRoutes.ts';
import { legacyRouteRequirement } from '../src/server/legacyRouteGuard.ts';
import type {
  CiRelationship,
  ConfigurationItem,
  ServiceNowChange,
  ServiceNowIncident,
  ServiceNowProblem,
} from '../src/types/csdm.ts';

function makeCi(partial: Partial<ConfigurationItem> & { id: string; name: string }): ConfigurationItem {
  return {
    domain: 'operate',
    category: 'virtual_machine',
    status: 'operational',
    tier: 4,
    environment: 'production',
    owner: 'Platform Owner',
    supportGroup: 'Cloud Ops',
    costCenter: 'CC-100',
    criticality: 'operational',
    hasLiveTelemetry: true,
    dataSource: 'servicenow_pdi',
    metrics: {
      cpuUsage: 20,
      memoryUsage: 30,
      latencyMs: 5,
      requestsPerSec: 100,
      errorRate: 0,
      uptimePercentage: 99.9,
    },
    ...partial,
  };
}

test('computeOperationsBlastRadius traverses upstream services and flags critical DORA/NIS2 scope', () => {
  const cis: ConfigurationItem[] = [
    makeCi({
      id: 'sn-biz-1',
      name: 'Core Payments',
      domain: 'sell_consume',
      category: 'business_service',
      tier: 1,
      criticality: 'mission_critical',
    }),
    makeCi({
      id: 'sn-app-1',
      name: 'Settlement API',
      domain: 'manage_technical_services',
      category: 'application_service',
      tier: 3,
      criticality: 'business_critical',
    }),
    makeCi({
      id: 'sn-db-1',
      name: 'Ledger DB01',
      owner: '',
      supportGroup: '',
    }),
  ];
  const relationships: CiRelationship[] = [
    {
      id: 'r1',
      sourceId: 'sn-biz-1',
      targetId: 'sn-app-1',
      type: 'depends_on',
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 2,
      bandwidthMbps: 1000,
    },
    {
      id: 'r2',
      sourceId: 'sn-app-1',
      targetId: 'sn-db-1',
      type: 'runs_on',
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 2,
      bandwidthMbps: 1000,
    },
  ];

  const blast = computeOperationsBlastRadius(cis, relationships, { ciId: 'sn-db-1' });
  assert.equal(blast.mapped, true);
  assert.equal(blast.impactedCis.length, 3);
  assert.equal(blast.impactedServices.length, 2);
  assert.equal(blast.criticalCisCount, 2);
  assert.equal(blast.unownedCisCount, 1);
  assert.ok(blast.regulatoryFlags.includes('DORA ICT Critical Function Scope'));
  assert.ok(blast.regulatoryFlags.includes('NIS2 Essential Service Dependency'));
});

test('evaluateServiceNowChangeRisk detects critical blast, overlaps and active incident collisions', () => {
  const cis: ConfigurationItem[] = [
    makeCi({
      id: 'sn-biz-1',
      name: 'Treasury Settlement',
      domain: 'sell_consume',
      category: 'business_service',
      criticality: 'mission_critical',
    }),
    makeCi({
      id: 'sn-app-1',
      name: 'Payment Gateway',
      domain: 'manage_technical_services',
      category: 'application_service',
      criticality: 'business_critical',
    }),
  ];
  const relationships: CiRelationship[] = [
    {
      id: 'r1',
      sourceId: 'sn-biz-1',
      targetId: 'sn-app-1',
      type: 'depends_on',
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 2,
      bandwidthMbps: 1000,
    },
  ];

  const chgHigh: ServiceNowChange = {
    sysId: 'chg-1',
    number: 'CHG001001',
    shortDescription: 'Emergency kernel patch on Payment Gateway',
    type: 'Emergency',
    risk: 'High',
    state: 'Assess',
    cmdbCiId: 'sn-app-1',
    cmdbCiName: 'Payment Gateway',
    assignmentGroup: 'Payments SRE',
  };
  const chgOverlap: ServiceNowChange = {
    sysId: 'chg-2',
    number: 'CHG001002',
    shortDescription: 'TLS rotation on Treasury Settlement',
    type: 'Normal',
    risk: 'Moderate',
    state: 'Scheduled',
    cmdbCiId: 'sn-biz-1',
  };
  const chgLow: ServiceNowChange = {
    sysId: 'chg-3',
    number: 'CHG001003',
    shortDescription: 'Standard config refresh',
    type: 'Standard',
    risk: 'Low',
    state: 'New',
    cmdbCiId: 'sn-app-1',
    assignmentGroup: 'Payments SRE',
  };
  const incidents: ServiceNowIncident[] = [
    {
      sysId: 'inc-1',
      number: 'INC009901',
      shortDescription: 'Gateway timeout spike',
      priority: '1 - Critical',
      severity: '1',
      state: 'In Progress',
      cmdbCiId: 'sn-app-1',
      openedAt: '2026-12-10T10:00:00Z',
      isMajorIncident: true,
    },
  ];

  const highAssess = evaluateServiceNowChangeRisk(
    chgHigh,
    cis,
    relationships,
    [chgHigh, chgOverlap],
    incidents,
  );
  assert.equal(highAssess.riskTier, 'Critical');
  assert.ok(highAssess.riskScore >= 70);
  assert.equal(highAssess.overlappingChangesCount, 1);
  assert.equal(highAssess.activeIncidentsOnChainCount, 1);
  assert.ok(highAssess.regulatoryFlags.includes('eCAB Evidence Sign-Off Required'));

  const lowAssess = evaluateServiceNowChangeRisk(chgLow, cis, relationships, [chgLow], []);
  assert.ok(lowAssess.riskScore < highAssess.riskScore);
});

test('clusterProblemIncidents correlates linked incidents and computeCsdmOutcomeIndex handles zero CIs', () => {
  assert.equal(computeCsdmOutcomeIndex([], []), null);

  const cis: ConfigurationItem[] = [
    makeCi({ id: 'sn-1', name: 'Auth Proxy', owner: 'IAM Team' }),
    makeCi({ id: 'sn-2', name: 'Session Store', owner: '', supportGroup: '', hasLiveTelemetry: false, dataSource: undefined }),
  ];
  const relationships: CiRelationship[] = [
    {
      id: 'rel-1',
      sourceId: 'sn-1',
      targetId: 'sn-2',
      type: 'depends_on',
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 1,
      bandwidthMbps: 1000,
    },
  ];
  const idx = computeCsdmOutcomeIndex(cis, relationships);
  assert.equal(idx, 63);

  const problems: ServiceNowProblem[] = [
    {
      sysId: 'prb-1',
      number: 'PRB000101',
      shortDescription: 'Recurring token validation stalls',
      priority: '2 - High',
      state: 'Root Cause Analysis',
      cmdbCiId: 'sn-1',
      cmdbCiName: 'Auth Proxy',
      knownError: true,
    },
  ];
  const incidents: ServiceNowIncident[] = [
    {
      sysId: 'inc-a',
      number: 'INC0001',
      shortDescription: 'Login failure',
      priority: '2 - High',
      severity: '2',
      state: 'Resolved',
      cmdbCiId: 'sn-1',
      openedAt: '2026-12-01T09:00:00Z',
      isMajorIncident: false,
    },
    {
      sysId: 'inc-b',
      number: 'INC0002',
      shortDescription: 'Token latency on Session Store',
      priority: '1 - Critical',
      severity: '1',
      state: 'Open',
      cmdbCiId: 'sn-2',
      openedAt: '2026-12-11T09:00:00Z',
      isMajorIncident: true,
    },
  ];

  const clusters = clusterProblemIncidents(problems, incidents, cis, relationships);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].linkedIncidents.length, 2);
  assert.equal(clusters[0].openIncidentsCount, 1);
  assert.equal(clusters[0].p1p2Count, 2);

  const summary = summarizeOperationalQueues({
    incidents,
    changes: [],
    problems,
    alerts: [],
    discoveryStatuses: [],
    assets: [],
    softwareInstalls: [],
    licenses: [],
    relTypes: [],
    knowledgeArticles: [],
    locations: [],
    subscribers: [],
  });
  assert.equal(summary.incidentsTotal, 2);
  assert.equal(summary.openIncidents, 1);
  assert.equal(summary.majorIncidents, 1);
});

test('AI operations routes enforce RBAC guard and validate empty payloads safely', async () => {
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/operations/triage'), 'canRunAiAdvisor');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/operations/change-risk'), 'canRunAiAdvisor');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/operations/rca'), 'canRunAiAdvisor');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/executive-brief'), 'canRunAiAdvisor');

  const app = express();
  app.use(express.json());
  registerAiOperationsRoutes(app);

  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;
  try {
    const triageBad = await fetch(`${base}/api/v1/ai/operations/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(triageBad.status, 400);

    const briefZeroCis = await fetch(`${base}/api/v1/ai/executive-brief`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: { trust: { totalCis: 0 } }, assurance: {} }),
    });
    assert.equal(briefZeroCis.status, 400);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
