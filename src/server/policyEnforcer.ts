import type { PolicyEnforcementLogRecord } from '../types/platform.ts';
import { enterpriseDb, newUuid } from './database.ts';
import { getWriteSettingsStore } from './serviceNowWriteSettings.ts';
import {
  createServiceNowWriter,
  ServiceNowAssessmentModeError,
  ServiceNowWritesDisabledError,
  type ServiceNowWriter,
} from './serviceNowWriter.ts';

export type PolicyTableName = 'cmdb_data_management_policy' | 'cmdb_health_metric_pref' | 'cert_template';

interface PolicyTargetSpec {
  table: PolicyTableName;
  query: string;
  fields: string;
  label: string;
}

export const RECOMMENDED_POLICY_TARGETS: PolicyTargetSpec[] = [
  {
    table: 'cmdb_data_management_policy',
    query: 'ORDERBYname',
    fields: 'sys_id,name,active,policy_type,table',
    label: 'CMDB Data Manager Policy',
  },
  {
    table: 'cmdb_health_metric_pref',
    query: 'ORDERBYname',
    fields: 'sys_id,name,active,metric',
    label: 'CMDB Health Metric Rule',
  },
  {
    table: 'cert_template',
    query: 'ORDERBYname',
    fields: 'sys_id,name,active,table',
    label: 'Data Certification Schedule',
  },
];

function readField(row: Record<string, any>, field: string): string {
  const val = row?.[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    return String(val.value ?? val.display_value ?? '').trim();
  }
  return String(val).trim();
}

function readDisplay(row: Record<string, any>, field: string): string {
  const val = row?.[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    return String(val.display_value ?? val.value ?? '').trim();
  }
  return String(val).trim();
}

export async function enforceRecommendedPolicies(params: {
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  baseUrl: string;
  authHeader: string;
  triggeredBy: string;
  fetchImpl?: typeof fetch;
  writer?: ServiceNowWriter;
}): Promise<PolicyEnforcementLogRecord[]> {
  const fetchImpl = params.fetchImpl || fetch;
  const writer =
    params.writer ||
    createServiceNowWriter({
      baseUrl: params.baseUrl,
      authHeader: params.authHeader,
      dryRun: false,
      getSettings: () => getWriteSettingsStore().get(params.customerId),
    });

  const logs: PolicyEnforcementLogRecord[] = [];
  const executedAt = new Date().toISOString();

  for (const spec of RECOMMENDED_POLICY_TARGETS) {
    let rows: Record<string, any>[] = [];
    try {
      const url = `${params.baseUrl}/api/now/table/${spec.table}?sysparm_query=${encodeURIComponent(spec.query)}&sysparm_fields=${spec.fields}&sysparm_limit=50&sysparm_display_value=all`;
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: params.authHeader,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        logs.push({
          id: newUuid(),
          customerId: params.customerId,
          projectId: params.projectId ?? null,
          instanceId: params.instanceId,
          policyTable: spec.table,
          policySysId: 'table-probe',
          policyName: spec.label,
          action: 'error',
          previousActive: false,
          newActive: false,
          reason: `Unable to read ${spec.table} (HTTP ${res.status}).`,
          triggeredBy: params.triggeredBy,
          executedAt,
        });
        continue;
      }
      const parsed = await res.json().catch(() => null);
      rows = Array.isArray(parsed?.result) ? parsed.result : [];
    } catch (err: any) {
      logs.push({
        id: newUuid(),
        customerId: params.customerId,
        projectId: params.projectId ?? null,
        instanceId: params.instanceId,
        policyTable: spec.table,
        policySysId: 'table-probe',
        policyName: spec.label,
        action: 'error',
        previousActive: false,
        newActive: false,
        reason: err?.message || `Failed to query ${spec.table}.`,
        triggeredBy: params.triggeredBy,
        executedAt,
      });
      continue;
    }

    for (const row of rows) {
      const sysId = readField(row, 'sys_id');
      if (!sysId) continue;
      const policyName = readDisplay(row, 'name') || `${spec.label} (${sysId.slice(0, 8)})`;
      const activeRaw = readField(row, 'active').toLowerCase();
      const isActive = activeRaw === 'true' || activeRaw === '1';

      if (isActive) {
        logs.push({
          id: newUuid(),
          customerId: params.customerId,
          projectId: params.projectId ?? null,
          instanceId: params.instanceId,
          policyTable: spec.table,
          policySysId: sysId,
          policyName,
          action: 'already_active',
          previousActive: true,
          newActive: true,
          reason: 'Policy was already active in ServiceNow.',
          triggeredBy: params.triggeredBy,
          executedAt,
        });
        continue;
      }

      try {
        const writeRes = await writer.tableUpdate(spec.table, sysId, { active: 'true' });
        if (writeRes.ok && !writeRes.dryRun) {
          logs.push({
            id: newUuid(),
            customerId: params.customerId,
            projectId: params.projectId ?? null,
            instanceId: params.instanceId,
            policyTable: spec.table,
            policySysId: sysId,
            policyName,
            action: 'enabled_on_connect',
            previousActive: false,
            newActive: true,
            reason: 'Auto-enabled recommended CMDB and CSDM governance policy upon connection.',
            triggeredBy: params.triggeredBy,
            executedAt,
          });
        } else if (writeRes.blockedReason) {
          logs.push({
            id: newUuid(),
            customerId: params.customerId,
            projectId: params.projectId ?? null,
            instanceId: params.instanceId,
            policyTable: spec.table,
            policySysId: sysId,
            policyName,
            action: 'blocked_by_write_lock',
            previousActive: false,
            newActive: false,
            reason: writeRes.blockedReason,
            triggeredBy: params.triggeredBy,
            executedAt,
          });
        } else {
          logs.push({
            id: newUuid(),
            customerId: params.customerId,
            projectId: params.projectId ?? null,
            instanceId: params.instanceId,
            policyTable: spec.table,
            policySysId: sysId,
            policyName,
            action: 'error',
            previousActive: false,
            newActive: false,
            reason: writeRes.error || `ServiceNow rejected activation (HTTP ${writeRes.status}).`,
            triggeredBy: params.triggeredBy,
            executedAt,
          });
        }
      } catch (err: any) {
        const action: PolicyEnforcementLogRecord['action'] =
          err instanceof ServiceNowAssessmentModeError
            ? 'blocked_by_assessment_mode'
            : err instanceof ServiceNowWritesDisabledError
              ? 'blocked_by_write_lock'
              : 'error';
        logs.push({
          id: newUuid(),
          customerId: params.customerId,
          projectId: params.projectId ?? null,
          instanceId: params.instanceId,
          policyTable: spec.table,
          policySysId: sysId,
          policyName,
          action,
          previousActive: false,
          newActive: false,
          reason: err?.message || 'Policy activation blocked or failed.',
          triggeredBy: params.triggeredBy,
          executedAt,
        });
      }
    }
  }

  if (logs.length > 0) {
    const state = enterpriseDb.getState();
    const store = (state.policy_enforcement_logs ||= []);
    for (let i = logs.length - 1; i >= 0; i--) {
      store.unshift(logs[i]);
    }
    enterpriseDb.save();
  }

  return logs;
}
