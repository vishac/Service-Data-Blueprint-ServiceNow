import express, { type Request, type Response, type NextFunction } from 'express';
import { enterpriseDb } from './database.ts';
import { requireAuth, requirePermission, type AuthenticatedRequest } from './enterpriseRoutes.ts';

/**
 * Admin control over everything this app writes to ServiceNow.
 *
 * - `writesEnabled` is the master switch. Off = no request that creates, updates or deletes
 *   ServiceNow data leaves this server, whatever route or code path asks for it.
 * - CI and CI-relationship writes always go through the Identification and Reconciliation
 *   Engine (POST /api/now/identifyreconcile), never straight into cmdb_ci tables.
 * - `nonCmdbTableWrites` covers records IRE cannot take (users, groups, companies, incidents,
 *   knowledge, svc_ci_assoc ...). Those can only be written with the Table API; an admin can
 *   switch them off and keep IRE-only writes.
 *
 * - `assessmentMode` locks the workspace for an independent assessment: every write and every
 *   provisioning route is refused (dry runs and IRE queries included) and writes cannot be
 *   switched back on while it is on. An admin can turn it ON and OFF in the app (OFF needs a
 *   reason); an operator can do the same with `npm run assessment-mode`. Every change is audited
 *   and kept in `assessmentModeHistory` and the evidence pack is INCOMPLETE unless the mode was
 *   on for the whole scan. CI_COMPASS_ASSESSMENT_MODE=true forces it on for the whole deployment
 *   and then nothing in the app can clear it.
 *
 * Settings are per tenant. The app has one tenant today ("default"); resolveTenantId is the single
 * place to change once sign-in carries a tenant id.
 */
