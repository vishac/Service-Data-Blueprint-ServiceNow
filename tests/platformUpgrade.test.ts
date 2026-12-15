import './helpers/isolatedDataDir.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { assessInstanceBrazilCapabilities, detectBrazilReleaseProfile } from '../src/services/brazilCapabilities.ts';
import { analyzeCsdm4To5Migration } from '../src/services/csdmMigrationAnalyzer.ts';
import { computeUnifiedKpiDashboard, filterDashboardByRole } from '../src/services/kpiCatalog.ts';
import {
  isValidServiceNowInstanceUrl,
  isoWeekStartUtc,
  persistUnifiedScanAndKpiSnapshots,
  pseudonymizeId,
  queryKpiTrends,
  sealInstanceCredentials,
  unsealInstanceCredentials,
} from '../src/server/multiInstance.ts';
import { createWorkflowFromGap } from '../src/server/workflowEngine.ts';
import { recordHumanDebateDecision, runMultiAgentDebate } from '../src/server/multiAgentDebate.ts';
import { enterpriseDb } from '../src/server/database.ts';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../src/types/csdm.ts';

const samplePdiBrazil: PdiConfig = {
  instanceUrl: 'https://acme-prod.service-now.com',
  username: 'svc_ci_compass',
  apiToken: '',
  mode: 'live_pdi',
  authMethod: 'oauth',
  connected: true,
  syncMode: 'replace',
  version: 'Brazil Patch 1',
  ingestedTables: [
    { name: 'cmdb_ci', label: 'CIs', status: 'synced', recordCount: 120, reachability: 'reachable_populated' },
    { name: 'cmdb_ci_appl_ai_application', label: 'AI Apps', status: 'synced', recordCount: 3, reachability: 'reachable_populated' },
    { name: 'life_cycle_stage', label: 'LC Stage', status: 'synced', recordCount: 8, reachability: 'reachable_populated' },
    { name: 'reconcile_duplicate_task', label: 'Dedup', status: 'synced', recordCount: 2, reachability: 'reachable_populated' },
  ],
};

const sampleCis: ConfigurationItem[] = [
  {
    id: 'sn-svc-1',
    name: 'Payments Core Service',
    domain: 'sell_consume',
    category: 'business_service',
    ciClass: 'cmdb_ci_service_business',
    status: 'operational',
    tier: 1,
    environment: 'production',
    owner: 'usr:abc123',
    supportGroup: 'Payments Ops',
    costCenter: 'CC-100',
    criticality: 'mission_critical',
    discoverySource: 'ServiceNow',
    lastDiscoveredDaysAgo: 5,
    sysUpdatedOn: '2026-12-05 10:00:00',
    dataSource: 'servicenow_pdi',
    attributes: { attestedDate: '2026-11-01', attestationStatus: 'attested', vendor: 'Internal FinTech' },
    metrics: { cpuUsage: 0, memoryUsage: 0, latencyMs: 0, requestsPerSec: 0, errorRate: 0, uptimePercentage: 100 },
  },
  {
    id: 'sn-app-1',
    name: 'Payments Gateway',
    domain: 'design',
    category: 'business_application',
    ciClass: 'cmdb_ci_business_app',
    status: 'operational',
    tier: 2,
    environment: 'production',
    owner: 'usr:abc123',
    supportGroup: 'Payments Ops',
    costCenter: 'CC-100',
    criticality: 'mission_critical',
    discoverySource: 'ServiceNow',
    lastDiscoveredDaysAgo: 10,
    sysUpdatedOn: '2026-12-01 10:00:00',
    dataSource: 'servicenow_pdi',
    attributes: { vendor: 'Acme Cloud' },
    metrics: { cpuUsage: 0, memoryUsage: 0, latencyMs: 0, requestsPerSec: 0, errorRate: 0, uptimePercentage: 100 },
  },
  {
    id: 'sn-db-1',
    name: 'payments-pg-01',
    domain: 'operate',
    category: 'database',
    ciClass: 'cmdb_ci_db_postgresql_instance',
    status: 'operational',
    tier: 4,
    environment: 'production',
    owner: '',
    supportGroup: '',
    costCenter: '',
    criticality: 'unspecified',
    discoverySource: 'Manual',
    lastDiscoveredDaysAgo: 120,
    dataSource: 'servicenow_pdi',
    metrics: { cpuUsage: 0, memoryUsage: 0, latencyMs: 0, requestsPerSec: 0, errorRate: 0, uptimePercentage: 100 },
  },
];

const sampleRels: CiRelationship[] = [
  { id: 'r1', sourceId: 'sn-svc-1', targetId: 'sn-app-1', type: 'depends_on', status: 'healthy', trafficSpeed: 1, latencyMs: 0, bandwidthMbps: 0 },
  { id: 'r2', sourceId: 'sn-app-1', targetId: 'sn-db-1', type: 'depends_on', status: 'healthy', trafficSpeed: 1, latencyMs: 0, bandwidthMbps: 0 },
];

