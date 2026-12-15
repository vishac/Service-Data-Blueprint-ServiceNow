/**
 * How each collection of the app state maps to a PostgreSQL table and how a record's tenant
 * (customer) is derived. Shared by the request store and the JSON import, so both agree.
 */
import type { RelationalDatabaseState } from '../database.ts';

export type CollectionName = Exclude<keyof RelationalDatabaseState, 'schemaVersion' | 'engine' | 'targetEngine'>;

export type TenantRule =
  | { kind: 'global' }
  | { kind: 'self' } // customers: tenant = own id
  | { kind: 'customerOnly' } // customerId only (no project_id column)
  | { kind: 'customerField'; projectOptional: true } // customerId, optional projectId
  | { kind: 'projectCustomer' } // projects: tenant = customerId
  | { kind: 'viaProject' }; // tenant = customer of projectId

export interface TableDef {
  collection: CollectionName;
  table: string;
  keyColumn: 'id' | 'item_key';
  keyOf: (row: any) => string;
  tenant: TenantRule;
  /** Rows are never updated or deleted by the app (audit trail). */
  appendOnly?: boolean;
  /** Load only this many rows (most recent first in app order). */
  loadLimit?: number;
}

const byId = (r: any) => String(r?.id ?? '');

export const TABLES: TableDef[] = [
  { collection: 'users', table: 'users', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' } },
  { collection: 'access_requests', table: 'access_requests', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' } },
  { collection: 'azure_environment_config', table: 'azure_environment_config', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' } },
  {
    collection: 'governance_review_decisions',
    table: 'governance_review_decisions',
    keyColumn: 'item_key',
    keyOf: (r: any) => String(r?.itemKey ?? ''),
    tenant: { kind: 'global' },
  },
  // Admin switch for ServiceNow writes (src/server/serviceNowWriteSettings.ts), one row per app tenant id.
  {
    collection: 'servicenow_write_settings',
    table: 'servicenow_write_settings',
    keyColumn: 'id',
    keyOf: (r: any) => String(r?.tenantId ?? ''),
    tenant: { kind: 'global' },
  },
  // 004_assurance_scores: score records per scan (no CI rows), global like the PDI connection.
  {
    collection: 'assurance_scores',
    table: 'assurance_scores',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'global' },
    appendOnly: true,
    loadLimit: 2000,
  },
  // 005_benchmark_consent: per instance, whether the client's contract allows anonymised pooling.
  {
    collection: 'benchmark_consent',
    table: 'benchmark_consent',
    keyColumn: 'id',
    keyOf: (r: any) => String(r?.instance ?? ''),
    tenant: { kind: 'global' },
  },
  // 006_admin_backlog: product backlog of the Admin section. Global like the write settings: it holds
  // product work items, never customer data and only admins can reach it (requirePermission).
  { collection: 'admin_backlog', table: 'admin_backlog', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' } },
  { collection: 'admin_backlog_meta', table: 'admin_backlog_meta', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' } },
  { collection: 'audit_logs', table: 'audit_logs', keyColumn: 'id', keyOf: byId, tenant: { kind: 'global' }, appendOnly: true, loadLimit: 500 },
  { collection: 'customers', table: 'customers', keyColumn: 'id', keyOf: byId, tenant: { kind: 'self' } },
  { collection: 'projects', table: 'projects', keyColumn: 'id', keyOf: byId, tenant: { kind: 'projectCustomer' } },
  { collection: 'project_members', table: 'project_members', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'project_charters', table: 'project_charters', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'project_milestones', table: 'project_milestones', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'sprints', table: 'sprints', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'stories', table: 'stories', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'project_risks', table: 'project_risks', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'action_plans', table: 'action_plans', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  { collection: 'cmdb_snapshots', table: 'cmdb_snapshots', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  {
    collection: 'customer_table_exceptions',
    table: 'customer_table_exceptions',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  {
    collection: 'customer_scenarios',
    table: 'customer_scenarios',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  // 003_value_cases_ci_overrides
  { collection: 'project_value_cases', table: 'project_value_cases', keyColumn: 'id', keyOf: byId, tenant: { kind: 'viaProject' } },
  {
    collection: 'ci_overrides',
    table: 'ci_overrides',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  // 007_multi_instance_trends_compliance
  {
    collection: 'learning_best_practices',
    table: 'learning_best_practices',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'global' },
  },
  {
    collection: 'servicenow_instances',
    table: 'servicenow_instances',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  {
    collection: 'scan_runs',
    table: 'scan_runs',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    appendOnly: true,
    loadLimit: 500,
  },
  {
    collection: 'kpi_snapshots',
    table: 'kpi_snapshots',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    appendOnly: true,
    loadLimit: 5000,
  },
  {
    collection: 'gap_findings',
    table: 'gap_findings',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  {
    collection: 'remediation_workflows',
    table: 'remediation_workflows',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  {
    collection: 'ai_debate_sessions',
    table: 'ai_debate_sessions',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    appendOnly: true,
    loadLimit: 500,
  },
  {
    collection: 'ai_human_decisions',
    table: 'ai_human_decisions',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerOnly' },
    appendOnly: true,
    loadLimit: 1000,
  },
  {
    collection: 'gdpr_retention_policies',
    table: 'gdpr_retention_policies',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerOnly' },
  },
  // 008_project_instance_scopes_and_jobs
  {
    collection: 'project_instance_scopes',
    table: 'project_instance_scopes',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
  },
  {
    collection: 'scan_jobs',
    table: 'scan_jobs',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 500,
  },
  {
    collection: 'scoped_topology_cache',
    table: 'scoped_topology_cache',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 200,
  },
  // 009_schema_registry_policies_isolation
  {
    collection: 'discovered_schema_registry',
    table: 'discovered_schema_registry',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 2000,
  },
  {
    collection: 'schema_telemetry_profiles',
    table: 'schema_telemetry_profiles',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 3000,
  },
  {
    collection: 'policy_enforcement_logs',
    table: 'policy_enforcement_logs',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    appendOnly: true,
    loadLimit: 1000,
  },
  // 010_service_data_blueprints
  {
    collection: 'data_blueprints',
    table: 'data_blueprints',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 500,
  },
  {
    collection: 'blueprint_audit_runs',
    table: 'blueprint_audit_runs',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    appendOnly: true,
    loadLimit: 500,
  },
  {
    collection: 'blueprint_audit_tasks',
    table: 'blueprint_audit_tasks',
    keyColumn: 'id',
    keyOf: byId,
    tenant: { kind: 'customerField', projectOptional: true },
    loadLimit: 3000,
  },
];

export const GLOBAL_TABLES = TABLES.filter((t) => t.tenant.kind === 'global');
export const TENANT_TABLES = TABLES.filter((t) => t.tenant.kind !== 'global');

export class TenantResolutionError extends Error {}

/** Columns a row needs besides doc: tenant_id and project_id where the table has them. */
export function rowPlacement(
  def: TableDef,
  row: any,
  projectTenant: (projectId: string) => string | undefined,
): { tenantId: string | null; projectId: string | null } {
  switch (def.tenant.kind) {
    case 'global':
      return { tenantId: null, projectId: null };
    case 'self':
      return { tenantId: String(row.id), projectId: null };
    case 'projectCustomer': {
      if (!row.customerId) throw new TenantResolutionError(`project ${row.id} has no customerId`);
      return { tenantId: String(row.customerId), projectId: null };
    }
    case 'customerOnly': {
      if (!row.customerId) throw new TenantResolutionError(`${def.table} ${row.id} has no customerId`);
      return { tenantId: String(row.customerId), projectId: null };
    }
    case 'customerField': {
      if (!row.customerId) throw new TenantResolutionError(`${def.table} ${row.id} has no customerId`);
      const projectId = row.projectId ? String(row.projectId) : null;
      if (projectId) {
        const t = projectTenant(projectId);
        if (t && t !== String(row.customerId)) {
          throw new TenantResolutionError(`${def.table} ${row.id}: project ${projectId} belongs to another customer`);
        }
      }
      return { tenantId: String(row.customerId), projectId };
    }
    case 'viaProject': {
      const projectId = String(row.projectId || '');
      const t = projectId ? projectTenant(projectId) : undefined;
      if (!t) throw new TenantResolutionError(`${def.table} ${row.id}: project ${projectId || '(none)'} is not visible`);
      return { tenantId: t, projectId };
    }
  }
}

export function emptyState(): RelationalDatabaseState {
  const s: any = {
    schemaVersion: '2.0.0-pg16',
    engine: 'postgresql',
    targetEngine: 'Azure Database for PostgreSQL 16 Flexible Server',
  };
  for (const t of TABLES) s[t.collection] = [];
  return s as RelationalDatabaseState;
}
