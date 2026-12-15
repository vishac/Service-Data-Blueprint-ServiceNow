import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { CiRelationship, ConfigurationItem, PdiOperationalData } from '../src/types/csdm.ts';
import {
  DEFAULT_SDB_BLUEPRINT_TEMPLATES,
  evaluateBlueprintAgainstSnapshot,
} from '../src/server/sdbBlueprintEngine.ts';
import {
  generateServiceNowUpdateSetXml,
  getServiceNowPluginManifest,
} from '../src/server/servicenowXmlPackager.ts';
import { fetchAllPages } from '../src/server/scanCoverage.ts';

function emptyOperationalData(): PdiOperationalData {
  return {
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
  };
}

test('Service Data Blueprint engine seeds 5 CSDM stages and computes blast radius plus measured ROI without fabrication', () => {
  assert.equal(DEFAULT_SDB_BLUEPRINT_TEMPLATES.length, 5);
  const stages = DEFAULT_SDB_BLUEPRINT_TEMPLATES.map((t) => t.csdmStage);
  assert.deepEqual(stages, ['Foundation', 'Crawl', 'Walk', 'Run', 'Fly']);

  const nowIso = new Date().toISOString();
  const cis: ConfigurationItem[] = [
    {
      id: 'ci-bsvc-1',
      name: 'Core Banking Service',
      ciClass: 'cmdb_ci_service_business',
      category: 'business_service',
      domain: 'sell_consume',
      status: 'operational',
      tier: 1,
      criticality: 'mission_critical',
      owner: 'Alice Lead',
      supportGroup: 'Core Banking L2',
      managedByGroup: 'Core Eng',
      environment: 'production',
      costCenter: 'CC-100',
      sysUpdatedOn: nowIso,
      metrics: { cpuUsage: 10, memoryUsage: 20, latencyMs: 5, requestsPerSec: 120, errorRate: 0, uptimePercentage: 99.99 },
    },
    {
      id: 'ci-srv-bad',
      name: 'pay-db-01',
      ciClass: 'cmdb_ci_server',
      category: 'database',
      domain: 'foundation',
      status: 'operational',
      tier: 4,
      criticality: 'business_critical',
      owner: '',
      supportGroup: '',
      managedByGroup: 'DB Ops',
      environment: 'unspecified',
      costCenter: '',
      sysUpdatedOn: '2023-01-01T00:00:00Z',
      metrics: { cpuUsage: 30, memoryUsage: 40, latencyMs: 12, requestsPerSec: 40, errorRate: 0, uptimePercentage: 99.5 },
    },
  ];
  const rels: CiRelationship[] = [
    {
      id: 'rel-1',
      sourceId: 'ci-bsvc-1',
      targetId: 'ci-srv-bad',
      type: 'depends_on',
      label: 'Depends on',
      status: 'healthy',
      trafficSpeed: 1,
      latencyMs: 0,
      bandwidthMbps: 0,
    },
  ];

  const opData: PdiOperationalData = {
    ...emptyOperationalData(),
    incidents: [
      {
        sysId: 'inc1',
        number: 'INC001',
        shortDescription: 'Linked outage',
        priority: '1',
        severity: '1',
        state: 'Resolved',
        cmdbCiId: 'ci-bsvc-1',
        cmdbCiName: 'Core Banking Service',
        assignmentGroup: 'Core Banking L2',
        openedAt: '2026-12-01T10:00:00Z',
        resolvedAt: '2026-12-01T10:30:00Z',
        isMajorIncident: false,
      } as PdiOperationalData['incidents'][number],
      {
        sysId: 'inc2',
        number: 'INC002',
        shortDescription: 'Unlinked outage',
        priority: '1',
        severity: '1',
        state: 'Resolved',
        cmdbCiId: '',
        cmdbCiName: '',
        assignmentGroup: 'Service Desk',
        openedAt: '2026-12-01T11:00:00Z',
        resolvedAt: '2026-12-01T13:00:00Z',
        isMajorIncident: false,
      } as PdiOperationalData['incidents'][number],
    ],
    changes: [
      {
        sysId: 'chg1',
        number: 'CHG001',
        shortDescription: 'Emergency fix',
        type: 'Emergency',
        risk: 'High',
        state: 'Closed',
        cmdbCiId: 'ci-srv-bad',
        cmdbCiName: 'pay-db-01',
        assignmentGroup: 'DB Ops',
      },
    ],
    licenses: [
      {
        sysId: 'lic1',
        displayName: 'Enterprise DB Pack',
        purchasedRights: 50,
        allocatedRights: 30,
        state: 'in_use',
      },
    ],
  };

  const foundationTpl = {
    ...DEFAULT_SDB_BLUEPRINT_TEMPLATES[0],
    customerId: 'cust-1',
    projectId: null,
    createdBy: 'tester',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { auditRun, tasks } = evaluateBlueprintAgainstSnapshot({
    blueprint: foundationTpl,
    cis,
    relationships: rels,
    operationalData: opData,
    instanceHost: 'dev999.service-now.com',
    executedBy: 'tester@example.com',
  });

  assert.equal(auditRun.evaluatedCount, 2);
  assert.ok(auditRun.failCount >= 4);
  assert.equal(auditRun.roiMetrics.dataStatus, 'measured');
  assert.equal(auditRun.roiMetrics.ciLinkedMttrMin, 30);
  assert.equal(auditRun.roiMetrics.unlinkedMttrMin, 120);
  assert.equal(auditRun.roiMetrics.mttrDeltaMin, 90);
  assert.equal(auditRun.roiMetrics.emergencyChangePct, 100);
  assert.equal(auditRun.roiMetrics.unusedLicenseCount, 20);
  assert.ok((auditRun.roiMetrics.estimatedAnnualRoiUsd || 0) > 0);

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].ciId, 'ci-srv-bad');
  assert.equal(tasks[0].impactedServicesCount, 1);
  assert.ok(tasks[0].impactScore > 30);

  const emptyAudit = evaluateBlueprintAgainstSnapshot({
    blueprint: foundationTpl,
    cis,
    relationships: rels,
    operationalData: emptyOperationalData(),
    instanceHost: 'dev999.service-now.com',
    executedBy: 'tester@example.com',
  });
  assert.equal(emptyAudit.auditRun.roiMetrics.dataStatus, 'insufficient_data');
  assert.equal(emptyAudit.auditRun.roiMetrics.mttrDeltaMin, null);
  assert.equal(emptyAudit.auditRun.roiMetrics.estimatedAnnualRoiUsd, null);
});