const sampleOps: PdiOperationalData = {
  incidents: [
    {
      sysId: 'i1',
      number: 'INC001',
      shortDescription: '',
      priority: '1',
      severity: '1',
      state: 'Resolved',
      cmdbCiId: 'sn-app-1',
      assignmentGroup: 'Cloud SRE',
      openedAt: '2026-12-01 10:00:00',
      isMajorIncident: true,
      ...( { resolvedAt: '2026-12-01 12:00:00', reassignmentCount: 1 } as any ),
    },
    {
      sysId: 'i2',
      number: 'INC002',
      shortDescription: '',
      priority: '2',
      severity: '2',
      state: 'Resolved',
      openedAt: '2026-12-02 10:00:00',
      isMajorIncident: true,
      ...( { resolvedAt: '2026-12-02 18:00:00', reassignmentCount: 4 } as any ),
    },
  ],
  changes: [
    { sysId: 'c1', number: 'CHG001', shortDescription: '', type: 'Normal', risk: 'High', state: 'Assess', cmdbCiId: 'sn-app-1' },
  ],
  problems: [
    { sysId: 'p1', number: 'PRB001', shortDescription: '', priority: '2', state: 'Open', cmdbCiId: 'sn-db-1', knownError: true },
  ],
  alerts: [],
  discoveryStatuses: [],
  assets: [],
  softwareInstalls: [],
  licenses: [],
  relTypes: [],
  knowledgeArticles: [],
  locations: [],
  subscribers: [],
};

test('ServiceNow Brazil detection recognizes Service Instance UI, SICT, Dynamic IRE & Otto agents', () => {
  const profile = detectBrazilReleaseProfile('Brazil Patch 1');
  assert.equal(profile.family, 'Brazil');
  assert.equal(profile.isBrazilOrLater, true);
  assert.equal(profile.serviceInstanceUiAvailable, true);
  assert.equal(profile.serviceGraphWorkspaceDeprecated, true);
  assert.equal(profile.sictAvailable, true);

  const assessment = assessInstanceBrazilCapabilities(samplePdiBrazil, sampleOps);
  assert.ok(assessment.nativeCoverageCount >= 3);

  const migration = analyzeCsdm4To5Migration({
    cis: sampleCis,
    relationships: sampleRels,
    operationalData: sampleOps,
    pdiConfig: samplePdiBrazil,
    dedupTasks: [],
    healthIssues: [],
  });
  const siDrift = migration.driftItems.find((d) => d.id === 'drift-b4-service-instance');
  assert.match(siDrift?.instanceReality || '', /Service Instance creation wizard/i);
});

test('Unified KPI Catalog computes deterministic formulas, MTTR delta, AI signals and enforces RBAC filtering', () => {
  const full = computeUnifiedKpiDashboard({
    cis: sampleCis,
    relationships: sampleRels,
    healthIssues: [],
    dedupTasks: [],
    pdiConfig: samplePdiBrazil,
    operationalData: sampleOps,
  });

  // Actual KPIs have explicit formulas and deterministic math
  const completeness = full.kpis.find((k) => k.id === 'KPI-CMDB-01')!;
  assert.equal(completeness.kind, 'actual');
  assert.equal(completeness.numerator, 2);
  assert.equal(completeness.denominator, 3);
  assert.equal(completeness.value, 66.7);
  assert.ok(completeness.formula.includes('owned_by'));

  // MTTR delta: unlinked 8h - linked 2h = 6h saved
  const mttr = full.kpis.find((k) => k.id === 'KPI-OPS-05')!;
  assert.equal(mttr.value, 6);

  // Watermelon truth gap: sn-app-1 has supportGroup 'Payments Ops' but incident went to 'Cloud SRE'
  const watermelon = full.kpis.find((k) => k.id === 'KPI-AI-01')!;
  assert.equal(watermelon.kind, 'ai_estimated');
  assert.equal(watermelon.requiresHumanReview, true);
  assert.equal(watermelon.value, 100);

  // RBAC filtering: viewer sees Strategic + Regulatory subset, never technical IRE/AI semantic internals
  const viewerView = filterDashboardByRole(full, 'viewer');
  const adminView = filterDashboardByRole(full, 'admin');
  assert.ok(viewerView.kpis.length < adminView.kpis.length);
  assert.equal(viewerView.kpis.some((k) => k.id === 'KPI-CMDB-04'), false);
  assert.equal(viewerView.kpis.some((k) => k.id === 'KPI-REG-01'), true);
});

before(async () => {
  await enterpriseDb.init();
});

