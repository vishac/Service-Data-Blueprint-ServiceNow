import crypto from 'crypto';
import {
  EnterpriseUser,
  EnterpriseRole,
  AccessRequestRecord,
  CustomerRecord,
  ProjectRecord,
  ProjectMemberRecord,
  ProjectCharterRecord,
  ProjectMilestoneRecord,
  SprintRecord,
  StoryRecord,
  ProjectRiskRecord,
  ActionPlanRecord,
  AzureEnvironmentConfig,
  AuditLogRecord,
  CmdbSnapshotRecord,
  CustomerTableExceptionRecord,
  CustomerScenarioRecord,
  ProjectValueCaseRecord,
  CiOverrideRecord,
  PgTableSchemaMeta,
} from '../types/enterprise.ts';
import { GovernanceReviewDecisionRecord } from '../types/csdm.ts';
import { generateBase32Secret } from './totp.ts';
import { StorageBackend, resolveStorageBackend, shouldMigrateOnStart, shouldSeedDemoData } from './db/config.ts';
import { PgStore, Snapshot, createPool } from './db/pgStore.ts';
import { latestMigrationVersion, runMigrations } from './db/migrate.ts';
import { storageContext, auditActorContext } from './db/context.ts';

export interface StoredUserRecord extends EnterpriseUser {
  totpSecret: string;
  passwordHash: string | null;
}

export interface RelationalDatabaseState {
  schemaVersion: string;
  engine: 'postgresql';
  targetEngine: 'Azure Database for PostgreSQL 16 Flexible Server';
  users: StoredUserRecord[];
  access_requests: AccessRequestRecord[];
  customers: CustomerRecord[];
  projects: ProjectRecord[];
  project_members: ProjectMemberRecord[];
  project_charters: ProjectCharterRecord[];
  project_milestones: ProjectMilestoneRecord[];
  sprints: SprintRecord[];
  stories: StoryRecord[];
  project_risks: ProjectRiskRecord[];
  action_plans: ActionPlanRecord[];
  azure_environment_config: AzureEnvironmentConfig[];
  audit_logs: AuditLogRecord[];
  cmdb_snapshots: CmdbSnapshotRecord[];
  customer_table_exceptions: CustomerTableExceptionRecord[];
  customer_scenarios: CustomerScenarioRecord[];
  governance_review_decisions?: GovernanceReviewDecisionRecord[];
  project_value_cases: ProjectValueCaseRecord[];
  ci_overrides: CiOverrideRecord[];
  servicenow_write_settings?: import('./serviceNowWriteSettings.ts').ServiceNowWriteSettings[];
  /** Score records saved after each scan (counts and percentages only). Migration 004. */
  assurance_scores?: import('../services/assurance.ts').AssuranceScoreRecord[];
  benchmark_consent?: import('./assuranceScores.ts').BenchmarkConsent[];
  /** Admin product backlog (migration 006). Global: product work, not customer data. */
  admin_backlog?: import('../types/enterprise.ts').BacklogItemRecord[];
  admin_backlog_meta?: import('../types/enterprise.ts').BacklogMetaRecord[];
  /** Multi-instance ServiceNow registry, trends, workflows, debates & compliance (migration 007). */
  servicenow_instances?: import('../types/platform.ts').ServiceNowInstanceRecord[];
  scan_runs?: import('../types/platform.ts').ScanRunRecord[];
  kpi_snapshots?: import('../types/platform.ts').KpiSnapshotRecord[];
  gap_findings?: import('../types/platform.ts').GapFindingRecord[];
  remediation_workflows?: import('../types/platform.ts').RemediationWorkflowRecord[];
  ai_debate_sessions?: import('../types/platform.ts').AiDebateSessionRecord[];
  ai_human_decisions?: import('../types/platform.ts').AiHumanDecisionRecord[];
  gdpr_retention_policies?: import('../types/platform.ts').GdprRetentionPolicyRecord[];
  learning_best_practices?: import('../types/platform.ts').LearningBestPracticeRecord[];
  /** Per-project instance bindings, async scan job queue & isolated topology cache (migration 008). */
  project_instance_scopes?: import('../types/platform.ts').ProjectInstanceScopeRecord[];
  scan_jobs?: import('../types/platform.ts').ScanJobRecord[];
  scoped_topology_cache?: import('../types/platform.ts').ScopedTopologyCacheRecord[];
  /** Dynamic schema registry, JSONB telemetry profiles and policy auto-enablement logs (migration 009). */
  discovered_schema_registry?: import('../types/platform.ts').DiscoveredSchemaRegistryRecord[];
  schema_telemetry_profiles?: import('../types/platform.ts').SchemaTelemetryProfileRecord[];
  policy_enforcement_logs?: import('../types/platform.ts').PolicyEnforcementLogRecord[];
  /** Service Data Blueprints, exact audit runs and stakeholder tasks (migration 010). */
  data_blueprints?: import('../types/sdb.ts').SdbDataBlueprint[];
  blueprint_audit_runs?: import('../types/sdb.ts').SdbAuditRun[];
  blueprint_audit_tasks?: import('../types/sdb.ts').SdbAuditTask[];
}

