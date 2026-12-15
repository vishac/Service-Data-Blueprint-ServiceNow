import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRouteRequirement } from '../src/server/legacyRouteGuard.ts';
import { buildInitialSeedState, type RelationalDatabaseState, type StoredUserRecord } from '../src/server/database.ts';
import {
  buildCiIntelContextResponse,
  runCiIntelQuery,
  type CiIntelCmdbSnapshot,
} from '../src/server/ciIntelEngine.ts';
import type { ConfigurationItem, CiRelationship, PdiConfig, PdiOperationalData } from '../src/types/csdm.ts';

function makeEmptyCmdb(): CiIntelCmdbSnapshot {
  return {
    cis: [],
    relationships: [],
    healthIssues: [],
    dedupTasks: [],
    dataPolicies: [],
    operationalData: {
      incidents: [],
      changes: [],
      problems: [],
      alerts: [],
      discoveryStatuses: [],
      assets: [],
      softwareInstalls: [],
      licenses: [],
      relTypes: [],
      knowledgeArticles: [],
      locations: [],
      subscribers: [],
      duplicateAuditResults: [],
      ireIdentifiers: [],
      reconciliationRules: [],
      lifeCycleMappings: [],
    } as PdiOperationalData,
    pdiConfig: {
      connected: false,
      instanceUrl: '',
      ingestedTables: [],
    } as unknown as PdiConfig,
  };
}

function makeSampleCmdb(): CiIntelCmdbSnapshot {
  const base = makeEmptyCmdb();
  const cis: ConfigurationItem[] = [
    {
      id: 'sn-bs-retail',
      name: 'Omnichannel Checkout Service',
      tier: 1,
      category: 'business_service',
      domain: 'sell_consume',
      status: 'operational',
      environment: 'production',
      owner: 'Jane Doe',
      supportGroup: 'Retail SRE',
      costCenter: 'CC-RET-01',
      criticality: 'mission_critical',
      discoverySource: 'ServiceNow',
      dataSource: 'servicenow_pdi',
      metrics: { cpuUsage: 42, memoryUsage: 55, errorRate: 0.1, latencyMs: 35, requestsPerSec: 120, uptimePercentage: 99.98 },
    },
    {
      id: 'sn-app-pay',
      name: 'Payment Settlement Gateway',
      tier: 2,
      category: 'business_application',
      domain: 'design',
      status: 'operational',
      environment: 'production',
      owner: '',
      supportGroup: '',
      costCenter: 'CC-FIN-02',
      criticality: 'business_critical',
      discoverySource: 'ServiceNow',
      dataSource: 'servicenow_pdi',
      metrics: { cpuUsage: 31, memoryUsage: 48, errorRate: 0.2, latencyMs: 28, requestsPerSec: 90, uptimePercentage: 99.95 },
    },
    {
      id: 'sn-db-01',
      name: 'checkout-db-prod-01',
      tier: 4,
      category: 'database',
      domain: 'operate',
      status: 'operational',
      environment: 'production',
      owner: 'DB Ops',
      supportGroup: 'Core DB Team',
      costCenter: 'CC-INF-01',
      criticality: 'mission_critical',
      discoverySource: 'ServiceNow',
      dataSource: 'servicenow_pdi',
      metrics: { cpuUsage: 50, memoryUsage: 60, errorRate: 0.0, latencyMs: 12, requestsPerSec: 450, uptimePercentage: 99.99 },
    },
  ];
  const relationships: CiRelationship[] = [
    {
      id: 'rel-1',
      sourceId: 'sn-bs-retail',
      targetId: 'sn-app-pay',
      type: 'Depends on::Used by',
    } as unknown as CiRelationship,
    {
      id: 'rel-2',
      sourceId: 'sn-app-pay',
      targetId: 'sn-db-01',
      type: 'Depends on::Used by',
    } as unknown as CiRelationship,
  ];
  return {
    ...base,
    cis,
    relationships,
    pdiConfig: {
      connected: true,
      instanceUrl: 'https://dev12345.service-now.com',
      ingestedTables: [
        { name: 'cmdb_ci_service_business', status: 'synced', recordCount: 1, reachability: 'reachable', csdmVersions: ['csdm4', 'csdm5'] },
        { name: 'incident', status: 'synced', recordCount: 1, reachability: 'reachable', csdmVersions: ['csdm4', 'csdm5'] },
      ],
    } as unknown as PdiConfig,
    operationalData: {
      ...base.operationalData,
      incidents: [
        {
          sysId: 'inc-1',
          number: 'INC0010001',
          shortDescription: 'Checkout latency spike',
          priority: '1 - Critical',
          severity: '1 - High',
          state: 'In Progress',
          isMajorIncident: true,
          cmdbCiId: 'sn-db-01',
          businessServiceId: 'sn-bs-retail',
          openedAt: new Date().toISOString(),
        },
      ],
    },
  };
}