after(async () => {
  await enterpriseDb.close();
});

test('Multi-instance security, GDPR pseudonymization, per-project & overall KPI trends, workflows and Big-4 debate', async () => {
  // Credential sealing & SSRF host check
  const sealed = sealInstanceCredentials({ clientId: 'cid', clientSecret: 'csec' });
  assert.ok(!sealed.includes('csec'));
  assert.deepEqual(unsealInstanceCredentials(sealed), { clientId: 'cid', clientSecret: 'csec' });
  assert.equal(isValidServiceNowInstanceUrl('https://dev12345.service-now.com').ok, true);
  assert.equal(isValidServiceNowInstanceUrl('http://169.254.169.254/latest').ok, false);

  // GDPR deterministic pseudonymization
  assert.equal(pseudonymizeId('sys_user_1', 'cust1'), pseudonymizeId('sys_user_1', 'cust1'));
  assert.notEqual(pseudonymizeId('sys_user_1', 'cust1'), 'sys_user_1');
  assert.equal(isoWeekStartUtc('2026-12-07T20:00:00Z'), '2026-12-07');

  await enterpriseDb.runInActorStorage('11111111-1111-4111-8111-111111111101', async () => {
    const state = enterpriseDb.getState();
    const customer = state.customers[0];
    const project = state.projects.find((p) => p.customerId === customer.id)!;
    const actor = state.users[0];
    const nowIso = new Date().toISOString();

    state.servicenow_instances = [
      ...(state.servicenow_instances || []).filter((i) => i.id !== 'inst-test-1'),
      {
        id: 'inst-test-1',
        customerId: customer.id,
        projectId: project.id,
        name: 'Test Acme Instance',
        instanceUrl: 'https://acme-prod.service-now.com',
        instanceHost: 'acme-prod.service-now.com',
        environmentType: 'prod',
        authMethod: 'oauth_client_credentials',
        sealedCredentials: sealInstanceCredentials({ clientId: 'cid', clientSecret: 'csec' }, customer.id),
        releaseFamily: 'Brazil',
        csdmVersion: 'csdm5',
        pollSchedule: 'manual',
        gdprPiiMinimization: true,
        status: 'connected',
        createdBy: actor.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const snap = persistUnifiedScanAndKpiSnapshots({
      customerId: customer.id,
      projectId: project.id,
      instanceId: 'inst-test-1',
      scanMode: 'cached_scan',
      cis: sampleCis,
      relationships: sampleRels,
      healthIssues: [],
      dedupTasks: [],
      pdiConfig: samplePdiBrazil,
      operationalData: sampleOps,
      actorId: actor.id,
    });

    assert.ok(snap.scanRun.evidenceDigestSha256.length === 64);
    assert.ok(snap.gapsCreated >= 1);

    // Daily, Weekly, Monthly trends query cleanly for project & overall
    const daily = queryKpiTrends({
      granularity: 'daily',
      allowedCustomerIds: new Set([customer.id]),
      projectId: project.id,
    });
    const weekly = queryKpiTrends({
      granularity: 'weekly',
      allowedCustomerIds: new Set([customer.id]),
  });
  const monthly = queryKpiTrends({
    granularity: 'monthly',
    allowedCustomerIds: new Set([customer.id]),
  });
  assert.ok(daily.length > 0 && weekly.length > 0 && monthly.length > 0);

  // Gap -> Workflow creation generates SDLC story + ActionPlan + ServiceNow ES12 script
  const gap = (enterpriseDb.getState().gap_findings || []).find((g) => g.scanRunId === snap.scanRun.id)!;
  const wf = createWorkflowFromGap({
    gap,
    projectId: project.id,
    targetSystem: 'in_app_sdlc',
    actorId: actor.id,
  });
  assert.ok(wf.workflow.servicenowScriptJs.includes('Glide'));
  assert.ok(wf.story?.id);
  assert.ok(wf.actionPlan?.id);

  // Big-4 3-round debate + EU AI Act Art. 14 human decision
  const debate = await runMultiAgentDebate({
    customerId: customer.id,
    projectId: project.id,
    topic: 'Test Brazil Debate',
    dashboard: snap.dashboard,
    actorId: actor.id,
    canUseExternalAi: false,
  });
  assert.equal(debate.rounds.length, 3);
  assert.equal(debate.rounds[0].arguments.length, 5);
  assert.ok(debate.conclusion.dissentLog.length >= 1);
  assert.equal(debate.conclusion.roadmap30_60_90.length, 3);

    const decision = recordHumanDebateDecision({
      customerId: customer.id,
      debateSessionId: debate.id,
      decision: 'approved',
      rationale: 'Approved by test architect',
      decidedBy: actor.id,
    });
    assert.equal(decision.decision, 'approved');
  });
});
