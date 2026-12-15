/**
 * Gap-to-Workflow Remediation Engine
 *
 * Converts detected CMDB/CSDM/ITSM/Regulatory gaps into:
 * 1. In-app SDLC execution items (StoryRecord + ActionPlanRecord) when a projectId is targeted.
 * 2. ServiceNow-native ECMAScript 2021 (ES12) Fix/Audit Scripts & Flow Designer specifications
 *    ready for ServiceNow admin review (strictly respecting Assessment Mode & human approval).
 */
import type { ActionPlanRecord, StoryRecord } from '../types/enterprise.ts';
import type { GapFindingRecord, RemediationWorkflowRecord } from '../types/platform.ts';
import { enterpriseDb, newUuid } from './database.ts';

function buildServiceNowArtifactForGap(gap: GapFindingRecord): {
  workflowType: string;
  steps: string[];
  servicenowScriptJs: string;
  rollbackNotes: string;
} {
  const code = gap.gapCode.toUpperCase();

  if (code.includes('CMDB-02') || code.includes('CMDB-03') || code.includes('CMDB-01')) {
    return {
      workflowType: 'cmdb_data_manager_policy',
      steps: [
        '1. Review affected CIs in CMDB Workspace (Brazil consolidated view) filtered by missing owner/orphan/staleness.',
        '2. Run the dry-run audit script below in Background Scripts (read-only) to confirm exact sys_id list.',
        '3. Configure CMDB Data Manager Certification / Retirement Policy (cmdb_data_management_policy) to route tasks to support_group.',
        '4. Re-scan instance to verify KPI improvement across Daily/Weekly trend snapshots.',
      ],
      servicenowScriptJs: `// ServiceNow ES12 Read-Only Dry-Run Audit (${gap.gapCode})
// Safe to run in Scripts - Background; writes nothing.
(function auditCmdbGaps() {
  var ga = new GlideAggregate('cmdb_ci');
  ga.addAggregate('COUNT');
  ga.addNullQuery('owned_by').addOrCondition('support_group', '');
  ga.groupBy('sys_class_name');
  ga.query();
  while (ga.next()) {
    gs.info('[CI-Compass Audit] Class=' + ga.getValue('sys_class_name') +
      ' | MissingOwnerOrGroup=' + ga.getAggregate('COUNT'));
  }
})();`,
      rollbackNotes: 'Read-only audit script; no rollback needed. Data Manager policies can be deactivated via active=false.',
    };
  }

  if (code.includes('CMDB-04') || code.includes('SGC') || code.includes('IRE')) {
    return {
      workflowType: 'ire_precedence_and_dedup',
      steps: [
        '1. Open CMDB Workspace > Duplicate CI Remediator (ServiceNow Otto guided remediation).',
        '2. Verify Dynamic IRE rules on cmdb_ci_hardware / conflicting classes in simulation mode first.',
        '3. Add attribute-level Reconciliation Precedence & Data Refresh Rules (cmdb_datasource_precedence) to prevent discovery_source flip-flop.',
      ],
      servicenowScriptJs: `// ServiceNow ES12 IRE & Duplicate Task Inspection (${gap.gapCode})
(function inspectDedupTasks() {
  var gr = new GlideRecord('reconcile_duplicate_task');
  gr.addQuery('state', '!=', 3); // Not Closed Complete
  gr.setLimit(50);
  gr.query();
  while (gr.next()) {
    gs.info('[CI-Compass IRE] Task=' + gr.getValue('number') +
      ' | Priority=' + gr.getValue('priority') +
      ' | ShortDesc=' + gr.getValue('short_description'));
  }
})();`,
      rollbackNotes: 'Duplicate merges via Duplicate CI Remediator create audit logs; export affected sys_ids before merging.',
    };
  }

  if (code.includes('CSDM-03') || code.includes('PI20')) {
    return {
      workflowType: 'csdm5_lifecycle_sync_preflight',
      steps: [
        '1. Scan sys_script, sys_script_include, sys_hub_flow and sys_report for install_status / operational_status references.',
        '2. Validate Brazil Life Cycle Sync mapping rules (life_cycle_mapping) in Sub-Production first.',
        '3. Migrate legacy status reads to life_cycle_stage / life_cycle_stage_status before enabling PI 2.0 permanently.',
      ],
      servicenowScriptJs: `// ServiceNow ES12 Legacy Status Reference Scanner (${gap.gapCode})
// Detects scripts reading install_status or operational_status before PI 2.0 cutover.
(function scanLegacyLifecycleRefs() {
  var gr = new GlideRecord('sys_script');
  gr.addActiveQuery();
  gr.addQuery('script', 'CONTAINS', 'install_status')
    .addOrCondition('script', 'CONTAINS', 'operational_status');
  gr.setLimit(100);
  gr.query();
  while (gr.next()) {
    gs.info('[CI-Compass PI2.0 Preflight] BusinessRule=' + gr.getValue('name') +
      ' | Table=' + gr.getValue('collection'));
  }
})();`,
      rollbackNotes: 'PI 2.0 disabling risks data loss per CSDM 5 white paper; take XML/DB backup and test per class family in sub-prod.',
    };
  }

  if (code.includes('CSDM') || code.includes('REG')) {
    return {
      workflowType: 'csdm5_service_mapping_and_attestation',
      steps: [
        '1. Open CSDM > Manage Technology Management Services > Service Instance (Brazil Wizard).',
        '2. Link unmapped Business Applications (cmdb_ci_business_app) to Service Instances and Infrastructure via IRE.',
        '3. Trigger yearly CMDB Attestation Policy (cert_task / attested_date) for DORA Art. 8 & NIS2 compliance.',
      ],
      servicenowScriptJs: `// ServiceNow ES12 CSDM Service-to-Infra Gap Finder (${gap.gapCode})
(function findUnmappedApps() {
  var ba = new GlideRecord('cmdb_ci_business_app');
  ba.query();
  while (ba.next()) {
    var rel = new GlideAggregate('cmdb_rel_ci');
    rel.addAggregate('COUNT');
    rel.addQuery('parent', ba.getUniqueValue()).addOrCondition('child', ba.getUniqueValue());
    rel.query();
    var cnt = rel.next() ? parseInt(rel.getAggregate('COUNT'), 10) : 0;
    if (cnt === 0) {
      gs.info('[CI-Compass CSDM] Unlinked BusinessApp=' + ba.getValue('name') + ' (' + ba.getUniqueValue() + ')');
    }
  }
})();`,
      rollbackNotes: 'Read-only check; relationship additions should pass through IRE (/api/now/identifyreconcile) with a change record.',
    };
  }

  return {
    workflowType: 'itsm_cmdb_binding_remediation',
    steps: [
      '1. Enforce mandatory CI or Business Service selection on P1/P2 Incidents and Normal/Emergency Changes.',
      '2. Review AI-suggested owner/service bindings ("Who Touched It" evidence) with Service Desk & Problem Managers.',
      '3. Re-evaluate MTTR delta and change collision exposure after 14 days.',
    ],
    servicenowScriptJs: `// ServiceNow ES12 Unlinked P1/P2 Incident & Change Finder (${gap.gapCode})
(function auditItsmBinding() {
  var inc = new GlideAggregate('incident');
  inc.addAggregate('COUNT');
  inc.addActiveQuery();
  inc.addNullQuery('cmdb_ci');
  inc.addNullQuery('business_service');
  inc.query();
  if (inc.next()) {
    gs.info('[CI-Compass ITSM] Active unlinked incidents=' + inc.getAggregate('COUNT'));
  }
})();`,
    rollbackNotes: 'Read-only diagnostic; UI Policy / Data Policy changes should be captured in an Update Set.',
  };
}