export interface ServiceNowWriteSettings {
  tenantId: string;
  writesEnabled: boolean;
  writeMode: 'ire';
  nonCmdbTableWrites: boolean;
  /** sysparm_data_source for IRE: must be a choice value of cmdb_ci.discovery_source on the instance. */
  ireDataSource: string;
  /** Assessment workspace: writes and provisioning locked off. */
  assessmentMode: boolean;
  /** Where assessment mode comes from: the deployment (env) or a workspace setting. Computed. */
  assessmentModeSource: 'env' | 'setting' | null;
  assessmentModeSince: string | null;
  /** Every switch of the workspace setting, oldest first (last ASSESSMENT_HISTORY_MAX kept). */
  assessmentModeHistory?: AssessmentModeEvent[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AssessmentModeEvent {
  on: boolean;
  at: string;
  by: string;
  reason?: string;
}

export const ASSESSMENT_HISTORY_MAX = 200;
export const ASSESSMENT_OFF_REASON_MIN = 10;

export type ServiceNowWriteSettingsPatch = Partial<
  Pick<ServiceNowWriteSettings, 'writesEnabled' | 'nonCmdbTableWrites' | 'ireDataSource' | 'assessmentMode'>
>;

export const ASSESSMENT_MODE_ENV = 'CI_COMPASS_ASSESSMENT_MODE';

export function assessmentModeForcedByEnv(): boolean {
  return /^(1|true|yes|on)$/i.test(String(process.env[ASSESSMENT_MODE_ENV] || '').trim());
}

/**
 * The effective settings. In assessment mode writes are off whatever is stored, so a stale stored
 * `writesEnabled: true` (or a store that forgot to apply it) can never re-open writes.
 */
export function applyAssessmentMode(s: ServiceNowWriteSettings): ServiceNowWriteSettings {
  const env = assessmentModeForcedByEnv();
  const on = env || s.assessmentMode === true;
  if (!on) return { ...s, assessmentMode: false, assessmentModeSource: null };
  return {
    ...s,
    assessmentMode: true,
    assessmentModeSource: env ? 'env' : 'setting',
    writesEnabled: false,
    nonCmdbTableWrites: false,
  };
}

/** Storage seam: swap the implementation for PostgreSQL without touching callers. */
export interface ServiceNowWriteSettingsStore {
  get(tenantId: string): Promise<ServiceNowWriteSettings>;
  update(tenantId: string, patch: ServiceNowWriteSettingsPatch, actorId: string, reason?: string): Promise<ServiceNowWriteSettings>;
}

export const DEFAULT_TENANT_ID = 'default';

export function defaultWriteSettings(tenantId: string): ServiceNowWriteSettings {
  return {
    tenantId,
    writesEnabled: true,
    writeMode: 'ire',
    nonCmdbTableWrites: true,
    ireDataSource: (process.env.SERVICENOW_IRE_DATA_SOURCE || '').trim() || 'ServiceNow',
    assessmentMode: false,
    assessmentModeSource: null,
    assessmentModeSince: null,
    updatedAt: null,
    updatedBy: null,
  };
}

export function resolveTenantId(_req: Request): string {
  return DEFAULT_TENANT_ID;
}

const DATA_SOURCE_PATTERN = /^[A-Za-z0-9 _.\-]{1,40}$/;

/** Validates an admin patch. Returns an error message, or null when valid. */
export function validateWriteSettingsPatch(body: unknown): { patch?: ServiceNowWriteSettingsPatch; reason?: string; error?: string } {
  if (!body || typeof body !== 'object') return { error: 'Body must be a JSON object.' };
  const b = body as Record<string, unknown>;
  const patch: ServiceNowWriteSettingsPatch = {};
  const allowed = new Set(['writesEnabled', 'nonCmdbTableWrites', 'ireDataSource', 'assessmentMode', 'reason']);
  for (const k of Object.keys(b)) {
    if (!allowed.has(k)) return { error: `Unknown setting: ${k}` };
  }
  if (b.writesEnabled !== undefined) {
    if (typeof b.writesEnabled !== 'boolean') return { error: 'writesEnabled must be true or false.' };
    patch.writesEnabled = b.writesEnabled;
  }
  if (b.nonCmdbTableWrites !== undefined) {
    if (typeof b.nonCmdbTableWrites !== 'boolean') return { error: 'nonCmdbTableWrites must be true or false.' };
    patch.nonCmdbTableWrites = b.nonCmdbTableWrites;
  }
  if (b.ireDataSource !== undefined) {
    if (typeof b.ireDataSource !== 'string' || !DATA_SOURCE_PATTERN.test(b.ireDataSource.trim())) {
      return { error: 'ireDataSource must be 1-40 letters, digits, spaces, dot, dash or underscore.' };
    }
    patch.ireDataSource = b.ireDataSource.trim();
  }
  if (b.assessmentMode !== undefined) {
    if (typeof b.assessmentMode !== 'boolean') return { error: 'assessmentMode must be true or false.' };
    patch.assessmentMode = b.assessmentMode;
  }
  let reason: string | undefined;
  if (b.reason !== undefined) {
    if (typeof b.reason !== 'string' || b.reason.trim().length > 500) return { error: 'reason must be text of at most 500 characters.' };
    reason = b.reason.trim() || undefined;
  }
  if (Object.keys(patch).length === 0) return { error: 'No setting to change.' };
  return { patch, reason };
}

/**
 * Store on the app's own storage: the JSON file, or PostgreSQL (table servicenow_write_settings,
 * migration 002) when DATABASE_URL is set. Updates go through the request's snapshot like every
 * other record. On PostgreSQL, reads query the table directly instead of the request snapshot,
 * so a provisioning run sees an admin's switch-off made after the run started.
 */
export class EnterpriseDbWriteSettingsStore implements ServiceNowWriteSettingsStore {
  async get(tenantId: string): Promise<ServiceNowWriteSettings> {
    const pg = enterpriseDb.pgStore();
    let row: Partial<ServiceNowWriteSettings> | undefined;
    if (pg) {
      const r = await pg.pool.query('SELECT doc FROM servicenow_write_settings WHERE id = $1', [tenantId]);
      row = r.rows[0]?.doc;
    } else {
      row = (enterpriseDb.getState().servicenow_write_settings || []).find((r) => r.tenantId === tenantId);
    }
    return applyAssessmentMode({ ...defaultWriteSettings(tenantId), ...(row || {}), tenantId, writeMode: 'ire' });
  }

  async update(tenantId: string, patch: ServiceNowWriteSettingsPatch, actorId: string, reason?: string): Promise<ServiceNowWriteSettings> {
    const state = enterpriseDb.getState();
    const rows = (state.servicenow_write_settings ||= []);
    const current = await this.get(tenantId);
    const next: ServiceNowWriteSettings = withAssessmentStamp(current, patch, actorId, reason);
    const idx = rows.findIndex((r) => r.tenantId === tenantId);
    if (idx >= 0) rows[idx] = next;
    else rows.push(next);
    enterpriseDb.save();
    return applyAssessmentMode(next);
  }
}

/**
 * The record to store after a patch. Turning assessment mode on also stores writes off, so the
 * workspace stays read-only after an operator clears the mode until an admin re-enables writes.
 * The computed `assessmentModeSource` is never stored.
 */
function withAssessmentStamp(
  current: ServiceNowWriteSettings,
  patch: ServiceNowWriteSettingsPatch,
  actorId: string,
  reason?: string,
): ServiceNowWriteSettings {
  const now = new Date().toISOString();
  // History of the workspace setting. An env lock is not a workspace change, so it is not recorded.
  const storedOn = current.assessmentModeSource === 'setting';
  const switched = patch.assessmentMode !== undefined && patch.assessmentMode !== storedOn && current.assessmentModeSource !== 'env';
  const history = [...(current.assessmentModeHistory || [])];
  if (switched) {
    history.push({ on: patch.assessmentMode!, at: now, by: actorId, ...(reason ? { reason } : {}) });
  }
  const next: ServiceNowWriteSettings = {
    ...current,
    ...patch,
    writeMode: 'ire',
    assessmentModeSource: null,
    assessmentModeHistory: history.slice(-ASSESSMENT_HISTORY_MAX),
    updatedAt: now,
    updatedBy: actorId,
  };
  if (patch.assessmentMode === true) {
    next.writesEnabled = false;
    next.nonCmdbTableWrites = false;
    next.assessmentModeSince = current.assessmentModeSince || now;
  }
  if (patch.assessmentMode === false) next.assessmentModeSince = null;
  // A computed env lock must not be persisted as a workspace setting.
  if (patch.assessmentMode === undefined && current.assessmentModeSource === 'env') {
    next.assessmentMode = false;
  }
  return next;
}

/** In-memory store for tests. */
export class InMemoryWriteSettingsStore implements ServiceNowWriteSettingsStore {
  private rows = new Map<string, ServiceNowWriteSettings>();
  async get(tenantId: string) {
    return applyAssessmentMode({ ...(this.rows.get(tenantId) || defaultWriteSettings(tenantId)) });
  }
  async update(tenantId: string, patch: ServiceNowWriteSettingsPatch, actorId: string, reason?: string) {
    const next = withAssessmentStamp(await this.get(tenantId), patch, actorId, reason);
    this.rows.set(tenantId, next);
    return applyAssessmentMode({ ...next });
  }
}

let activeStore: ServiceNowWriteSettingsStore = new EnterpriseDbWriteSettingsStore();
export function getWriteSettingsStore(): ServiceNowWriteSettingsStore {
  return activeStore;
}
export function setWriteSettingsStore(store: ServiceNowWriteSettingsStore) {
  activeStore = store;
}

/**
 * Every server route that sends data to ServiceNow. The gate blocks these when writes are off;
 * the writer (serviceNowWriter.ts) blocks the requests themselves, so a route missing from this
 * list still cannot write. A unit test fails if a create/update/delete call to ServiceNow appears
 * outside serviceNowWriter.ts.
 */
export const SERVICENOW_WRITE_ROUTES: Array<{ method: string; path: string; dryRunField?: string }> = [
  { method: 'POST', path: '/api/v1/pdi/provision-execute', dryRunField: 'dryRun' },
];

/**
 * Routes refused outright in assessment mode, dry runs included: the provisioner and IRE tooling
 * are not part of an assessment. A unit test checks every SERVICENOW_WRITE_ROUTES entry is here.
 */
export const ASSESSMENT_BLOCKED_ROUTES: Array<{ method: string; path: string }> = [
  { method: 'POST', path: '/api/v1/pdi/provision-execute' },
  { method: 'POST', path: '/api/v1/pdi/provision-preview' },
  { method: 'POST', path: '/api/v1/pdi/ire-evaluate' },
];

export function isAssessmentBlockedRoute(method: string, rawPath: string): boolean {
  const path = rawPath.toLowerCase().replace(/\/+$/, '');
  const m = method.toUpperCase();
  return ASSESSMENT_BLOCKED_ROUTES.some((r) => r.method === m && r.path === path);
}

export const ASSESSMENT_MODE_MESSAGE =
  'This workspace is in assessment mode: CI Compass reads ServiceNow and writes nothing. Provisioning, IRE tools and every write are switched off until an administrator turns assessment mode off.';

export const ASSESSMENT_MODE_LOCKED_MESSAGE =
  'Assessment mode is on, so ServiceNow writes stay off. Turn assessment mode off first (ADMIN > Assessment mode, with a reason), then switch writes on.';

export const ASSESSMENT_MODE_ENV_LOCKED_MESSAGE =
  'Assessment mode is set for the whole deployment (CI_COMPASS_ASSESSMENT_MODE). It cannot be switched off in the app; remove the app setting.';

export const ASSESSMENT_OFF_REASON_MESSAGE = `Turning assessment mode off needs a reason of at least ${ASSESSMENT_OFF_REASON_MIN} characters. It goes into the audit log and the evidence pack history.`;

export function isServiceNowWriteRoute(method: string, rawPath: string): { dryRunField?: string } | null {
  const path = rawPath.toLowerCase().replace(/\/+$/, '');
  const m = method.toUpperCase();
  const hit = SERVICENOW_WRITE_ROUTES.find((r) => r.method === m && r.path === path);
  return hit ? { dryRunField: hit.dryRunField } : null;
}

export const WRITES_DISABLED_MESSAGE =
  'ServiceNow writes are switched off for this workspace by an administrator (ADMIN > Assessment mode > ServiceNow write control). Dry run is still available.';

/** Express middleware: refuses write routes while writes are off (a dry run is allowed). */
export function serviceNowWriteGate(req: Request, res: Response, next: NextFunction) {
  const route = isServiceNowWriteRoute(req.method, req.path);
  const assessmentBlocked = isAssessmentBlockedRoute(req.method, req.path);
  if (!route && !assessmentBlocked) {
    next();
    return;
  }
  const dryRun = route?.dryRunField ? (req.body as any)?.[route.dryRunField] === true : false;
  getWriteSettingsStore()
    .get(resolveTenantId(req))
    .then((settings) => {
      (req as any).serviceNowWriteSettings = settings;
      if (settings.assessmentMode && assessmentBlocked) {
        res.status(423).json({ success: false, code: 'ASSESSMENT_MODE', message: ASSESSMENT_MODE_MESSAGE, settings });
        return;
      }
      if (route && !settings.writesEnabled && !dryRun) {
        res.status(423).json({ success: false, code: 'SERVICENOW_WRITES_DISABLED', message: WRITES_DISABLED_MESSAGE, settings });
        return;
      }
      next();
    })
    .catch((err) => {
      // Fail closed: if the setting cannot be read, nothing is written.
      res.status(503).json({ success: false, code: 'SERVICENOW_WRITE_SETTINGS_UNAVAILABLE', message: `Write control unavailable: ${err?.message || err}` });
    });
}

/** GET for any signed-in user (the UI shows the state); PUT for admins only, audit-logged. */
export function createServiceNowWriteSettingsRouter(): express.Router {
  const router = express.Router();

  router.get('/admin/servicenow-write-settings', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const settings = await getWriteSettingsStore().get(resolveTenantId(req));
      res.json({ success: true, settings });
    } catch (err: any) {
      res.status(503).json({ success: false, message: err?.message || 'Settings unavailable' });
    }
  });

