import '@servicenow/sdk/global';
import {
  Acl,
  ApplicationMenu,
  BooleanColumn,
  IntegerColumn,
  Property,
  ReferenceColumn,
  RestApi,
  Role,
  ScheduledScript,
  ScriptInclude,
  StringColumn,
  Table,
  UiPage,
} from '@servicenow/sdk/core';
import workspacePage from '../client/index.html';

/**
 * CI Compass Native ServiceNow Fluent Definition (N-2 Compatible: Yokohama, Zurich and Brazil)
 * Designed for RaptorDB and legacy MariaDB/MySQL compatibility with zero duplicate CMDB Workspace lists.
 */

export const roleBlueprintAdmin = Role({
  name: 'x_1900530_ci_compa.blueprint_admin',
  description: 'Administer CI Compass blueprints, assessment locks and optional AI aliases',
});

export const roleCmdbArchitect = Role({
  name: 'x_1900530_ci_compa.cmdb_architect',
  description: 'Create CSDM blueprints, trigger exact GlideAggregate audits and view ROI telemetry',
});

export const roleDataSteward = Role({
  name: 'x_1900530_ci_compa.data_steward',
  description: 'View and resolve assigned My Actionable CIs data quality tasks via IRE',
});

export const propAssessmentMode = Property({
  $id: Now.ID['prop_assessment_mode'],
  name: 'x_1900530_ci_compa.assessment_mode',
  type: 'boolean',
  value: 'true',
  description: 'Read-only assessment guardrail: blocks CMDB writes until disabled by an administrator',
});

export const propDbEngine = Property({
  $id: Now.ID['prop_db_engine'],
  name: 'x_1900530_ci_compa.db_engine',
  type: 'string',
  value: 'auto',
  description: 'Database tuning mode (auto, raptordb or mariadb)',
});

export const propAiMode = Property({
  $id: Now.ID['prop_ai_mode'],
  name: 'x_1900530_ci_compa.ai_mode',
  type: 'string',
  value: 'deterministic',
  description: 'Analytics intelligence mode (deterministic, now_assist or outbound_rest)',
});

export const propAiConnectionAlias = Property({
  $id: Now.ID['prop_ai_connection_alias'],
  name: 'x_1900530_ci_compa.ai_connection_alias',
  type: 'string',
  value: '',
  description: 'Optional sys_alias name for outbound REST or MID Server AI integration',
});

export const x_1900530_ci_compa_blueprint = Table({
  name: 'x_1900530_ci_compa_blueprint',
  label: 'CI Compass Data Blueprint',
  extends: 'sys_metadata',
  schema: {
    name: StringColumn({ label: 'Blueprint Name', maxLength: 160, mandatory: true }),
    csdm_stage: StringColumn({ label: 'CSDM Stage', maxLength: 40, default: 'Foundation' }),
    framework_family: StringColumn({ label: 'Framework Family', maxLength: 40, default: 'CSDM 5' }),
    target_table: StringColumn({ label: 'Target CMDB Table', maxLength: 80, mandatory: true }),
    encoded_condition: StringColumn({ label: 'Encoded Condition', maxLength: 512 }),
    rules_json: StringColumn({ label: 'Blueprint Rules JSON', maxLength: 8000 }),
    active: BooleanColumn({ label: 'Active', default: true }),
    schedule_cron: StringColumn({ label: 'Audit Schedule', maxLength: 60 }),
    last_compliance_pct: IntegerColumn({ label: 'Last Compliance %', default: 0 }),
  },
});

export const x_1900530_ci_compa_audit_run = Table({
  name: 'x_1900530_ci_compa_audit_run',
  label: 'CI Compass Blueprint Audit Run',
  schema: {
    blueprint: ReferenceColumn({ label: 'Blueprint', referenceTable: 'x_1900530_ci_compa_blueprint', mandatory: true }),
    exact_universe_count: IntegerColumn({ label: 'Exact Universe Count', default: 0 }),
    evaluated_count: IntegerColumn({ label: 'Evaluated Count', default: 0 }),
    compliance_pct: IntegerColumn({ label: 'Compliance %', default: 0 }),
    pass_count: IntegerColumn({ label: 'Pass Count', default: 0 }),
    fail_count: IntegerColumn({ label: 'Fail Count', default: 0 }),
    blast_radius_score: IntegerColumn({ label: 'Blast Radius Score', default: 0 }),
    ci_linked_mttr_min: IntegerColumn({ label: 'CI-Linked MTTR (Min)' }),
    unlinked_mttr_min: IntegerColumn({ label: 'Unlinked MTTR (Min)' }),
    estimated_roi_usd: IntegerColumn({ label: 'Estimated Annual ROI USD' }),
    db_profile: StringColumn({ label: 'Database Engine Profile', maxLength: 40 }),
    summary_json: StringColumn({ label: 'Audit Summary JSON', maxLength: 16000 }),
  },
});

export const x_1900530_ci_compa_audit_task = Table({
  name: 'x_1900530_ci_compa_audit_task',
  label: 'CI Compass Data Quality Task',
  schema: {
    audit_run: ReferenceColumn({ label: 'Audit Run', referenceTable: 'x_1900530_ci_compa_audit_run', mandatory: true }),
    blueprint: ReferenceColumn({ label: 'Blueprint', referenceTable: 'x_1900530_ci_compa_blueprint', mandatory: true }),
    ci_sys_id: StringColumn({ label: 'CI Sys ID', maxLength: 32, mandatory: true }),
    ci_name: StringColumn({ label: 'CI Name', maxLength: 160 }),
    ci_class: StringColumn({ label: 'CI Class', maxLength: 80 }),
    assigned_owner: ReferenceColumn({ label: 'Assigned Owner', referenceTable: 'sys_user' }),
    support_group: ReferenceColumn({ label: 'Support Group', referenceTable: 'sys_user_group' }),
    severity: StringColumn({ label: 'Severity', maxLength: 20, default: 'high' }),
    plain_english_title: StringColumn({ label: 'Action Summary', maxLength: 240 }),
    recommended_fix: StringColumn({ label: 'Recommended Fix', maxLength: 1000 }),
    impact_score: IntegerColumn({ label: 'Impact Score', default: 0 }),
    status: StringColumn({ label: 'Status', maxLength: 24, default: 'open' }),
  },
});