function accessFn(user: StoredUserRecord, state: RelationalDatabaseState) {
  return (projectId: string): boolean => {
    if (user.role === 'admin') return true;
    const p = state.projects.find((x) => x.id === projectId);
    if (!p) return false;
    return (
      p.managerId === user.id ||
      p.createdBy === user.id ||
      state.project_members.some((m) => m.projectId === projectId && m.userId === user.id)
    );
  };
}

test('CI Intel routes allow authenticated sessions while preserving Decision Intelligence gate', () => {
  assert.equal(legacyRouteRequirement('GET', '/api/v1/ai/ci-intel/context'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/ci-intel/chat'), 'auth');
  assert.equal(legacyRouteRequirement('POST', '/api/v1/ai/decision-intelligence'), 'canRunAiAdvisor');
});

test('CI Intel strictly enforces RBAC project and admin boundaries across roles', async () => {
  const state = buildInitialSeedState();
  const cmdb = makeSampleCmdb();
  const admin = state.users.find((u) => u.role === 'admin')!;
  const viewer = state.users.find((u) => u.role === 'viewer')!;
  const consultant = state.users.find((u) => u.role === 'cmdb_consultant')!;

  // Ensure a restricted second project exists to test role boundaries
  const allowedProject = state.projects[0];
  let forbiddenProject = state.projects.find((p) => p.id !== allowedProject.id);
  if (!forbiddenProject) {
    forbiddenProject = {
      id: '33333333-3333-4333-8333-333333333302',
      customerId: allowedProject.customerId,
      code: 'PRJ-RESTRICTED-01',
      name: 'Restricted Governance Project',
      description: 'Restricted from viewer access',
      methodology: 'Scrum',
      status: 'active',
      targetCsdmStage: 'Walk',
      health: 'amber',
      startDate: '2026-12-01',
      targetEndDate: '2027-03-31',
      budgetUsd: 0,
      managerId: admin.id,
      createdBy: admin.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.projects.push(forbiddenProject);
  }
  state.project_members = state.project_members.filter(
    (m) => !(m.userId === viewer.id && m.projectId !== allowedProject.id),
  );
  if (!state.project_members.some((m) => m.userId === viewer.id && m.projectId === allowedProject.id)) {
    state.project_members.push({
      id: 'pm-test-viewer',
      projectId: allowedProject.id,
      userId: viewer.id,
      projectRole: 'viewer',
      assignedBy: admin.id,
      assignedAt: new Date().toISOString(),
    });
  }
  forbiddenProject.managerId = admin.id;
  forbiddenProject.createdBy = admin.id;

  const adminCtx = buildCiIntelContextResponse({ user: admin, state, cmdb, canAccessProject: accessFn(admin, state) });
  const viewerCtx = buildCiIntelContextResponse({ user: viewer, state, cmdb, canAccessProject: accessFn(viewer, state) });

  assert.equal(adminCtx.scope.accessibleProjectCount, state.projects.length);
  assert.equal(adminCtx.scope.canViewAuditLogs, true);
  assert.equal(viewerCtx.scope.accessibleProjectCount, 1);
  assert.equal(viewerCtx.scope.restrictedProjectCount, state.projects.length - 1);
  assert.equal(viewerCtx.scope.canRunExternalAi, false);
  assert.equal(viewerCtx.scope.canViewPortfolio, false);
  assert.equal(viewerCtx.scope.canViewAuditLogs, false);

  // Viewer probing restricted project code gets RBAC restriction without restricted project leakage
  const forbiddenProbe = await runCiIntelQuery(
    { user: viewer, state, cmdb, canAccessProject: accessFn(viewer, state) },
    { question: `Show me budget and risks for project ${forbiddenProject.code}` },
  );
  assert.equal(forbiddenProbe.success, true);
  assert.equal(forbiddenProbe.reply?.mode, 'rbac_restricted');
  assert.equal(forbiddenProbe.reply?.engineUsed, 'deterministic_in_app');
  assert.ok(!forbiddenProbe.reply?.answerMarkdown.includes(forbiddenProject.name));

  // Viewer probing audit logs or admin backlog gets RBAC restriction
  const auditProbe = await runCiIntelQuery(
    { user: viewer, state, cmdb, canAccessProject: accessFn(viewer, state) },
    { question: 'Show me system audit logs and admin backlog' },
  );
  assert.equal(auditProbe.reply?.mode, 'rbac_restricted');

  // Consultant probing portfolio-wide across all customers gets RBAC restriction
  const portfolioProbe = await runCiIntelQuery(
    { user: consultant, state, cmdb, canAccessProject: accessFn(consultant, state) },
    { question: 'Give me portfolio overview across all customers' },
  );
  assert.equal(portfolioProbe.reply?.mode, 'rbac_restricted');

  // Admin querying authorized projects gets deterministic table with full scope
  const adminProj = await runCiIntelQuery(
    { user: admin, state, cmdb, canAccessProject: accessFn(admin, state) },
    { question: 'Summarize all projects and admin backlog status' },
  );
  assert.equal(adminProj.reply?.mode, 'deterministic_project');
  assert.ok(adminProj.reply?.answerMarkdown.includes(allowedProject.code));
  assert.ok(adminProj.reply?.answerMarkdown.includes(forbiddenProject.code));
});

test('CI Intel rejects off-topic queries and delivers grounded business outcome analysis', async () => {
  const state = buildInitialSeedState();
  const cmdb = makeSampleCmdb();
  const admin = state.users.find((u) => u.role === 'admin')!;

  const offTopic = await runCiIntelQuery(
    { user: admin, state, cmdb, canAccessProject: accessFn(admin, state) },
    { question: 'What is the weather in Tokyo and give me a pasta recipe?' },
  );
  assert.equal(offTopic.reply?.mode, 'out_of_scope');

  // Add a deterministic Value & ROI record to the first project
  const targetProject = state.projects[0];
  state.project_value_cases = [
    {
      id: 'vc-1',
      projectId: targetProject.id,
      inputs: {
        currency: 'EUR',
        blendedRate: 100,
        remediationHoursPerMonth: 100,
        remediationAutomationPct: 50,
        incidentsPerMonth: 200,
        incidentsWithCiIssuePct: 10,
        minutesLostPerAffectedIncident: 30,
        triageImprovementPct: 50,
        migrationMappingHours: 200,
        migrationAutomationPct: 50,
        oneTimeCost: 20000,
        annualRunCost: 10000,
      },
      updatedBy: admin.id,
      updatedAt: new Date().toISOString(),
    },
  ];

  // Force deterministic path by leaving EXTERNAL_AI_ALLOWED unset
  delete process.env.EXTERNAL_AI_ALLOWED;
  const outcomeRes = await runCiIntelQuery(
    { user: admin, state, cmdb, canAccessProject: accessFn(admin, state) },
    {
      question: 'Assess our business outcomes, service risk and ROI',
      activeProjectId: targetProject.id,
    },
  );
  assert.equal(outcomeRes.success, true);
  assert.equal(outcomeRes.reply?.mode, 'deterministic_business_outcomes');
  assert.ok(outcomeRes.reply?.outcomeHighlights.some((h) => h.area === 'Service Risk' && h.metric === '2 of 2'));
  assert.ok(outcomeRes.reply?.outcomeHighlights.some((h) => h.area === 'Cost & ROI'));
  assert.ok(outcomeRes.reply?.answerMarkdown.includes('2 of 2'));
  assert.ok(outcomeRes.reply?.answerMarkdown.includes('66,000'));
});

test('CI Intel handles disconnected CMDB honestly with no fabricated metrics', async () => {
  const state = buildInitialSeedState();
  const emptyCmdb = makeEmptyCmdb();
  const pm = state.users.find((u) => u.role === 'project_manager')!;
  state.project_value_cases = [];

  const res = await runCiIntelQuery(
    { user: pm, state, cmdb: emptyCmdb, canAccessProject: accessFn(pm, state) },
    { question: 'What are our business outcomes and cost of poor CMDB data?' },
  );
  assert.equal(res.success, true);
  assert.equal(res.reply?.mode, 'deterministic_business_outcomes');
  assert.match(res.reply?.answerMarkdown || '', /not connected|Unknown/i);
  const costCard = res.reply?.outcomeHighlights.find((h) => h.area === 'Cost & ROI');
  assert.equal(costCard?.status, 'unknown');
  assert.equal(costCard?.metric, null);
});