export function createWorkflowFromGap(params: {
  gap: GapFindingRecord;
  projectId?: string | null;
  targetSystem: 'in_app_sdlc' | 'servicenow_script' | 'servicenow_ire';
  actorId: string;
}): { workflow: RemediationWorkflowRecord; story?: StoryRecord; actionPlan?: ActionPlanRecord } {
  const state = enterpriseDb.getState();
  const now = new Date().toISOString();
  const artifact = buildServiceNowArtifactForGap(params.gap);

  let linkedStoryId: string | null = null;
  let linkedActionPlanId: string | null = null;
  let createdStory: StoryRecord | undefined;
  let createdActionPlan: ActionPlanRecord | undefined;

  if (params.projectId) {
    const projectExists = (state.projects || []).some(
      (p) => p.id === params.projectId && p.customerId === params.gap.customerId,
    );
    if (projectExists) {
      const dueDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
      const actionId = newUuid();
      createdActionPlan = {
        id: actionId,
        projectId: params.projectId,
        title: `Remediate ${params.gap.gapCode}: ${params.gap.title}`,
        category: params.gap.category === 'regulatory_ai' ? 'Regulatory Evidence' : 'CSDM Alignment',
        ownerId: params.actorId,
        dueDate,
        priority: params.gap.severity === 'critical' ? 'critical' : params.gap.severity === 'high' ? 'high' : 'medium',
        status: 'open',
        csdmTableRef: params.gap.sourceTables[0] || 'cmdb_ci',
        createdAt: now,
      };
      state.action_plans.unshift(createdActionPlan);
      linkedActionPlanId = actionId;

      const storyNum = (state.stories || []).filter((s) => s.projectId === params.projectId).length + 1;
      const storyId = newUuid();
      createdStory = {
        id: storyId,
        projectId: params.projectId,
        sprintId: null,
        storyKey: `GAP-${storyNum}`,
        title: `[${params.gap.gapCode}] ${params.gap.title}`,
        description: `${params.gap.description}\n\nSteps:\n${artifact.steps.join('\n')}`,
        type: 'task',
        priority: params.gap.severity === 'critical' ? 'critical' : params.gap.severity === 'high' ? 'high' : 'medium',
        status: 'todo',
        storyPoints: params.gap.severity === 'critical' ? 8 : 5,
        assigneeId: params.actorId,
        epic: 'CSDM & CMDB Gap Remediation',
        csdmDomain: 'manage_technical_services',
        acceptanceCriteria: [
          `Verify ${params.gap.gapCode} improves in next scan_run`,
          `Human approval recorded for any ServiceNow write-back (${params.gap.regulatoryTags.join(', ') || 'Governance'})`,
        ],
        dueDate,
        createdBy: params.actorId,
        createdAt: now,
        updatedAt: now,
      };
      state.stories.unshift(createdStory);
      linkedStoryId = storyId;
    }
  }

  const workflow: RemediationWorkflowRecord = {
    id: newUuid(),
    customerId: params.gap.customerId,
    projectId: params.projectId || null,
    instanceId: params.gap.instanceId,
    gapFindingId: params.gap.id,
    workflowType: artifact.workflowType,
    targetSystem: params.targetSystem,
    title: `Workflow: ${params.gap.title}`,
    steps: artifact.steps,
    servicenowScriptJs: artifact.servicenowScriptJs,
    rollbackNotes: artifact.rollbackNotes,
    linkedStoryId,
    linkedActionPlanId,
    status: 'awaiting_approval',
    createdBy: params.actorId,
    approvedBy: null,
    approvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  (state.remediation_workflows ||= []).unshift(workflow);

  const gIdx = (state.gap_findings || []).findIndex((g) => g.id === params.gap.id);
  if (gIdx >= 0) {
    state.gap_findings![gIdx] = { ...state.gap_findings![gIdx], status: 'workflow_created' };
  }

  enterpriseDb.save();
  return { workflow, story: createdStory, actionPlan: createdActionPlan };
}