  router.put(
    '/admin/servicenow-write-settings',
    requireAuth,
    requirePermission('canManageServiceNowWrites'),
    async (req: AuthenticatedRequest, res) => {
      const { patch, reason, error } = validateWriteSettingsPatch(req.body);
      if (!patch) {
        res.status(400).json({ success: false, message: error });
        return;
      }
      try {
        const tenantId = resolveTenantId(req);
        const store = getWriteSettingsStore();
        const before = await store.get(tenantId);
        const turnsOff = before.assessmentMode && patch.assessmentMode === false;
        if (before.assessmentMode) {
          if (turnsOff && before.assessmentModeSource === 'env') {
            res.status(409).json({ success: false, code: 'ASSESSMENT_MODE_ENV_LOCKED', message: ASSESSMENT_MODE_ENV_LOCKED_MESSAGE, settings: before });
            return;
          }
          // Writes cannot be re-opened in the same request that clears the mode, or while it is on.
          if (patch.writesEnabled === true || patch.nonCmdbTableWrites === true) {
            res.status(409).json({ success: false, code: 'ASSESSMENT_MODE_LOCKED', message: ASSESSMENT_MODE_LOCKED_MESSAGE, settings: before });
            return;
          }
          if (turnsOff && (reason || '').length < ASSESSMENT_OFF_REASON_MIN) {
            res.status(400).json({ success: false, code: 'ASSESSMENT_OFF_REASON_REQUIRED', message: ASSESSMENT_OFF_REASON_MESSAGE, settings: before });
            return;
          }
        }
        const after = await store.update(tenantId, patch, req.authUser!.id, reason);
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        for (const k of Object.keys(patch) as (keyof ServiceNowWriteSettingsPatch)[]) {
          if (before[k] !== after[k]) changes[k] = { from: before[k], to: after[k] };
        }
        enterpriseDb.appendAudit({
          actorId: req.authUser!.id,
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SERVICENOW_WRITE_SETTINGS_UPDATED',
          entityType: 'servicenow_write_settings',
          entityId: tenantId,
          details: { changes },
          ipAddress: req.ip || req.socket?.remoteAddress || '',
        });
        if (!before.assessmentMode && after.assessmentMode) {
          enterpriseDb.appendAudit({
            actorId: req.authUser!.id,
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'ASSESSMENT_MODE_ENABLED',
            entityType: 'servicenow_write_settings',
            entityId: tenantId,
            details: { writesEnabled: false, nonCmdbTableWrites: false, ...(reason ? { reason } : {}) },
            ipAddress: req.ip || req.socket?.remoteAddress || '',
          });
        }
        if (before.assessmentMode && !after.assessmentMode) {
          enterpriseDb.appendAudit({
            actorId: req.authUser!.id,
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'ASSESSMENT_MODE_CLEARED',
            entityType: 'servicenow_write_settings',
            entityId: tenantId,
            details: { reason, via: 'admin', writesEnabled: after.writesEnabled, since: before.assessmentModeSince },
            ipAddress: req.ip || req.socket?.remoteAddress || '',
          });
        }
        res.json({ success: true, settings: after, changes });
      } catch (err: any) {
        res.status(503).json({ success: false, message: err?.message || 'Could not save settings' });
      }
    },
  );

  return router;
}