export function newUuid(): string {
  return crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

export function buildInitialSeedState(): RelationalDatabaseState {
  const ts = nowIso();
  const today = ts.slice(0, 10);
  const ninetyDaysOut = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);

  // Deterministic UUIDs for relational integrity on initial starter workspace
  const uAdmin = '11111111-1111-4111-8111-111111111101';
  const uPm = '11111111-1111-4111-8111-111111111102';
  const uConsultant = '11111111-1111-4111-8111-111111111103';
  const uViewer = '11111111-1111-4111-8111-111111111104';

  const c1 = '22222222-2222-4222-8222-222222222201';
  const p1 = '33333333-3333-4333-8333-333333333301';

  const users: StoredUserRecord[] = [
    {
      id: uAdmin,
      email: 'admin@ci-compass.local',
      fullName: 'Workspace Administrator',
      jobTitle: 'Platform Administrator',
      department: 'Platform Administration',
      azureOid: null,
      role: 'admin',
      status: 'approved',
      totpEnabled: true,
      totpSecret: generateBase32Secret(),
      passwordHash: null,
      mfaVerifiedAt: ts,
      lastLoginAt: ts,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: uPm,
      email: 'pm.lead@ci-compass.local',
      fullName: 'Program & Delivery Lead',
      jobTitle: 'Program Manager',
      department: 'Delivery Governance',
      azureOid: null,
      role: 'project_manager',
      status: 'approved',
      totpEnabled: true,
      totpSecret: generateBase32Secret(),
      passwordHash: null,
      mfaVerifiedAt: ts,
      lastLoginAt: ts,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: uConsultant,
      email: 'cmdb.architect@ci-compass.local',
      fullName: 'CMDB & CSDM Architect',
      jobTitle: 'CMDB & CSDM Specialist',
      department: 'Enterprise Architecture',
      azureOid: null,
      role: 'cmdb_consultant',
      status: 'approved',
      totpEnabled: true,
      totpSecret: generateBase32Secret(),
      passwordHash: null,
      mfaVerifiedAt: ts,
      lastLoginAt: ts,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: uViewer,
      email: 'executive.viewer@ci-compass.local',
      fullName: 'Executive Viewer',
      jobTitle: 'Executive Stakeholder',
      department: 'Risk & Assurance',
      azureOid: null,
      role: 'viewer',
      status: 'approved',
      totpEnabled: true,
      totpSecret: generateBase32Secret(),
      passwordHash: null,
      mfaVerifiedAt: ts,
      lastLoginAt: ts,
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  const customers: CustomerRecord[] = [
    {
      id: c1,
      code: 'ORG-STARTER',
      name: 'Starter Workspace',
      industry: 'Enterprise IT',
      region: 'EU-Central',
      tier: 'Enterprise',
      sector: 'general_enterprise',
      regulatoryFrameworks: ['GDPR', 'NIST'],
      isolationTier: 'shared_rls',
      dataResidencyRegion: 'westeurope',
      primaryContactName: '',
      primaryContactEmail: '',
      servicenowInstanceUrl: '',
      status: 'onboarding',
      createdBy: uAdmin,
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  const projects: ProjectRecord[] = [
    {
      id: p1,
      customerId: c1,
      code: 'PRJ-STARTER-01',
      name: 'Starter CMDB & CSDM Project',
      description: '',
      methodology: 'Scrum',
      status: 'planning',
      targetCsdmStage: 'Crawl',
      health: 'green',
      startDate: today,
      targetEndDate: ninetyDaysOut,
      budgetUsd: 0,
      managerId: uPm,
      createdBy: uAdmin,
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  const project_members: ProjectMemberRecord[] = [
    { id: '77777777-7777-4777-8777-777777777701', projectId: p1, userId: uAdmin, projectRole: 'architect', assignedBy: uAdmin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777702', projectId: p1, userId: uPm, projectRole: 'project_manager', assignedBy: uAdmin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777703', projectId: p1, userId: uConsultant, projectRole: 'cmdb_consultant', assignedBy: uAdmin, assignedAt: ts },
    { id: '77777777-7777-4777-8777-777777777704', projectId: p1, userId: uViewer, projectRole: 'viewer', assignedBy: uAdmin, assignedAt: ts },
  ];

  const project_charters: ProjectCharterRecord[] = [
    {
      id: '88888888-8888-4888-8888-888888888801',
      projectId: p1,
      executiveSummary: '',
      businessCase: '',
      objectives: [],
      inScope: [],
      outOfScope: [],
      successCriteria: [],
      sponsorName: '',
      signoffStatus: 'draft',
      signedOffAt: null,
      updatedBy: uAdmin,
      updatedAt: ts,
    },
  ];

  const azure_environment_config: AzureEnvironmentConfig[] = [
    {
      id: '66666666-6666-4666-8666-666666666601',
      environmentName: 'Production',
      subscriptionId: '',
      resourceGroup: '',
      appServiceName: '',
      linuxRuntime: 'NODE:22-lts',
      region: '',
      postgresHost: '',
      postgresPort: 5432,
      postgresDb: '',
      postgresSslMode: 'require',
      entraTenantId: process.env.AZURE_AD_TENANT_ID || '',
      entraClientId: process.env.AZURE_AD_CLIENT_ID || '',
      enforce2fa: true,
      allowedDomains: [],
      updatedBy: uAdmin,
      updatedAt: ts,
    },
  ];

  return {
    schemaVersion: '2.2.0-pg16',
    engine: 'postgresql',
    targetEngine: 'Azure Database for PostgreSQL 16 Flexible Server',
    users,
    access_requests: [],
    customers,
    projects,
    project_members,
    project_charters,
    project_milestones: [],
    sprints: [],
    stories: [],
    project_risks: [],
    action_plans: [],
    azure_environment_config,
    audit_logs: [],
    cmdb_snapshots: [],
    customer_table_exceptions: [],
    customer_scenarios: [],
    governance_review_decisions: [],
    project_value_cases: [],
    ci_overrides: [],
    servicenow_instances: [],
    scan_runs: [],
    kpi_snapshots: [],
    gap_findings: [],
    remediation_workflows: [],
    ai_debate_sessions: [],
    ai_human_decisions: [],
    gdpr_retention_policies: [],
    learning_best_practices: [],
    project_instance_scopes: [],
    scan_jobs: [],
    scoped_topology_cache: [],
    discovered_schema_registry: [],
    schema_telemetry_profiles: [],
    policy_enforcement_logs: [],
    data_blueprints: [],
    blueprint_audit_runs: [],
    blueprint_audit_tasks: [],
  };
}

class EnterpriseRelationalStore {
  private backend: StorageBackend | null = null;
  private pg: PgStore | null = null;
  /** Global tables for code that runs outside an API request (WebSocket auth, startup). */
  private globalCache: Snapshot | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshPending = false;
  private registeredInstanceCount = 0;

  private resolveBackend(): StorageBackend {
    if (!this.backend) this.backend = resolveStorageBackend();
    return this.backend;
  }

  public backendName(): StorageBackend {
    return this.resolveBackend();
  }

  public pgStore(): PgStore | null {
    return this.pg;
  }

  /**
   * Connect, migrate and (first run only) seed PostgreSQL (external or embedded PGlite).
   * Must finish before the server listens.
   */
  public async init(): Promise<void> {
    this.resolveBackend();
    if (this.pg) return;
    if (shouldMigrateOnStart()) {
      const migrationUrl = (process.env.DB_MIGRATION_URL || '').trim() || undefined;
      const migPool = createPool(migrationUrl, { appRole: null });
      try {
        const r = await runMigrations(migPool);
        console.log(`[storage] schema at ${r.current}${r.applied.length ? ` (applied ${r.applied.join(', ')})` : ''}`);
      } finally {
        await migPool.end();
      }
    }
    const store = new PgStore(createPool());
    const info = await store.ping();
    if (!info.schema) throw new Error('Database has no schema. Run the migrations (docs/RUNBOOK.md, "Database").');
    const expected = latestMigrationVersion();
    if (expected && info.schema < expected) {
      throw new Error(
        `Database schema is ${info.schema} but this build needs ${expected}. Run the migrations ` +
          '(node dist/db-migrate.cjs or npm run db:migrate) before starting this version.',
      );
    }
    if (await store.isEmpty()) {
      if (shouldSeedDemoData()) {
        const client = await store.pool.connect();
        try {
          await client.query('BEGIN');
          await PgStore.insertAll(client, buildInitialSeedState(), { upsert: false });
          await client.query('COMMIT');
          console.log('[storage] empty database: initialized starter workspace shell');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      } else {
        console.log('[storage] empty database and SEED_DEMO_DATA is off: starting with no records');
      }
    }
    this.pg = store;
    await this.refreshGlobalCache();
    this.refreshTimer = setInterval(() => this.refreshGlobalCacheSoon(), 30_000);
    this.refreshTimer.unref();
    console.log(`[storage] PostgreSQL (${this.backend}) at ${store.target}, schema ${info.schema}`);
  }

  private batchOutsideRequest = false;

  /**
   * For background async workers (scan job queue): runs fn inside an actor-scoped PostgreSQL
   * transaction snapshot, flushing updates on completion.
   */
  public async runInActorStorage<T>(actorUserId: string | null, fn: () => Promise<T> | T): Promise<T> {
    if (!this.pg) throw new Error('Storage not initialised: call enterpriseDb.init() first.');
    const snapshot = await this.pg.load(actorUserId);
    const out = await storageContext.run({ snapshot, userId: actorUserId }, fn);
    if (!this.pg) return out;
    const wrote = await this.pg.flush(snapshot);
    if (wrote) this.refreshGlobalCacheSoon();
    return out;
  }

  public async runOutsideRequest<T>(fn: () => T | Promise<T>): Promise<T> {
    if (storageContext.getStore()) throw new Error('runOutsideRequest is for scripts, not API requests.');
    this.batchOutsideRequest = true;
    try {
      const out = await fn();
      if (this.pg && this.globalCache) await this.pg.flush(this.globalCache);
      return out;
    } finally {
      this.batchOutsideRequest = false;
    }
  }

  public async close(): Promise<void> {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    if (this.pg) await this.pg.pool.end();
    this.pg = null;
    this.globalCache = null;
    this.registeredInstanceCount = 0;
  }

  private async syncRegisteredInstanceCount(): Promise<void> {
    if (!this.pg) return;
    const adminUser = (this.globalCache?.state.users || []).find(
      (u) => u.role === 'admin' && u.status === 'approved',
    );
    if (!adminUser) {
      this.registeredInstanceCount = (this.globalCache?.state.servicenow_instances || []).length;
      return;
    }
    const client = await this.pg.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY');
      const tRes = await client.query('SELECT app_tenants_for_user($1) AS t', [adminUser.id]);
      const tenantIds = (tRes.rows[0]?.t as string[] | null) || [];
      await client.query("SELECT set_config('app.tenant_ids', $1, true)", [tenantIds.join(',')]);
      const cRes = await client.query('SELECT count(*)::int AS cnt FROM servicenow_instances');
      await client.query('COMMIT');
      this.registeredInstanceCount = Number(cRes.rows[0]?.cnt || 0);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
    } finally {
      client.release();
    }
  }

  public hasAnyRegisteredInstances(): boolean {
    try {
      if ((this.getState().servicenow_instances || []).length > 0) return true;
    } catch {
      // ignore if store is not initialized
    }
    return this.registeredInstanceCount > 0;
  }

  public async countRegisteredInstances(): Promise<number> {
    await this.syncRegisteredInstanceCount();
    return this.registeredInstanceCount;
  }

  private async refreshGlobalCache() {
    if (!this.pg) return;
    this.globalCache = await this.pg.load(null);
    await this.syncRegisteredInstanceCount();
  }

  /** Reload the out-of-request cache in the background (after writes and every 30 s). */
  public refreshGlobalCacheSoon() {
    if (!this.pg || this.refreshPending) return;
    this.refreshPending = true;
    this.refreshGlobalCache()
      .catch((err) => console.error('[storage] cache refresh failed:', err.message))
      .finally(() => {
        this.refreshPending = false;
      });
  }

  public async healthInfo(): Promise<{ backend: StorageBackend; ok: boolean; schema?: string | null; error?: string }> {
    const backend = this.resolveBackend();
    if (!this.pg) return { backend, ok: false, error: 'database not initialized' };
    try {
      const r = await this.pg.ping();
      return { backend, ok: r.ok, schema: r.schema };
    } catch {
      return { backend, ok: false, error: 'database unreachable' };
    }
  }

  /**
   * The state the current code may read and change.
   * Inside an API request, returns that caller's tenant-scoped snapshot (flushed when the
   * response is sent); outside a request, returns the cached global tables.
   */
  public getState(): RelationalDatabaseState {
    const ctx = storageContext.getStore();
    if (ctx) return ctx.snapshot.state;
    if (!this.globalCache) throw new Error('Storage not initialised: call enterpriseDb.init() first.');
    return this.globalCache.state;
  }

  public save() {
    if (storageContext.getStore()) return;
    if (this.batchOutsideRequest) return;
    const cache = this.globalCache;
    if (this.pg && cache) {
      this.pg.flush(cache).catch((err) => console.error('[storage] background save failed:', err.message));
    }
  }

  public sanitizeUser(u: StoredUserRecord): EnterpriseUser {
    const { totpSecret: _s, passwordHash: _p, ...safe } = u;
    return safe;
  }

  public appendAudit(entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): AuditLogRecord {
    const actorCtx = auditActorContext.getStore();
    const shouldTagImpersonator =
      actorCtx?.impersonatedBy &&
      entry.action !== 'IMPERSONATION_STARTED' &&
      entry.action !== 'IMPERSONATION_STOPPED';
    const record: AuditLogRecord = {
      id: newUuid(),
      ...entry,
      details: shouldTagImpersonator
        ? {
            ...entry.details,
            impersonatedBy: actorCtx!.impersonatedBy.email,
            impersonatedById: actorCtx!.impersonatedBy.id,
          }
        : entry.details,
      createdAt: nowIso(),
    };
    const state = this.getState();
    state.audit_logs.unshift(record);
    if (state.audit_logs.length > 500) {
      state.audit_logs = state.audit_logs.slice(0, 500);
    }
    this.save();
    return record;
  }

  public getSchemaMetadata(): PgTableSchemaMeta[] {
    const s = this.getState();
    return [
      {
        tableName: 'users',
        description: 'Corporate users authenticated via Microsoft Entra ID SSO with TOTP 2FA state and global RBAC role.',
        rowCount: s.users.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'email', pgType: 'VARCHAR(255)', nullable: false, unique: true },
          { name: 'full_name', pgType: 'VARCHAR(200)', nullable: false },
          { name: 'job_title', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'department', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'azure_oid', pgType: 'VARCHAR(128)', nullable: true, unique: true },
          { name: 'role', pgType: 'enterprise_role_enum', nullable: false, defaultValue: "'viewer'" },
          { name: 'status', pgType: 'user_status_enum', nullable: false, defaultValue: "'pending'" },
          { name: 'totp_secret_encrypted', pgType: 'TEXT', nullable: true },
          { name: 'totp_enabled', pgType: 'BOOLEAN', nullable: false, defaultValue: 'TRUE' },
          { name: 'password_hash', pgType: 'TEXT', nullable: true },
          { name: 'mfa_verified_at', pgType: 'TIMESTAMPTZ', nullable: true },
          { name: 'last_login_at', pgType: 'TIMESTAMPTZ', nullable: true },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_users_email', 'idx_users_role_status'],
      },
      {
        tableName: 'access_requests',
        description: 'Self-service access requests awaiting Admin approval and role/project provisioning.',
        rowCount: s.access_requests.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'email', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'full_name', pgType: 'VARCHAR(200)', nullable: false },
          { name: 'department', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'job_title', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'requested_role', pgType: 'enterprise_role_enum', nullable: false },
          { name: 'business_justification', pgType: 'TEXT', nullable: false },
          { name: 'status', pgType: 'VARCHAR(32)', nullable: false, defaultValue: "'pending'" },
          { name: 'reviewed_by', pgType: 'UUID', nullable: true, foreignKey: 'users(id)' },
          { name: 'reviewed_at', pgType: 'TIMESTAMPTZ', nullable: true },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_access_requests_status'],
      },
      {
        tableName: 'customers',
        description: 'Client organizations / tenants linked to ServiceNow CMDB instances.',
        rowCount: s.customers.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'code', pgType: 'VARCHAR(40)', nullable: false, unique: true },
          { name: 'name', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'industry', pgType: 'VARCHAR(120)', nullable: false },
          { name: 'region', pgType: 'VARCHAR(120)', nullable: false },
          { name: 'tier', pgType: 'VARCHAR(40)', nullable: false },
          { name: 'primary_contact_name', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'primary_contact_email', pgType: 'VARCHAR(255)', nullable: true },
          { name: 'servicenow_instance_url', pgType: 'TEXT', nullable: true },
          { name: 'status', pgType: 'VARCHAR(32)', nullable: false, defaultValue: "'active'" },
          { name: 'created_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_customers_code', 'idx_customers_status'],
      },
      {
        tableName: 'projects',
        description: 'Customer CMDB/CSDM transformation engagements with methodology, budget and maturity targets.',
        rowCount: s.projects.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'customer_id', pgType: 'UUID', nullable: false, foreignKey: 'customers(id)' },
          { name: 'code', pgType: 'VARCHAR(40)', nullable: false, unique: true },
          { name: 'name', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'description', pgType: 'TEXT', nullable: true },
          { name: 'methodology', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'Scrum'" },
          { name: 'status', pgType: 'VARCHAR(32)', nullable: false, defaultValue: "'planning'" },
          { name: 'target_csdm_stage', pgType: 'VARCHAR(16)', nullable: false, defaultValue: "'Walk'" },
          { name: 'health', pgType: 'VARCHAR(16)', nullable: false, defaultValue: "'green'" },
          { name: 'start_date', pgType: 'DATE', nullable: false },
          { name: 'target_end_date', pgType: 'DATE', nullable: false },
          { name: 'budget_usd', pgType: 'NUMERIC(14,2)', nullable: false, defaultValue: '0' },
          { name: 'manager_id', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'created_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_projects_customer_id', 'idx_projects_manager_id'],
      },
      {
        tableName: 'project_members',
        description: 'Project-level RBAC assignment mapping users to projects with scoped project roles.',
        rowCount: s.project_members.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'user_id', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'project_role', pgType: 'VARCHAR(40)', nullable: false },
          { name: 'assigned_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'assigned_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['uq_project_members_project_user', 'idx_project_members_user_id'],
      },
      {
        tableName: 'project_charters',
        description: 'Formal Project Charter with executive summary, business case, scope boundaries and sign-off status.',
        rowCount: s.project_charters.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, unique: true, foreignKey: 'projects(id)' },
          { name: 'executive_summary', pgType: 'TEXT', nullable: false },
          { name: 'business_case', pgType: 'TEXT', nullable: false },
          { name: 'objectives', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'in_scope', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'out_of_scope', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'success_criteria', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'sponsor_name', pgType: 'VARCHAR(200)', nullable: false },
          { name: 'signoff_status', pgType: 'VARCHAR(32)', nullable: false, defaultValue: "'draft'" },
          { name: 'signed_off_at', pgType: 'TIMESTAMPTZ', nullable: true },
          { name: 'updated_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_project_charters_project_id'],
      },
      {
        tableName: 'project_milestones',
        description: '4-phase project plan milestones, delivery timelines and completion tracking.',
        rowCount: s.project_milestones.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'phase_number', pgType: 'SMALLINT', nullable: false },
          { name: 'title', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'description', pgType: 'TEXT', nullable: true },
          { name: 'owner_id', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'start_date', pgType: 'DATE', nullable: false },
          { name: 'due_date', pgType: 'DATE', nullable: false },
          { name: 'progress_pct', pgType: 'SMALLINT', nullable: false, defaultValue: '0' },
          { name: 'status', pgType: 'VARCHAR(32)', nullable: false, defaultValue: "'not_started'" },
          { name: 'deliverables_summary', pgType: 'TEXT', nullable: true },
        ],
        indexes: ['idx_milestones_project_phase'],
      },
      {
        tableName: 'sprints',
        description: 'Scrum sprints and Kanban delivery cycles per project.',
        rowCount: s.sprints.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'name', pgType: 'VARCHAR(200)', nullable: false },
          { name: 'goal', pgType: 'TEXT', nullable: true },
          { name: 'start_date', pgType: 'DATE', nullable: false },
          { name: 'end_date', pgType: 'DATE', nullable: false },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'planned'" },
          { name: 'velocity_target', pgType: 'INTEGER', nullable: false, defaultValue: '25' },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_sprints_project_id'],
      },
      {
        tableName: 'stories',
        description: 'SDLC Epics, User Stories, Tasks, Bugs and Kanban board cards with story points and CSDM alignment.',
        rowCount: s.stories.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'sprint_id', pgType: 'UUID', nullable: true, foreignKey: 'sprints(id)' },
          { name: 'epic', pgType: 'VARCHAR(160)', nullable: true },
          { name: 'story_key', pgType: 'VARCHAR(32)', nullable: false },
          { name: 'title', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'description', pgType: 'TEXT', nullable: true },
          { name: 'type', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'story'" },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'backlog'" },
          { name: 'priority', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'medium'" },
          { name: 'story_points', pgType: 'SMALLINT', nullable: false, defaultValue: '3' },
          { name: 'assignee_id', pgType: 'UUID', nullable: true, foreignKey: 'users(id)' },
          { name: 'acceptance_criteria', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'csdm_domain', pgType: 'VARCHAR(64)', nullable: true },
          { name: 'due_date', pgType: 'DATE', nullable: true },
          { name: 'created_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_stories_project_status', 'idx_stories_sprint_id', 'idx_stories_assignee_id'],
      },
      {
        tableName: 'project_risks',
        description: 'Project risk register with 5x5 likelihood/impact scoring and mitigation owners.',
        rowCount: s.project_risks.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'risk_key', pgType: 'VARCHAR(32)', nullable: false },
          { name: 'title', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'category', pgType: 'VARCHAR(64)', nullable: false },
          { name: 'likelihood', pgType: 'SMALLINT', nullable: false },
          { name: 'impact', pgType: 'SMALLINT', nullable: false },
          { name: 'severity_score', pgType: 'SMALLINT', nullable: false },
          { name: 'mitigation_plan', pgType: 'TEXT', nullable: false },
          { name: 'owner_id', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'open'" },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_project_risks_project_id'],
      },
      {
        tableName: 'action_plans',
        description: 'Remediation action plans linked to ServiceNow CMDB/CSDM tables and project owners.',
        rowCount: s.action_plans.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'title', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'category', pgType: 'VARCHAR(64)', nullable: false },
          { name: 'priority', pgType: 'VARCHAR(24)', nullable: false },
          { name: 'owner_id', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'due_date', pgType: 'DATE', nullable: false },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'open'" },
          { name: 'csdm_table_ref', pgType: 'VARCHAR(128)', nullable: true },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_action_plans_project_status'],
      },
      {
        tableName: 'azure_environment_config',
        description: 'Azure Linux App Service, PostgreSQL Flexible Server and Microsoft Entra ID SSO settings.',
        rowCount: s.azure_environment_config.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'environment_name', pgType: 'VARCHAR(32)', nullable: false },
          { name: 'subscription_id', pgType: 'VARCHAR(64)', nullable: true },
          { name: 'resource_group', pgType: 'VARCHAR(128)', nullable: true },
          { name: 'app_service_name', pgType: 'VARCHAR(128)', nullable: true },
          { name: 'linux_runtime', pgType: 'VARCHAR(64)', nullable: false, defaultValue: "'NODE:22-lts'" },
          { name: 'region', pgType: 'VARCHAR(64)', nullable: false },
          { name: 'postgres_host', pgType: 'VARCHAR(255)', nullable: true },
          { name: 'postgres_port', pgType: 'INTEGER', nullable: false, defaultValue: '5432' },
          { name: 'postgres_db', pgType: 'VARCHAR(128)', nullable: false },
          { name: 'postgres_ssl_mode', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'require'" },
          { name: 'entra_tenant_id', pgType: 'VARCHAR(64)', nullable: true },
          { name: 'entra_client_id', pgType: 'VARCHAR(64)', nullable: true },
          { name: 'enforce_2fa', pgType: 'BOOLEAN', nullable: false, defaultValue: 'TRUE' },
          { name: 'allowed_domains', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'updated_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_azure_env_name'],
      },
      {
        tableName: 'audit_logs',
        description: 'Immutable governance & security audit trail for SSO sign-ins, RBAC approvals and SDLC mutations.',
        rowCount: s.audit_logs.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'actor_id', pgType: 'UUID', nullable: true, foreignKey: 'users(id)' },
          { name: 'actor_email', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'actor_role', pgType: 'VARCHAR(40)', nullable: false },
          { name: 'action', pgType: 'VARCHAR(100)', nullable: false },
          { name: 'entity_type', pgType: 'VARCHAR(64)', nullable: false },
          { name: 'entity_id', pgType: 'VARCHAR(128)', nullable: false },
          { name: 'details', pgType: 'JSONB', nullable: false, defaultValue: "'{}'::jsonb" },
          { name: 'ip_address', pgType: 'VARCHAR(64)', nullable: true },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_audit_logs_created_at', 'idx_audit_logs_actor_id'],
      },
      {
        tableName: 'cmdb_snapshots',
        description: 'Historical ServiceNow CMDB telemetry checkpoints captured per customer project.',
        rowCount: s.cmdb_snapshots.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'project_id', pgType: 'UUID', nullable: false, foreignKey: 'projects(id)' },
          { name: 'instance_url', pgType: 'TEXT', nullable: false },
          { name: 'total_cis', pgType: 'INTEGER', nullable: false, defaultValue: '0' },
          { name: 'total_relationships', pgType: 'INTEGER', nullable: false, defaultValue: '0' },
          { name: 'health_score', pgType: 'NUMERIC(5,2)', nullable: false, defaultValue: '0' },
          { name: 'captured_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'captured_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_cmdb_snapshots_project_id'],
      },
      {
        tableName: 'customer_table_exceptions',
        description: 'Customer-approved exceptions for missing/unavailable/ACL-restricted ServiceNow tables enabling dual Raw vs Exception-Adjusted KPI scoring.',
        rowCount: s.customer_table_exceptions.length,
        columns: [
          { name: 'id', pgType: 'UUID', nullable: false, primaryKey: true, defaultValue: 'gen_random_uuid()' },
          { name: 'customer_id', pgType: 'UUID', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'UUID', nullable: true, foreignKey: 'projects(id)' },
          { name: 'table_name', pgType: 'VARCHAR(128)', nullable: false },
          { name: 'reachability_status', pgType: 'VARCHAR(32)', nullable: false },
          { name: 'csdm_version', pgType: 'VARCHAR(16)', nullable: false, defaultValue: "'csdm5'" },
          { name: 'reason_category', pgType: 'VARCHAR(64)', nullable: false },
          { name: 'justification', pgType: 'TEXT', nullable: false },
          { name: 'affected_kpi_ids', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'pending'" },
          { name: 'requested_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'approved_by', pgType: 'UUID', nullable: true, foreignKey: 'users(id)' },
          { name: 'approved_at', pgType: 'TIMESTAMPTZ', nullable: true },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
          { name: 'updated_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_table_exceptions_customer', 'idx_table_exceptions_status'],
      },
      {
        tableName: 'customer_scenarios',
        description: 'Industry governance and end-to-end CMDB/CSDM service verification scenarios per customer.',
        rowCount: s.customer_scenarios.length,
        columns: [
          { name: 'id', pgType: 'VARCHAR(64)', nullable: false, primaryKey: true },
          { name: 'customer_id', pgType: 'UUID', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'UUID', nullable: true, foreignKey: 'projects(id)' },
          { name: 'scenario_code', pgType: 'VARCHAR(40)', nullable: false },
          { name: 'title', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'industry_domain', pgType: 'VARCHAR(120)', nullable: false },
          { name: 'csdm_focus', pgType: 'VARCHAR(255)', nullable: false },
          { name: 'target_stage', pgType: 'VARCHAR(16)', nullable: false },
          { name: 'description', pgType: 'TEXT', nullable: false },
          { name: 'expected_outcome', pgType: 'TEXT', nullable: false },
          { name: 'primary_service_name', pgType: 'VARCHAR(200)', nullable: false },
          { name: 'linked_tables', pgType: 'JSONB', nullable: false, defaultValue: "'[]'::jsonb" },
          { name: 'priority', pgType: 'VARCHAR(24)', nullable: false },
          { name: 'status', pgType: 'VARCHAR(24)', nullable: false, defaultValue: "'active'" },
          { name: 'created_by', pgType: 'UUID', nullable: false, foreignKey: 'users(id)' },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['idx_customer_scenarios_customer'],
      },
      {
        tableName: 'servicenow_instances',
        description: 'Registered ServiceNow instances per customer and project with tenant-bound sealed credentials.',
        rowCount: s.servicenow_instances?.length || 0,
        columns: [
          { name: 'id', pgType: 'TEXT', nullable: false, primaryKey: true },
          { name: 'tenant_id', pgType: 'TEXT', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'TEXT', nullable: true, foreignKey: 'projects(id)' },
          { name: 'doc', pgType: 'JSONB', nullable: false },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['servicenow_instances_tenant_idx'],
      },
      {
        tableName: 'discovered_schema_registry',
        description: 'Dynamic catalog of discovered CMDB, Foundation and Custom (u_*) tables and columns with PII flags.',
        rowCount: s.discovered_schema_registry?.length || 0,
        columns: [
          { name: 'id', pgType: 'TEXT', nullable: false, primaryKey: true },
          { name: 'tenant_id', pgType: 'TEXT', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'TEXT', nullable: true, foreignKey: 'projects(id)' },
          { name: 'instance_id', pgType: 'TEXT', nullable: false },
          { name: 'table_name', pgType: 'TEXT', nullable: false },
          { name: 'doc', pgType: 'JSONB', nullable: false },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['discovered_schema_registry_lookup_idx'],
      },
      {
        tableName: 'schema_telemetry_profiles',
        description: 'Compact JSONB fill rates and aggregate telemetry profiles per scan and discovered table.',
        rowCount: s.schema_telemetry_profiles?.length || 0,
        columns: [
          { name: 'id', pgType: 'TEXT', nullable: false, primaryKey: true },
          { name: 'tenant_id', pgType: 'TEXT', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'TEXT', nullable: true, foreignKey: 'projects(id)' },
          { name: 'instance_id', pgType: 'TEXT', nullable: false },
          { name: 'table_name', pgType: 'TEXT', nullable: false },
          { name: 'doc', pgType: 'JSONB', nullable: false },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['schema_telemetry_profiles_lookup_idx'],
      },
      {
        tableName: 'policy_enforcement_logs',
        description: 'Append-only audit trail of recommended ServiceNow CMDB policy auto-enablement checks and updates.',
        rowCount: s.policy_enforcement_logs?.length || 0,
        columns: [
          { name: 'id', pgType: 'TEXT', nullable: false, primaryKey: true },
          { name: 'tenant_id', pgType: 'TEXT', nullable: false, foreignKey: 'customers(id)' },
          { name: 'project_id', pgType: 'TEXT', nullable: true, foreignKey: 'projects(id)' },
          { name: 'instance_id', pgType: 'TEXT', nullable: false },
          { name: 'doc', pgType: 'JSONB', nullable: false },
          { name: 'created_at', pgType: 'TIMESTAMPTZ', nullable: false, defaultValue: 'NOW()' },
        ],
        indexes: ['policy_enforcement_logs_lookup_idx'],
      },
    ];
  }

  public generatePostgresSchemaSql(): string {
    return `-- ============================================================================
-- CSDM 5.0 & CMDB Enterprise Governance Platform
-- Canonical PostgreSQL 16 Schema DDL (Azure Database for PostgreSQL Flexible Server)
-- Generated: ${nowIso()}
-- Schema Version: ${this.getState().schemaVersion}
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Custom Enum Types
DO $$ BEGIN
  CREATE TYPE enterprise_role_enum AS ENUM ('admin', 'project_manager', 'cmdb_consultant', 'viewer');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE user_status_enum AS ENUM ('pending', 'approved', 'suspended', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 1. Users (Microsoft Entra ID SSO + TOTP 2FA + RBAC)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(200) NOT NULL,
  job_title VARCHAR(160),
  department VARCHAR(160),
  azure_oid VARCHAR(128) UNIQUE,
  role enterprise_role_enum NOT NULL DEFAULT 'viewer',
  status user_status_enum NOT NULL DEFAULT 'pending',
  totp_secret_encrypted TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  password_hash TEXT,
  mfa_verified_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

-- 2. Access Requests (Admin Approval Queue)
CREATE TABLE IF NOT EXISTS access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL,
  full_name VARCHAR(200) NOT NULL,
  department VARCHAR(160),
  job_title VARCHAR(160),
  requested_role enterprise_role_enum NOT NULL DEFAULT 'viewer',
  business_justification TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests (status);

-- 3. Customers / Organizations
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  industry VARCHAR(120) NOT NULL,
  region VARCHAR(120) NOT NULL,
  tier VARCHAR(40) NOT NULL CHECK (tier IN ('Enterprise', 'Strategic', 'Mid-Market')),
  primary_contact_name VARCHAR(160),
  primary_contact_email VARCHAR(255),
  servicenow_instance_url TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'onboarding', 'archived')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customers_code ON customers (code);
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers (status);

-- 4. Projects
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  methodology VARCHAR(24) NOT NULL DEFAULT 'Scrum' CHECK (methodology IN ('Scrum', 'Kanban', 'Hybrid')),
  status VARCHAR(32) NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'active', 'on_hold', 'completed')),
  target_csdm_stage VARCHAR(16) NOT NULL DEFAULT 'Walk' CHECK (target_csdm_stage IN ('Crawl', 'Walk', 'Run', 'Fly')),
  health VARCHAR(16) NOT NULL DEFAULT 'green' CHECK (health IN ('green', 'amber', 'red')),
  start_date DATE NOT NULL,
  target_end_date DATE NOT NULL,
  budget_usd NUMERIC(14,2) NOT NULL DEFAULT 0,
  manager_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_projects_customer_id ON projects (customer_id);
CREATE INDEX IF NOT EXISTS idx_projects_manager_id ON projects (manager_id);

-- 5. Project Team Members & Scoped Project RBAC
CREATE TABLE IF NOT EXISTS project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_role VARCHAR(40) NOT NULL CHECK (project_role IN ('project_manager', 'cmdb_consultant', 'architect', 'viewer')),
  assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_members_project_user UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON project_members (user_id);

-- 6. Project Charters
CREATE TABLE IF NOT EXISTS project_charters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  executive_summary TEXT NOT NULL,
  business_case TEXT NOT NULL,
  objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
  in_scope JSONB NOT NULL DEFAULT '[]'::jsonb,
  out_of_scope JSONB NOT NULL DEFAULT '[]'::jsonb,
  success_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  sponsor_name VARCHAR(200) NOT NULL,
  signoff_status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (signoff_status IN ('draft', 'in_review', 'approved')),
  signed_off_at TIMESTAMPTZ,
  updated_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_charters_project_id ON project_charters (project_id);

-- 7. Project Milestones & Phase Timeline
CREATE TABLE IF NOT EXISTS project_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_number SMALLINT NOT NULL CHECK (phase_number BETWEEN 1 AND 4),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  start_date DATE NOT NULL,
  due_date DATE NOT NULL,
  progress_pct SMALLINT NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  status VARCHAR(32) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed', 'at_risk')),
  deliverables_summary TEXT
);
CREATE INDEX IF NOT EXISTS idx_milestones_project_phase ON project_milestones (project_id, phase_number);

-- 8. Sprints (Scrum & Agile Cycles)
CREATE TABLE IF NOT EXISTS sprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  goal TEXT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed')),
  velocity_target INTEGER NOT NULL DEFAULT 25,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sprints_project_id ON sprints (project_id);

-- 9. SDLC Stories, Tasks, Bugs & Kanban Items
CREATE TABLE IF NOT EXISTS stories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sprint_id UUID REFERENCES sprints(id) ON DELETE SET NULL,
  epic VARCHAR(160),
  story_key VARCHAR(32) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  type VARCHAR(24) NOT NULL DEFAULT 'story' CHECK (type IN ('story', 'task', 'bug', 'spike', 'deliverable')),
  status VARCHAR(24) NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
  priority VARCHAR(24) NOT NULL DEFAULT 'medium' CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  story_points SMALLINT NOT NULL DEFAULT 3,
  assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acceptance_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  csdm_domain VARCHAR(64),
  due_date DATE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stories_project_status ON stories (project_id, status);
CREATE INDEX IF NOT EXISTS idx_stories_sprint_id ON stories (sprint_id);
CREATE INDEX IF NOT EXISTS idx_stories_assignee_id ON stories (assignee_id);

-- 10. Project Risks Register
CREATE TABLE IF NOT EXISTS project_risks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  risk_key VARCHAR(32) NOT NULL,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(64) NOT NULL,
  likelihood SMALLINT NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  impact SMALLINT NOT NULL CHECK (impact BETWEEN 1 AND 5),
  severity_score SMALLINT NOT NULL,
  mitigation_plan TEXT NOT NULL,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'mitigating', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_risks_project_id ON project_risks (project_id);

-- 11. Action Plans
CREATE TABLE IF NOT EXISTS action_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(64) NOT NULL,
  priority VARCHAR(24) NOT NULL,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  due_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed')),
  csdm_table_ref VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_action_plans_project_status ON action_plans (project_id, status);

-- 12. Azure Environment Configuration
CREATE TABLE IF NOT EXISTS azure_environment_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_name VARCHAR(32) NOT NULL,
  subscription_id VARCHAR(64),
  resource_group VARCHAR(128),
  app_service_name VARCHAR(128),
  linux_runtime VARCHAR(64) NOT NULL DEFAULT 'NODE:22-lts',
  region VARCHAR(64) NOT NULL,
  postgres_host VARCHAR(255),
  postgres_port INTEGER NOT NULL DEFAULT 5432,
  postgres_db VARCHAR(128) NOT NULL,
  postgres_ssl_mode VARCHAR(24) NOT NULL DEFAULT 'require',
  entra_tenant_id VARCHAR(64),
  entra_client_id VARCHAR(64),
  enforce_2fa BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_azure_env_name ON azure_environment_config (environment_name);

-- 13. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(255) NOT NULL,
  actor_role VARCHAR(40) NOT NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(128) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON audit_logs (actor_id);

-- 14. CMDB Telemetry Snapshots
CREATE TABLE IF NOT EXISTS cmdb_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instance_url TEXT NOT NULL,
  total_cis INTEGER NOT NULL DEFAULT 0,
  total_relationships INTEGER NOT NULL DEFAULT 0,
  health_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  captured_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cmdb_snapshots_project_id ON cmdb_snapshots (project_id);

-- 15. Customer Table Exceptions (CSDM 4/5 Missing Table Governance)
CREATE TABLE IF NOT EXISTS customer_table_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  table_name VARCHAR(128) NOT NULL,
  reachability_status VARCHAR(32) NOT NULL CHECK (reachability_status IN ('reachable_empty', 'acl_restricted', 'table_unavailable', 'error')),
  csdm_version VARCHAR(16) NOT NULL DEFAULT 'csdm5' CHECK (csdm_version IN ('csdm4', 'csdm5', 'both')),
  reason_category VARCHAR(64) NOT NULL,
  justification TEXT NOT NULL,
  affected_kpi_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_table_exceptions_customer ON customer_table_exceptions (customer_id, table_name);
CREATE INDEX IF NOT EXISTS idx_table_exceptions_status ON customer_table_exceptions (status);

-- 16. Customer Governance & Operational Scenarios
CREATE TABLE IF NOT EXISTS customer_scenarios (
  id VARCHAR(64) PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  scenario_code VARCHAR(40) NOT NULL,
  title VARCHAR(255) NOT NULL,
  industry_domain VARCHAR(120) NOT NULL,
  csdm_focus VARCHAR(255) NOT NULL,
  target_stage VARCHAR(16) NOT NULL CHECK (target_stage IN ('Crawl', 'Walk', 'Run', 'Fly')),
  description TEXT NOT NULL,
  expected_outcome TEXT NOT NULL,
  primary_service_name VARCHAR(200) NOT NULL,
  linked_tables JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority VARCHAR(24) NOT NULL DEFAULT 'high',
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('planned', 'active', 'validated')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_scenarios_customer ON customer_scenarios (customer_id);

-- Automatic updated_at Trigger Function
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Multi-Instance, Daily/Weekly/Monthly KPI Trends, Workflows, Debates & Compliance (Migration 007)
CREATE TABLE IF NOT EXISTS servicenow_instances (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  instance_host TEXT NOT NULL,
  release_family TEXT NOT NULL DEFAULT 'Unknown',
  csdm_version TEXT NOT NULL DEFAULT 'csdm5',
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scan_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  instance_id TEXT NOT NULL REFERENCES servicenow_instances(id) ON DELETE CASCADE,
  scan_mode TEXT NOT NULL,
  assessment_mode BOOLEAN NOT NULL DEFAULT FALSE,
  evidence_digest TEXT,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kpi_snapshots (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  instance_id TEXT NOT NULL REFERENCES servicenow_instances(id) ON DELETE CASCADE,
  scan_run_id TEXT NOT NULL REFERENCES scan_runs(id) ON DELETE CASCADE,
  kpi_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  kind TEXT NOT NULL,
  score_value DOUBLE PRECISION,
  period_day TEXT NOT NULL,
  period_week TEXT NOT NULL,
  period_month TEXT NOT NULL,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gap_findings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  instance_id TEXT NOT NULL REFERENCES servicenow_instances(id) ON DELETE CASCADE,
  scan_run_id TEXT NOT NULL REFERENCES scan_runs(id) ON DELETE CASCADE,
  gap_code TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS remediation_workflows (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  instance_id TEXT NOT NULL REFERENCES servicenow_instances(id) ON DELETE CASCADE,
  gap_finding_id TEXT NULL REFERENCES gap_findings(id) ON DELETE SET NULL,
  workflow_type TEXT NOT NULL,
  target_system TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_debate_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
  model_id TEXT NOT NULL,
  debate_mode TEXT NOT NULL,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_human_decisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  debate_session_id TEXT NOT NULL REFERENCES ai_debate_sessions(id) ON DELETE CASCADE,
  decision TEXT NOT NULL,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gdpr_retention_policies (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS learning_best_practices (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_instance_scopes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instance_id TEXT NOT NULL,
  preferred_mode TEXT NOT NULL DEFAULT 'stateless_zero_copy',
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scan_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instance_id TEXT NOT NULL,
  job_type TEXT NOT NULL DEFAULT 'cached_scan',
  status TEXT NOT NULL DEFAULT 'queued',
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scoped_topology_cache (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instance_id TEXT NOT NULL,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'customers', 'projects', 'project_charters', 'stories', 'azure_environment_config', 'customer_table_exceptions']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I;', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at();', t, t);
  END LOOP;
END $$;

COMMIT;
`;
  }

  private sqlLiteral(val: unknown): string {
    if (val === null || val === undefined) return 'NULL';
    if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
    if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
    if (typeof val === 'object') {
      const jsonStr = JSON.stringify(val).replace(/'/g, "''");
      return `'${jsonStr}'::jsonb`;
    }
    return `'${String(val).replace(/'/g, "''")}'`;
  }

  public generatePostgresDataDumpSql(): string {
    const s = this.getState();
    const lines: string[] = [
      '-- ============================================================================',
      '-- CSDM 5.0 & CMDB Enterprise Governance Platform',
      '-- PostgreSQL 16 Data Migration Dump (Idempotent ON CONFLICT DO NOTHING)',
      `-- Generated: ${nowIso()}`,
      '-- Note: TOTP secrets & password hashes are omitted from plain SQL exports;',
      '-- users re-enroll or authenticate via Microsoft Entra ID SSO on Azure.',
      '-- ============================================================================',
      '',
      'BEGIN;',
      '',
    ];

    lines.push('-- 1. users');
    for (const u of s.users) {
      lines.push(
        `INSERT INTO users (id, email, full_name, job_title, department, azure_oid, role, status, totp_enabled, mfa_verified_at, last_login_at, created_at, updated_at) VALUES (${[
          u.id,
          u.email,
          u.fullName,
          u.jobTitle,
          u.department,
          u.azureOid,
          u.role,
          u.status,
          u.totpEnabled,
          u.mfaVerifiedAt,
          u.lastLoginAt,
          u.createdAt,
          u.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 2. access_requests');
    for (const r of s.access_requests) {
      lines.push(
        `INSERT INTO access_requests (id, email, full_name, department, job_title, requested_role, business_justification, status, reviewed_by, reviewed_at, created_at) VALUES (${[
          r.id,
          r.email,
          r.fullName,
          r.department,
          r.jobTitle,
          r.requestedRole,
          r.businessJustification,
          r.status,
          r.reviewedBy,
          r.reviewedAt,
          r.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 3. customers');
    for (const c of s.customers) {
      lines.push(
        `INSERT INTO customers (id, code, name, industry, region, tier, primary_contact_name, primary_contact_email, servicenow_instance_url, status, created_by, created_at, updated_at) VALUES (${[
          c.id,
          c.code,
          c.name,
          c.industry,
          c.region,
          c.tier,
          c.primaryContactName,
          c.primaryContactEmail,
          c.servicenowInstanceUrl,
          c.status,
          c.createdBy,
          c.createdAt,
          c.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 4. projects');
    for (const p of s.projects) {
      lines.push(
        `INSERT INTO projects (id, customer_id, code, name, description, methodology, status, target_csdm_stage, health, start_date, target_end_date, budget_usd, manager_id, created_by, created_at, updated_at) VALUES (${[
          p.id,
          p.customerId,
          p.code,
          p.name,
          p.description,
          p.methodology,
          p.status,
          p.targetCsdmStage,
          p.health,
          p.startDate,
          p.targetEndDate,
          p.budgetUsd,
          p.managerId,
          p.createdBy,
          p.createdAt,
          p.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 5. project_members');
    for (const m of s.project_members) {
      lines.push(
        `INSERT INTO project_members (id, project_id, user_id, project_role, assigned_by, assigned_at) VALUES (${[
          m.id,
          m.projectId,
          m.userId,
          m.projectRole,
          m.assignedBy,
          m.assignedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (project_id, user_id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 6. project_charters');
    for (const ch of s.project_charters) {
      lines.push(
        `INSERT INTO project_charters (id, project_id, executive_summary, business_case, objectives, in_scope, out_of_scope, success_criteria, sponsor_name, signoff_status, signed_off_at, updated_by, updated_at) VALUES (${[
          ch.id,
          ch.projectId,
          ch.executiveSummary,
          ch.businessCase,
          ch.objectives,
          ch.inScope,
          ch.outOfScope,
          ch.successCriteria,
          ch.sponsorName,
          ch.signoffStatus,
          ch.signedOffAt,
          ch.updatedBy,
          ch.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (project_id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 7. project_milestones');
    for (const ms of s.project_milestones) {
      lines.push(
        `INSERT INTO project_milestones (id, project_id, phase_number, title, description, owner_id, start_date, due_date, progress_pct, status, deliverables_summary) VALUES (${[
          ms.id,
          ms.projectId,
          ms.phaseNumber,
          ms.title,
          ms.description,
          ms.ownerId,
          ms.startDate,
          ms.dueDate,
          ms.progressPct,
          ms.status,
          ms.deliverablesSummary,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 8. sprints');
    for (const sp of s.sprints) {
      lines.push(
        `INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, velocity_target, created_at) VALUES (${[
          sp.id,
          sp.projectId,
          sp.name,
          sp.goal,
          sp.startDate,
          sp.endDate,
          sp.status,
          sp.velocityTarget,
          sp.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 9. stories');
    for (const st of s.stories) {
      lines.push(
        `INSERT INTO stories (id, project_id, sprint_id, epic, story_key, title, description, type, status, priority, story_points, assignee_id, acceptance_criteria, csdm_domain, due_date, created_by, created_at, updated_at) VALUES (${[
          st.id,
          st.projectId,
          st.sprintId,
          st.epic,
          st.storyKey,
          st.title,
          st.description,
          st.type,
          st.status,
          st.priority,
          st.storyPoints,
          st.assigneeId,
          st.acceptanceCriteria,
          st.csdmDomain,
          st.dueDate,
          st.createdBy,
          st.createdAt,
          st.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 10. project_risks');
    for (const rk of s.project_risks) {
      lines.push(
        `INSERT INTO project_risks (id, project_id, risk_key, title, category, likelihood, impact, severity_score, mitigation_plan, owner_id, status, created_at) VALUES (${[
          rk.id,
          rk.projectId,
          rk.riskKey,
          rk.title,
          rk.category,
          rk.likelihood,
          rk.impact,
          rk.severityScore,
          rk.mitigationPlan,
          rk.ownerId,
          rk.status,
          rk.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 11. action_plans');
    for (const ap of s.action_plans) {
      lines.push(
        `INSERT INTO action_plans (id, project_id, title, category, priority, owner_id, due_date, status, csdm_table_ref, created_at) VALUES (${[
          ap.id,
          ap.projectId,
          ap.title,
          ap.category,
          ap.priority,
          ap.ownerId,
          ap.dueDate,
          ap.status,
          ap.csdmTableRef,
          ap.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 12. azure_environment_config');
    for (const az of s.azure_environment_config) {
      lines.push(
        `INSERT INTO azure_environment_config (id, environment_name, subscription_id, resource_group, app_service_name, linux_runtime, region, postgres_host, postgres_port, postgres_db, postgres_ssl_mode, entra_tenant_id, entra_client_id, enforce_2fa, allowed_domains, updated_by, updated_at) VALUES (${[
          az.id,
          az.environmentName,
          az.subscriptionId,
          az.resourceGroup,
          az.appServiceName,
          az.linuxRuntime,
          az.region,
          az.postgresHost,
          az.postgresPort,
          az.postgresDb,
          az.postgresSslMode,
          az.entraTenantId,
          az.entraClientId,
          az.enforce2fa,
          az.allowedDomains,
          az.updatedBy,
          az.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 13. audit_logs');
    for (const al of s.audit_logs.slice(0, 200)) {
      lines.push(
        `INSERT INTO audit_logs (id, actor_id, actor_email, actor_role, action, entity_type, entity_id, details, ip_address, created_at) VALUES (${[
          al.id,
          al.actorId,
          al.actorEmail,
          al.actorRole,
          al.action,
          al.entityType,
          al.entityId,
          al.details,
          al.ipAddress,
          al.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 14. cmdb_snapshots');
    for (const snap of s.cmdb_snapshots) {
      lines.push(
        `INSERT INTO cmdb_snapshots (id, project_id, instance_url, total_cis, total_relationships, health_score, captured_by, captured_at) VALUES (${[
          snap.id,
          snap.projectId,
          snap.instanceUrl,
          snap.totalCis,
          snap.totalRelationships,
          snap.healthScore,
          snap.capturedBy,
          snap.capturedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 15. customer_table_exceptions');
    for (const ex of s.customer_table_exceptions) {
      lines.push(
        `INSERT INTO customer_table_exceptions (id, customer_id, project_id, table_name, reachability_status, csdm_version, reason_category, justification, affected_kpi_ids, status, requested_by, approved_by, approved_at, created_at, updated_at) VALUES (${[
          ex.id,
          ex.customerId,
          ex.projectId,
          ex.tableName,
          ex.reachabilityStatus,
          ex.csdmVersion,
          ex.reasonCategory,
          ex.justification,
          ex.affectedKpiIds,
          ex.status,
          ex.requestedBy,
          ex.approvedBy,
          ex.approvedAt,
          ex.createdAt,
          ex.updatedAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\n-- 16. customer_scenarios');
    for (const sc of s.customer_scenarios) {
      lines.push(
        `INSERT INTO customer_scenarios (id, customer_id, project_id, scenario_code, title, industry_domain, csdm_focus, target_stage, description, expected_outcome, primary_service_name, linked_tables, priority, status, created_by, created_at) VALUES (${[
          sc.id,
          sc.customerId,
          sc.projectId,
          sc.scenarioCode,
          sc.title,
          sc.industryDomain,
          sc.csdmFocus,
          sc.targetStage,
          sc.description,
          sc.expectedOutcome,
          sc.primaryServiceName,
          sc.linkedTables,
          sc.priority,
          sc.status,
          sc.createdBy,
          sc.createdAt,
        ]
          .map((v) => this.sqlLiteral(v))
          .join(', ')}) ON CONFLICT (id) DO NOTHING;`,
      );
    }

    lines.push('\nCOMMIT;\n');
    return lines.join('\n');
  }

  public generateAzureMigrationRunbook(): string {
    const az = this.getState().azure_environment_config[0];
    return `# Azure Linux App Service & Azure Database for PostgreSQL 16 Migration Runbook

Generated: ${nowIso()}
Target Resource Group: \`${az?.resourceGroup || 'rg-csdm-governance-prod'}\`
Target App Service (Linux): \`${az?.appServiceName || 'app-csdm-cmdb-enterprise-linux'}\` (\`${az?.linuxRuntime || 'NODE:22-lts'}\`)
Target PostgreSQL Host: \`${az?.postgresHost || 'psql-csdm-governance-prod.postgres.database.azure.com'}\`
Target Database: \`${az?.postgresDb || 'csdm_enterprise_db'}\`

---

## Step 1: Provision Azure Resource Group & PostgreSQL 16 Flexible Server

\`\`\`bash
az login
az account set --subscription "${az?.subscriptionId || '<YOUR_SUBSCRIPTION_ID>'}"

# 1. Create Resource Group
az group create \\
  --name "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --location "${az?.region || 'westeurope'}"

# 2. Provision Azure Database for PostgreSQL 16 Flexible Server
az postgres flexible-server create \\
  --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --name "${(az?.postgresHost || 'psql-csdm-governance-prod').split('.')[0]}" \\
  --location "${az?.region || 'westeurope'}" \\
  --admin-user csdmadmin \\
  --admin-password "<STRONG_KEYVAULT_PASSWORD>" \\
  --sku-name Standard_D2ds_v4 \\
  --tier GeneralPurpose \\
  --version 16 \\
  --storage-size 64 \\
  --high-availability ZoneRedundant

# 3. Create Target Database
az postgres flexible-server db create \\
  --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --server-name "${(az?.postgresHost || 'psql-csdm-governance-prod').split('.')[0]}" \\
  --database-name "${az?.postgresDb || 'csdm_enterprise_db'}"
\`\`\`

---

## Step 2: Apply Downloaded PostgreSQL 16 Schema & Data Exports

Download \`01_schema_postgres16.sql\` and \`02_data_dump_postgres16.sql\` from **Admin > Data Import / Export**, then execute:

\`\`\`bash
export DATABASE_URL="postgresql://csdmadmin:<STRONG_KEYVAULT_PASSWORD>@${az?.postgresHost || 'psql-csdm-governance-prod.postgres.database.azure.com'}:${az?.postgresPort || 5432}/${az?.postgresDb || 'csdm_enterprise_db'}?sslmode=${az?.postgresSslMode || 'require'}"

# Apply normalized 14-table DDL, constraints, indexes and triggers
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 01_schema_postgres16.sql

# Import existing customers, projects, charters, sprints, stories, risks & audit logs
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 02_data_dump_postgres16.sql

# Verify migrated row counts across all 14 tables
psql "$DATABASE_URL" -c "SELECT relname AS table_name, n_live_tup AS row_count FROM pg_stat_user_tables ORDER BY relname;"
\`\`\`

---

## Step 3: Register Microsoft Entra ID (Azure AD) SSO App & Conditional Access 2FA

1. Open **Microsoft Entra ID > App registrations > New registration**.
2. Set Redirect URI (Web): \`https://${az?.appServiceName || 'app-csdm-cmdb-enterprise-linux'}.azurewebsites.net/api/v1/auth/microsoft/callback\`.
3. Under **Certificates & secrets**, create a client secret and store it in **Azure Key Vault**.
4. Under **Conditional Access**, enforce **Require multifactor authentication (Microsoft Authenticator / FIDO2)** for this Enterprise Application.
5. Assign security groups to RBAC roles or approve new users directly inside **Admin > User Management**.

---

## Step 4: Deploy Linux App Service (Node 22 LTS)

\`\`\`bash
# Create Linux App Service Plan (PremiumV3 recommended for enterprise)
az appservice plan create \\
  --name "asp-csdm-governance-linux" \\
  --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --is-linux \\
  --sku P1v3

# Create Web App on Linux
az webapp create \\
  --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --plan "asp-csdm-governance-linux" \\
  --name "${az?.appServiceName || 'app-csdm-cmdb-enterprise-linux'}" \\
  --runtime "${az?.linuxRuntime || 'NODE:22-lts'}"

# Configure Production App Settings (reference Azure Key Vault secrets in prod)
az webapp config appsettings set \\
  --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}" \\
  --name "${az?.appServiceName || 'app-csdm-cmdb-enterprise-linux'}" \\
  --settings \\
    NODE_ENV="production" \\
    PORT="3000" \\
    WEBSITES_PORT="3000" \\
    DATABASE_URL="$DATABASE_URL" \\
    AZURE_AD_TENANT_ID="${az?.entraTenantId || '<ENTRA_TENANT_ID>'}" \\
    AZURE_AD_CLIENT_ID="${az?.entraClientId || '<ENTRA_CLIENT_ID>'}" \\
    AZURE_AD_CLIENT_SECRET="@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/entra-client-secret)" \\
    SESSION_SECRET="@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/session-secret)" \\
    GEMINI_API_KEY="@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/gemini-api-key)"

# Build & Deploy Package
npm ci
npm run build
az webapp up --name "${az?.appServiceName || 'app-csdm-cmdb-enterprise-linux'}" --resource-group "${az?.resourceGroup || 'rg-csdm-governance-prod-weu'}"
\`\`\`

---

## Step 5: Post-Migration Verification Checklist

- [ ] Confirm TLS 1.3 HTTPS enforcement and HSTS enabled on Azure App Service
- [ ] Verify Microsoft Entra ID SSO redirect & 2FA prompt succeed for Admin account
- [ ] Confirm PostgreSQL Private Endpoint / VNet integration blocks public internet access
- [ ] Verify automated daily pg_dump / point-in-time recovery (PITR) backups (35-day retention)
- [ ] Connect Customer ServiceNow instances via OAuth 2.0 Client Credentials and run initial CMDB Scan
`;
  }
}

export const enterpriseDb = new EnterpriseRelationalStore();