export const siAuditEngine = ScriptInclude({
  $id: Now.ID['si_cic_audit_engine'],
  name: 'CicAuditEngine',
  apiName: 'x_1900530_ci_compa.CicAuditEngine',
  script: Now.include('../server/CicAuditEngine.js'),
  accessibleFrom: 'package_private',
  active: true,
});

export const siRoiCalculator = ScriptInclude({
  $id: Now.ID['si_cic_roi_calculator'],
  name: 'CicRoiCalculator',
  apiName: 'x_1900530_ci_compa.CicRoiCalculator',
  script: Now.include('../server/CicRoiCalculator.js'),
  accessibleFrom: 'package_private',
  active: true,
});

export const siIreRemediator = ScriptInclude({
  $id: Now.ID['si_cic_ire_remediator'],
  name: 'CicIreRemediator',
  apiName: 'x_1900530_ci_compa.CicIreRemediator',
  script: Now.include('../server/CicIreRemediator.js'),
  accessibleFrom: 'package_private',
  active: true,
});

export const siAiAdapter = ScriptInclude({
  $id: Now.ID['si_cic_ai_adapter'],
  name: 'CicAiAdapter',
  apiName: 'x_1900530_ci_compa.CicAiAdapter',
  script: Now.include('../server/CicAiAdapter.js'),
  accessibleFrom: 'package_private',
  active: true,
});

export const uiWorkspacePage = UiPage({
  $id: Now.ID['ui_cic_compass_workspace'],
  endpoint: 'x_1900530_ci_compa_workspace.do',
  direct: true,
  html: workspacePage,
});

export const appMenu = ApplicationMenu({
  $id: Now.ID['app_menu_ci_compass'],
  title: 'CI Compass',
  hint: 'Service Data Blueprints, Exact CMDB Audits and Stakeholder Tasks',
  roles: [roleBlueprintAdmin, roleCmdbArchitect, roleDataSteward],
  active: true,
});

export const nightlyAuditJob = ScheduledScript({
  $id: Now.ID['job_cic_nightly_audit'],
  name: 'CI Compass Nightly Blueprint Audit',
  active: true,
  frequency: 'daily',
  executionTime: { hours: 2, minutes: 0 },
  script: `
    var engine = new x_1900530_ci_compa.CicAuditEngine();
    engine.runAllActiveBlueprints();
  `,
});

export const compassRestApi = RestApi({
  $id: Now.ID['rest_cic_compass_v1'],
  name: 'CI Compass Workspace API',
  serviceId: 'compass',
  active: true,
  routes: [
    {
      $id: Now.ID['route_get_blueprints'],
      name: 'List Blueprints',
      method: 'GET',
      path: '/blueprints',
      script: `
        var engine = new x_1900530_ci_compa.CicAuditEngine();
        response.setBody(engine.listBlueprints());
      `,
    },
    {
      $id: Now.ID['route_run_audit'],
      name: 'Run Blueprint Audit',
      method: 'POST',
      path: '/audit/run',
      script: `
        var body = request.body.data || {};
        var engine = new x_1900530_ci_compa.CicAuditEngine();
        response.setBody(engine.runBlueprintAudit(String(body.blueprint_id || '')));
      `,
    },
    {
      $id: Now.ID['route_get_tasks'],
      name: 'My Actionable CIs',
      method: 'GET',
      path: '/tasks',
      script: `
        var engine = new x_1900530_ci_compa.CicAuditEngine();
        response.setBody(engine.listMyActionableTasks());
      `,
    },
    {
      $id: Now.ID['route_remediate_preview'],
      name: 'Preview IRE Remediation',
      method: 'POST',
      path: '/remediate/preview',
      script: `
        var body = request.body.data || {};
        var rem = new x_1900530_ci_compa.CicIreRemediator();
        response.setBody(rem.previewFix(body));
      `,
    },
    {
      $id: Now.ID['route_remediate_apply'],
      name: 'Apply IRE Remediation',
      method: 'POST',
      path: '/remediate/apply',
      script: `
        var body = request.body.data || {};
        var rem = new x_1900530_ci_compa.CicIreRemediator();
        response.setBody(rem.applyFix(body));
      `,
    },
  ],
});

export const aclBlueprintRead = Acl({
  $id: Now.ID['acl_blueprint_read'],
  type: 'record',
  table: 'x_1900530_ci_compa_blueprint',
  operation: 'read',
  roles: [roleBlueprintAdmin, roleCmdbArchitect, roleDataSteward],
});

export const aclBlueprintWrite = Acl({
  $id: Now.ID['acl_blueprint_write'],
  type: 'record',
  table: 'x_1900530_ci_compa_blueprint',
  operation: 'write',
  roles: [roleBlueprintAdmin, roleCmdbArchitect],
});

export const aclTaskWrite = Acl({
  $id: Now.ID['acl_task_write'],
  type: 'record',
  table: 'x_1900530_ci_compa_audit_task',
  operation: 'write',
  roles: [roleBlueprintAdmin, roleCmdbArchitect, roleDataSteward],
});
