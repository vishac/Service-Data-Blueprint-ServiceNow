/**
 * Builds an importable ServiceNow Scoped Application Update Set XML and plugin manifest
 * directly from the native Fluent source files under /servicenow-plugin/.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SDB_BLUEPRINT_TEMPLATES } from './sdbBlueprintEngine.ts';

function resolvePluginRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), 'servicenow-plugin'),
    path.resolve(import.meta.dirname, '..', '..', 'servicenow-plugin'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapCdata(value: string): string {
  return `<![CDATA[${String(value ?? '').replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;
}

function deterministicSysId(seed: string): string {
  return crypto.createHash('md5').update(`ci-compass:${seed}`).digest('hex');
}

function readPluginFile(relPath: string): string {
  const full = path.join(resolvePluginRoot(), relPath);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
}

export interface PluginManifestInfo {
  appName: string;
  scope: string;
  scopeId: string;
  version: string;
  supportedReleases: string[];
  databaseCompatibility: string[];
  deploymentPaths: { id: string; title: string; summary: string }[];
  externalDependencies: string[];
  files: { path: string; sizeBytes: number }[];
}

export function getServiceNowPluginManifest(): PluginManifestInfo {
  const root = resolvePluginRoot();
  const relFiles = [
    'now.config.json',
    'package.json',
    'tsconfig.json',
    'src/fluent/index.now.ts',
    'src/server/CicAuditEngine.js',
    'src/server/CicRoiCalculator.js',
    'src/server/CicIreRemediator.js',
    'src/server/CicAiAdapter.js',
    'src/client/index.html',
    'src/client/main.tsx',
    'src/client/App.tsx',
    'src/client/styles.css',
  ];

  const files = relFiles
    .filter((f) => fs.existsSync(path.join(root, f)))
    .map((f) => ({
      path: f,
      sizeBytes: fs.statSync(path.join(root, f)).size,
    }));

  return {
    appName: 'CI Compass',
    scope: 'x_1900530_ci_compa',
    scopeId: '8fe9b2db53055f944249f301a0490ea3',
    version: '1.0.0',
    supportedReleases: ['Yokohama (N-2)', 'Zurich (N-1)', 'Brazil (Current)'],
    databaseCompatibility: [
      'RaptorDB (strict typed GlideAggregate and keyset cursor paging)',
      'MariaDB / MySQL (bounded 250-row cursor batches with zero table locks)',
    ],
    deploymentPaths: [
      {
        id: 'studio_ghes',
        title: 'GitHub Enterprise Server + Studio Source Control',
        summary: 'Link the /servicenow-plugin Fluent directory directly in ServiceNow Studio via GHES Import From Source Control or build via now-sdk CI.',
      },
      {
        id: 'update_set_xml',
        title: 'Prebuilt Scoped Update Set XML (2-Click Install)',
        summary: 'Download x_1900530_ci_compa_update_set.xml and commit via System Update Sets > Retrieved Update Sets with zero Git credentials on production.',
      },
    ],
    externalDependencies: [
      'None for single-instance deployment (No Docker container and no external PostgreSQL required)',
    ],
    files,
  };
}

export function generateServiceNowUpdateSetXml(): string {
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const scopeId = '8fe9b2db53055f944249f301a0490ea3';
  const updateSetId = deterministicSysId('remote_update_set_v1');

  const scriptFiles: Array<{ name: string; apiName: string; file: string }> = [
    { name: 'CicAuditEngine', apiName: 'x_1900530_ci_compa.CicAuditEngine', file: 'src/server/CicAuditEngine.js' },
    { name: 'CicRoiCalculator', apiName: 'x_1900530_ci_compa.CicRoiCalculator', file: 'src/server/CicRoiCalculator.js' },
    { name: 'CicIreRemediator', apiName: 'x_1900530_ci_compa.CicIreRemediator', file: 'src/server/CicIreRemediator.js' },
    { name: 'CicAiAdapter', apiName: 'x_1900530_ci_compa.CicAiAdapter', file: 'src/server/CicAiAdapter.js' },
  ];

  const clientCss = readPluginFile('src/client/styles.css');
  const uiPageHtml = `<?xml version="1.0" encoding="utf-8" ?>
<j:jelly trim="false" xmlns:j="jelly:core" xmlns:g="glide">
  <style>${escapeXml(clientCss)}</style>
  <div class="cic-shell">
    <div class="cic-card">
      <h2 style="margin:0 0 6px 0;">CI Compass · Service Data Blueprint Workspace</h2>
      <p style="margin:0;color:var(--cic-text-secondary);font-size:13px;">
        Inherits ServiceNow user profile colors and fonts. Run exact GlideAggregate audits via Scripted REST (/api/x_1900530_ci_compa/compass/*) or open <a href="/now/cmdb/home">CMDB Workspace</a>.
      </p>
    </div>
  </div>
</j:jelly>`;

  const updates: Array<{ targetName: string; type: string; table: string; sysId: string; payloadXml: string }> = [];

  const pushUpdate = (type: string, table: string, targetName: string, payloadXml: string) => {
    updates.push({
      targetName,
      type,
      table,
      sysId: deterministicSysId(`${table}:${targetName}`),
      payloadXml,
    });
  };

  pushUpdate(
    'Custom Application',
    'sys_app',
    'CI Compass',
    `<record_update><sys_app action="INSERT_OR_UPDATE"><sys_id>${scopeId}</sys_id><name>CI Compass</name><scope>x_1900530_ci_compa</scope><version>1.0.0</version><active>true</active><short_description>Native Service Data Blueprint, exact CMDB audits and ROI workspace</short_description></sys_app></record_update>`,
  );

  for (const roleName of ['blueprint_admin', 'cmdb_architect', 'data_steward']) {
    const fullRole = `x_1900530_ci_compa.${roleName}`;
    pushUpdate(
      'Role',
      'sys_user_role',
      fullRole,
      `<record_update><sys_user_role action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId(`role:${fullRole}`)}</sys_id><name>${escapeXml(fullRole)}</name><sys_scope>${scopeId}</sys_scope></sys_user_role></record_update>`,
    );
  }

  const props: Array<[string, string, string]> = [
    ['x_1900530_ci_compa.assessment_mode', 'boolean', 'true'],
    ['x_1900530_ci_compa.db_engine', 'string', 'auto'],
    ['x_1900530_ci_compa.ai_mode', 'string', 'deterministic'],
    ['x_1900530_ci_compa.ai_connection_alias', 'string', ''],
  ];
  for (const [pName, pType, pVal] of props) {
    pushUpdate(
      'System Property',
      'sys_properties',
      pName,
      `<record_update><sys_properties action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId(`prop:${pName}`)}</sys_id><name>${escapeXml(pName)}</name><type>${pType}</type><value>${escapeXml(pVal)}</value><sys_scope>${scopeId}</sys_scope></sys_properties></record_update>`,
    );
  }

  const tables: Array<[string, string]> = [
    ['x_1900530_ci_compa_blueprint', 'CI Compass Data Blueprint'],
    ['x_1900530_ci_compa_audit_run', 'CI Compass Blueprint Audit Run'],
    ['x_1900530_ci_compa_audit_task', 'CI Compass Data Quality Task'],
  ];
  for (const [tName, tLabel] of tables) {
    pushUpdate(
      'Table',
      'sys_db_object',
      tName,
      `<record_update><sys_db_object action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId(`tbl:${tName}`)}</sys_id><name>${escapeXml(tName)}</name><label>${escapeXml(tLabel)}</label><sys_scope>${scopeId}</sys_scope></sys_db_object></record_update>`,
    );
  }

  for (const sf of scriptFiles) {
    const scriptBody = readPluginFile(sf.file);
    pushUpdate(
      'Script Include',
      'sys_script_include',
      sf.name,
      `<record_update><sys_script_include action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId(`si:${sf.name}`)}</sys_id><name>${escapeXml(sf.name)}</name><api_name>${escapeXml(sf.apiName)}</api_name><active>true</active><access>package_private</access><sys_scope>${scopeId}</sys_scope><script>${wrapCdata(scriptBody)}</script></sys_script_include></record_update>`,
    );
  }

  pushUpdate(
    'UI Page',
    'sys_ui_page',
    'x_1900530_ci_compa_workspace',
    `<record_update><sys_ui_page action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId('uipage:workspace')}</sys_id><name>x_1900530_ci_compa_workspace</name><direct>true</direct><sys_scope>${scopeId}</sys_scope><html>${wrapCdata(uiPageHtml)}</html></sys_ui_page></record_update>`,
  );

  for (const tpl of DEFAULT_SDB_BLUEPRINT_TEMPLATES) {
    const primaryNode = tpl.nodes[0];
    const rulesPayload = JSON.stringify(primaryNode?.attributeRules || []);
    pushUpdate(
      'CI Compass Blueprint Template',
      'x_1900530_ci_compa_blueprint',
      tpl.name,
      `<record_update><x_1900530_ci_compa_blueprint action="INSERT_OR_UPDATE"><sys_id>${deterministicSysId(`bp:${tpl.id}`)}</sys_id><name>${escapeXml(tpl.name)}</name><csdm_stage>${escapeXml(tpl.csdmStage)}</csdm_stage><framework_family>${escapeXml(tpl.frameworkFamily)}</framework_family><target_table>${escapeXml(primaryNode?.tableName || 'cmdb_ci')}</target_table><encoded_condition>${escapeXml(primaryNode?.encodedCondition || '')}</encoded_condition><rules_json>${wrapCdata(rulesPayload)}</rules_json><active>true</active><schedule_cron>${escapeXml(tpl.scheduleCron)}</schedule_cron><sys_scope>${scopeId}</sys_scope></x_1900530_ci_compa_blueprint></record_update>`,
    );
  }

  const updateXmlNodes = updates
    .map(
      (u) => `  <sys_update_xml action="INSERT_OR_UPDATE">
    <sys_id>${u.sysId}</sys_id>
    <action>INSERT_OR_UPDATE</action>
    <application>${scopeId}</application>
    <name>${escapeXml(`${u.table}_${u.sysId}`)}</name>
    <remote_update_set>${updateSetId}</remote_update_set>
    <target_name>${escapeXml(u.targetName)}</target_name>
    <type>${escapeXml(u.type)}</type>
    <payload>${wrapCdata(u.payloadXml)}</payload>
  </sys_update_xml>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<unload unload_date="${escapeXml(nowStr)}">
  <sys_remote_update_set action="INSERT_OR_UPDATE">
    <sys_id>${updateSetId}</sys_id>
    <application>${scopeId}</application>
    <name>CI Compass Service Data Blueprint Plugin v1.0.0 (Yokohama / Zurich / Brazil)</name>
    <release_date>${escapeXml(nowStr)}</release_date>
    <state>loaded</state>
    <description>100% Native ServiceNow Fluent Scoped Application with GlideAggregate exact counts, RaptorDB and MariaDB compatibility, CSDM 4/5 Service Data Blueprints and user-profile inherited UI.</description>
  </sys_remote_update_set>
${updateXmlNodes}
</unload>
`;
}