test('ServiceNow plugin packager produces N-2 Update Set XML, Service Data Blueprint labels and zero-Docker manifest', () => {
  const manifest = getServiceNowPluginManifest();
  assert.equal(manifest.scope, 'x_1900530_ci_compa');
  assert.ok(manifest.supportedReleases.some((r) => r.includes('Yokohama')));
  assert.ok(manifest.supportedReleases.some((r) => r.includes('Zurich')));
  assert.ok(manifest.supportedReleases.some((r) => r.includes('Brazil')));
  assert.ok(manifest.databaseCompatibility.some((d) => d.includes('RaptorDB')));
  assert.ok(manifest.databaseCompatibility.some((d) => d.includes('MariaDB')));
  assert.ok(manifest.externalDependencies.some((d) => d.toLowerCase().includes('no docker')));

  const xml = generateServiceNowUpdateSetXml();
  assert.ok(xml.includes('<sys_remote_update_set'));
  assert.ok(xml.includes('<scope>x_1900530_ci_compa</scope>'));
  assert.ok(xml.includes('Service Data Blueprint'));
  assert.ok(xml.includes('x_1900530_ci_compa.assessment_mode'));
  assert.ok(xml.includes('CicAuditEngine'));
  assert.ok(xml.includes('CicIreRemediator'));
  assert.ok(xml.includes('x_1900530_ci_compa_workspace'));
  assert.ok(xml.includes('tpl-csdm-foundation') || xml.includes('CSDM Foundation &amp; Ownership Hygiene'));
});

test('Native ServiceNow Fluent scripts enforce GlideAggregate, keyset paging, IRE writes and default profile theme', () => {
  const pluginDir = path.resolve(process.cwd(), 'servicenow-plugin');
  const auditScript = fs.readFileSync(path.join(pluginDir, 'src/server/CicAuditEngine.js'), 'utf8');
  const ireScript = fs.readFileSync(path.join(pluginDir, 'src/server/CicIreRemediator.js'), 'utf8');
  const clientCss = fs.readFileSync(path.join(pluginDir, 'src/client/styles.css'), 'utf8');

  assert.ok(auditScript.includes('GlideAggregate'));
  assert.ok(auditScript.includes("orderBy('sys_id')"));
  assert.ok(!auditScript.includes('eval('));
  assert.ok(ireScript.includes('x_1900530_ci_compa.assessment_mode'));
  assert.ok(ireScript.includes('IdentificationEngine'));
  assert.ok(clientCss.includes('--now-font-family'));
  assert.ok(!clientCss.includes('#008751'));
  assert.ok(!clientCss.includes('Plus Jakarta Sans'));
});

test('fetchAllPages eliminates the 897-row cap across paginated ServiceNow responses', async () => {
  const totalSimulatedRows = 1250;
  const pageRes = await fetchAllPages(
    (limit, offset) => `/api/now/table/cmdb_ci?sysparm_limit=${limit}&sysparm_offset=${offset}`,
    async (url) => {
      const parsed = new URL(`https://example.local${url}`);
      const limit = Number(parsed.searchParams.get('sysparm_limit') || 500);
      const offset = Number(parsed.searchParams.get('sysparm_offset') || 0);
      const count = Math.max(0, Math.min(limit, totalSimulatedRows - offset));
      return {
        result: Array.from({ length: count }, (_, idx) => ({ sys_id: `ci-${offset + idx}` })),
      };
    },
    { pageSize: 500, maxRows: 10000 },
  );

  assert.equal(pageRes.complete, true);
  assert.equal(pageRes.rows.length, 1250);
});
