import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  EnterpriseRole,
  ProjectRole,
  ROLE_PERMISSIONS_MATRIX,
  RolePermissions,
  StoryStatus,
  StoryPriority,
  StoryType,
  ExceptionReasonCategory,
  CustomerTableExceptionRecord,
  CustomerScenarioRecord,
  ImpersonatorInfo,
} from '../types/enterprise.ts';
import { enterpriseDb, newUuid, StoredUserRecord } from './database.ts';
import { auditActorContext } from './db/context.ts';
import {
  buildOtpAuthUri,
  generateBase32Secret,
  generateTotpCode,
  signSessionToken,
  signImpersonatedSessionToken,
  restoreAdminSessionToken,
  verifySessionToken,
  checkSessionToken,
  renewSessionToken,
  verifyTotpCode,
  SessionTokenPayload,
} from './totp.ts';
import { checkDateRange, checkName, validateProjectPatch } from './validation.ts';
import { registerLifecycleRoutes } from './lifecycleRoutes.ts';
import {
  handleIdempotentCreate,
  parsePatchOrReply,
  scopedIdempotencyKey,
  sendFieldError,
  PatchSpec,
} from './autosaveSupport.ts';
import { createEntraHandlers, loadEntraConfig, redirect302, type EntraConfig, type EntraUserIdentity } from './entraOidc.ts';
import { isServerAiConfigured } from './aiGateway.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: StoredUserRecord;
  authToken?: string;
  authImpersonator?: ImpersonatorInfo | null;
}

interface PendingMfaChallenge {
  challengeId: string;
  userId: string;
  email: string;
  expiresAt: number;
  attempts: number;
}

const pendingMfaChallenges = new Map<string, PendingMfaChallenge>();
const revokedTokens = new Set<string>();
/** Session ids ended by logout: covers every renewed token of that sign-in. */
const revokedSessionIds = new Set<string>();

// req.ip honours X-Forwarded-For only as far as `trust proxy` allows (set in server.ts), so a
// client can no longer write any IP it likes into the audit log.
export function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * 2FA brute-force limits: a challenge allows MAX_ATTEMPTS_PER_CHALLENGE wrong codes and an
 * account allows MAX_FAILURES_PER_USER wrong codes per FAILURE_WINDOW_MS across all challenges
 * (previously unlimited and a new challenge could be requested at will).
 */
export const MAX_ATTEMPTS_PER_CHALLENGE = 5;
export const MAX_FAILURES_PER_USER = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const mfaFailures = new Map<string, number[]>();

function recentMfaFailures(userId: string): number[] {
  const now = Date.now();
  const list = (mfaFailures.get(userId) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
  mfaFailures.set(userId, list);
  return list;
}

/**
 * Entra ID sign-in is configured from ENTRA_* env (see src/server/entraOidc.ts, docs/ENTRA-ID.md).
 * A half-configured set is reported once and treated as "not configured": the server then has no
 * sign-in at all rather than a weaker one.
 */
let entraCache: { key: string; cfg: EntraConfig | null } | null = null;
export function getEntraConfig(): EntraConfig | null {
  const key = ['ENTRA_TENANT_ID', 'AZURE_AD_TENANT_ID', 'ENTRA_CLIENT_ID', 'AZURE_AD_CLIENT_ID', 'ENTRA_REDIRECT_URI', 'APP_URL',
    'ENTRA_CLIENT_SECRET', 'AZURE_AD_CLIENT_SECRET', 'ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID', 'ENTRA_ROLE_MAP', 'ENTRA_AUTHORITY_HOST']
    .reduce((h, k) => h.update(`${k}=${process.env[k] || ''}\n`), crypto.createHash('sha256'))
    .digest('hex');
  if (entraCache?.key === key) return entraCache.cfg;
  const { config, errors } = loadEntraConfig(process.env);
  if (errors.length) console.error(`[auth] Entra ID sign-in is NOT active, configuration is incomplete:\n  - ${errors.join('\n  - ')}`);
  entraCache = { key, cfg: config };
  return config;
}

export type AppEnv = 'development' | 'test' | 'staging' | 'production';
const APP_ENVS: AppEnv[] = ['development', 'test', 'staging', 'production'];

/**
 * Deployment tier from APP_ENV. Unset: "production" on Azure App Service (WEBSITE_SITE_NAME is
 * set there), "development" elsewhere. An unrecognised value counts as production, so a typo can
 * never switch demo login on.
 */
export function getAppEnv(): AppEnv {
  const raw = (process.env.APP_ENV || '').trim().toLowerCase();
  if (!raw) return (process.env.WEBSITE_SITE_NAME || '').trim() ? 'production' : 'development';
  return APP_ENVS.includes(raw as AppEnv) ? (raw as AppEnv) : 'production';
}

/**
 * Demo login = list the seeded accounts (one per role: admin, project_manager, cmdb_consultant,
 * viewer) and show a live code to whoever types an email. It is an authentication bypass kept for
 * testing until the Entra tenant and infrastructure are ready (owner decision 2026-12-05):
 *   - never ON when APP_ENV is production (the default on App Service when APP_ENV is unset and
 *     for any unknown APP_ENV value), whatever DEMO_LOGIN says;
 *   - DEMO_LOGIN=false (or 0/off/no) switches it OFF anywhere;
 *   - DEMO_LOGIN=true switches it ON in development / test / staging;
 *   - DEMO_LOGIN unset: ON by default when APP_ENV is explicitly development, test or staging and
 *     for a plain local run (APP_ENV unset, NODE_ENV not production). A production build started
 *     without APP_ENV (NODE_ENV=production) stays OFF;
 *   - may run next to Entra sign-in outside production.
 * While it is on, the server logs a warning, writes an audit entry at startup and the UI shows a
 * banner. Demo sessions stop working as soon as it is switched off.
 */
export function isDemoLoginEnabled(): boolean {
  if (getAppEnv() === 'production') return false;
  const flag = (process.env.DEMO_LOGIN || '').trim().toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag) return false; // false / 0 / off / anything else: explicit off
  if ((process.env.APP_ENV || '').trim()) return true; // explicit development / test / staging
  return (process.env.NODE_ENV || '').trim().toLowerCase() !== 'production';
}

function isEntraIdConfigured(): boolean {
  return getEntraConfig() !== null;
}

/** entra = Microsoft sign-in is configured (demo may also be on outside production). */
export type AuthMode = 'entra' | 'demo' | 'disabled';
export function getAuthMode(): AuthMode {
  if (getEntraConfig()) return 'entra';
  return isDemoLoginEnabled() ? 'demo' : 'disabled';
}

export type SessionValidationResult =
  | { ok: true; user: StoredUserRecord; payload: SessionTokenPayload; impersonator: ImpersonatorInfo | null }
  | { ok: false; status: 401 | 403; code?: string; message: string };

export function validateSessionTokenContext(token: string): SessionValidationResult {
  if (!token || revokedTokens.has(token)) {
    return { ok: false, status: 401, message: 'Session expired or revoked. Please sign in again.' };
  }

  const check = checkSessionToken(token);
  if ('reason' in check && check.reason === 'expired') {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_EXPIRED',
      message: 'Your session has ended (8 hours without activity, or the maximum session length). Please sign in again.',
    };
  }
  const payload = 'payload' in check ? check.payload : null;
  if (!payload || !payload.mfaVerified) {
    return { ok: false, status: 401, code: 'SESSION_INVALID', message: 'Invalid or unverified session token.' };
  }
  if (payload.sid && revokedSessionIds.has(payload.sid)) {
    return { ok: false, status: 401, code: 'SESSION_INVALID', message: 'You signed out. Please sign in again.' };
  }
  if (payload.authMethod === 'demo' && !isDemoLoginEnabled()) {
    return { ok: false, status: 401, code: 'SESSION_INVALID', message: 'Demo login has been switched off. Sign in with Microsoft.' };
  }

  const users = enterpriseDb.getState().users;
  const user = users.find((u) => u.id === payload.sub);
  if (!user || user.status !== 'approved') {
    return { ok: false, status: 403, message: 'Account is not active or has been suspended.' };
  }

  let impersonator: ImpersonatorInfo | null = null;
  if (payload.impersonatedBy) {
    const admin = users.find((u) => u.id === payload.impersonatedBy!.id);
    if (!admin || admin.status !== 'approved' || admin.role !== 'admin') {
      return { ok: false, status: 403, message: 'Impersonating administrator account is no longer active.' };
    }
    if (user.id === admin.id || user.role === 'admin') {
      return { ok: false, status: 403, code: 'SESSION_INVALID', message: 'Invalid impersonation target.' };
    }
    impersonator = {
      id: admin.id,
      email: admin.email,
      role: admin.role,
      fullName: admin.fullName,
    };
  }

  return { ok: true, user, payload, impersonator };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ success: false, message: 'Authentication required. Please sign in with Microsoft SSO & 2FA.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const result = validateSessionTokenContext(token);
  if (!('user' in result)) {
    res.status(result.status).json({
      success: false,
      ...(result.code ? { code: result.code } : {}),
      message: result.message,
    });
    return;
  }

  req.authUser = result.user;
  req.authToken = token;
  req.authImpersonator = result.impersonator;
  if (result.impersonator) {
    auditActorContext.run(
      {
        impersonatedBy: {
          id: result.impersonator.id,
          email: result.impersonator.email,
          role: result.impersonator.role,
        },
      },
      () => next(),
    );
    return;
  }
  next();
}

export function requirePermission(perm: keyof RolePermissions) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }
    const perms = ROLE_PERMISSIONS_MATRIX[req.authUser.role];
    if (!perms || !perms[perm]) {
      res.status(403).json({
        success: false,
        message: `Access denied: your role (${req.authUser.role}) lacks required permission (${perm}).`,
      });
      return;
    }
    next();
  };
}

export function canAccessProject(user: StoredUserRecord, projectId: string): boolean {
  if (user.role === 'admin') return true;
  const state = enterpriseDb.getState();
  const project = state.projects.find((p) => p.id === projectId);
  if (!project) return false;
  return (
    project.managerId === user.id ||
    project.createdBy === user.id ||
    state.project_members.some((m) => m.projectId === projectId && m.userId === user.id)
  );
}

/** Audit entry for an autosaved change: which fields changed (not their values, to keep the log small). */
function auditChange(
  req: AuthenticatedRequest,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
) {
  enterpriseDb.appendAudit({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action,
    entityType,
    entityId,
    details,
    ipAddress: getClientIp(req),
  });
}

// Fields each form may autosave, with their types. Anything else in a body is ignored; a wrong type
// or value is a 400 naming the field (shown next to the input) and nothing is written.
const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
const CSDM_STAGES = ['Crawl', 'Walk', 'Run', 'Fly'] as const;

const CUSTOMER_SPEC: PatchSpec = {
  name: { kind: 'string', label: 'Customer name', required: true, max: 200 },
  code: { kind: 'string', label: 'Customer code', max: 40 },
  industry: { kind: 'string', label: 'Industry', required: true, max: 200 },
  region: { kind: 'string', label: 'Region', max: 200 },
  tier: { kind: 'enum', label: 'Tier', values: ['Enterprise', 'Strategic', 'Mid-Market'] },
  sector: {
    kind: 'enum',
    label: 'Compliance sector',
    values: [
      'financial_services',
      'healthcare',
      'energy_utilities',
      'telecom_digital',
      'public_sector',
      'retail_commerce',
      'general_enterprise',
    ],
  },
  regulatoryFrameworks: { kind: 'stringList', label: 'Regulatory frameworks', maxItems: 12, maxLen: 40 },
  isolationTier: {
    kind: 'enum',
    label: 'Isolation tier',
    values: ['shared_rls', 'dedicated_schema', 'dedicated_database'],
  },
  dataResidencyRegion: { kind: 'string', label: 'Data residency region', max: 120 },
  primaryContactName: { kind: 'string', label: 'Primary contact', max: 200 },
  primaryContactEmail: { kind: 'email', label: 'Contact email' },
  servicenowInstanceUrl: { kind: 'url', label: 'ServiceNow instance URL' },
  status: { kind: 'enum', label: 'Status', values: ['active', 'onboarding', 'archived'] },
};

const SCENARIO_SPEC: PatchSpec = {
  title: { kind: 'string', label: 'Scenario title', required: true, max: 200 },
  description: { kind: 'string', label: 'Description', required: true, max: 4000 },
  expectedOutcome: { kind: 'string', label: 'Expected outcome', max: 4000 },
  csdmFocus: { kind: 'string', label: 'CSDM focus', max: 300 },
  industryDomain: { kind: 'string', label: 'Industry domain', max: 200 },
  primaryServiceName: { kind: 'string', label: 'Primary service', max: 300 },
  targetStage: { kind: 'enum', label: 'Target stage', values: CSDM_STAGES },
  priority: { kind: 'enum', label: 'Priority', values: PRIORITIES },
  status: { kind: 'enum', label: 'Status', values: ['planned', 'active', 'validated'] },
  linkedTables: { kind: 'stringList', label: 'Linked tables', maxItems: 50, maxLen: 80 },
};

const PROJECT_SPEC: PatchSpec = {
  customerId: { kind: 'ref', label: 'Customer' },
  name: { kind: 'string', label: 'Project name', required: true, max: 200 },
  code: { kind: 'string', label: 'Project code', max: 40 },
  description: { kind: 'string', label: 'Description', max: 4000 },
  methodology: { kind: 'enum', label: 'Methodology', values: ['Scrum', 'Kanban', 'Hybrid'] },
  status: { kind: 'enum', label: 'Status', values: ['planning', 'active', 'on_hold', 'completed', 'archived'] },
  targetCsdmStage: { kind: 'enum', label: 'Target CSDM stage', values: CSDM_STAGES },
  health: { kind: 'enum', label: 'Health', values: ['green', 'amber', 'red'] },
  startDate: { kind: 'date', label: 'Start date' },
  targetEndDate: { kind: 'date', label: 'Target end date' },
  budgetUsd: { kind: 'number', label: 'Budget', min: 0, max: 1e12 },
  managerId: { kind: 'ref', label: 'Project manager' },
};

const CHARTER_SPEC: PatchSpec = {
  executiveSummary: { kind: 'string', label: 'Executive summary', max: 8000 },
  businessCase: { kind: 'string', label: 'Business case', max: 8000 },
  sponsorName: { kind: 'string', label: 'Executive sponsor', max: 200 },
  signoffStatus: { kind: 'enum', label: 'Sign-off status', values: ['draft', 'in_review', 'approved'] },
  objectives: { kind: 'stringList', label: 'Objectives' },
  inScope: { kind: 'stringList', label: 'In scope' },
  outOfScope: { kind: 'stringList', label: 'Out of scope' },
  successCriteria: { kind: 'stringList', label: 'Success criteria' },
};

const MILESTONE_SPEC: PatchSpec = {
  phaseNumber: { kind: 'int', label: 'Phase', min: 1, max: 4 },
  title: { kind: 'string', label: 'Milestone title', required: true, max: 200 },
  description: { kind: 'string', label: 'Description', max: 4000 },
  startDate: { kind: 'date', label: 'Start date' },
  dueDate: { kind: 'date', label: 'Due date' },
  progressPct: { kind: 'int', label: 'Progress', min: 0, max: 100 },
  status: { kind: 'enum', label: 'Status', values: ['not_started', 'in_progress', 'completed', 'at_risk'] },
  deliverablesSummary: { kind: 'string', label: 'Deliverables', max: 4000 },
};

const SPRINT_SPEC: PatchSpec = {
  name: { kind: 'string', label: 'Sprint name', required: true, max: 200 },
  goal: { kind: 'string', label: 'Sprint goal', max: 4000 },
  startDate: { kind: 'date', label: 'Sprint start date' },
  endDate: { kind: 'date', label: 'Sprint end date' },
  velocityTarget: { kind: 'int', label: 'Target points', min: 0, max: 1000 },
  status: { kind: 'enum', label: 'Status', values: ['planned', 'active', 'completed'] },
};

const STORY_SPEC: PatchSpec = {
  title: { kind: 'string', label: 'Title', required: true, max: 300 },
  description: { kind: 'string', label: 'Description', max: 8000 },
  epic: { kind: 'string', label: 'Epic', max: 200 },
  type: { kind: 'enum', label: 'Type', values: ['story', 'task', 'bug', 'spike', 'deliverable'] },
  status: { kind: 'enum', label: 'Status', values: ['backlog', 'todo', 'in_progress', 'in_review', 'done'] },
  priority: { kind: 'enum', label: 'Priority', values: PRIORITIES },
  storyPoints: { kind: 'int', label: 'Story points', min: 0, max: 100 },
  sprintId: { kind: 'ref', label: 'Sprint', nullable: true },
  assigneeId: { kind: 'ref', label: 'Assignee', nullable: true },
  acceptanceCriteria: { kind: 'stringList', label: 'Acceptance criteria' },
  csdmDomain: { kind: 'string', label: 'CSDM domain', max: 100 },
  dueDate: { kind: 'date', label: 'Due date', nullable: true },
};

const RISK_SPEC: PatchSpec = {
  title: { kind: 'string', label: 'Risk title', required: true, max: 300 },
  category: {
    kind: 'enum',
    label: 'Category',
    values: ['CMDB Quality', 'SIAM / Vendor', 'Architecture', 'Security / Compliance', 'Schedule'],
  },
  likelihood: { kind: 'int', label: 'Likelihood', min: 1, max: 5 },
  impact: { kind: 'int', label: 'Impact', min: 1, max: 5 },
  mitigationPlan: { kind: 'string', label: 'Mitigation plan', max: 4000 },
  status: { kind: 'enum', label: 'Status', values: ['open', 'mitigating', 'closed'] },
};

const ACTION_PLAN_SPEC: PatchSpec = {
  title: { kind: 'string', label: 'Action', required: true, max: 300 },
  category: {
    kind: 'enum',
    label: 'Category',
    values: ['IRE Governance', 'CSDM Alignment', 'Discovery', 'AI Readiness', 'Regulatory Evidence', 'SDLC Delivery'],
  },
  priority: { kind: 'enum', label: 'Priority', values: PRIORITIES },
  dueDate: { kind: 'date', label: 'Due date' },
  status: { kind: 'enum', label: 'Status', values: ['open', 'in_progress', 'completed'] },
  csdmTableRef: { kind: 'string', label: 'Table', max: 80 },
};

const AZURE_SPEC: PatchSpec = {
  environmentName: { kind: 'enum', label: 'Environment', values: ['Development', 'Staging', 'Production'] },
  subscriptionId: { kind: 'string', label: 'Subscription ID', max: 100 },
  resourceGroup: { kind: 'string', label: 'Resource group', max: 100 },
  appServiceName: { kind: 'string', label: 'App Service name', max: 100 },
  linuxRuntime: { kind: 'string', label: 'Runtime', max: 100 },
  region: { kind: 'string', label: 'Region', max: 100 },
  postgresHost: { kind: 'string', label: 'PostgreSQL host', max: 255 },
  postgresPort: { kind: 'int', label: 'PostgreSQL port', min: 1, max: 65535 },
  postgresDb: { kind: 'string', label: 'Database name', max: 100 },
  postgresSslMode: { kind: 'enum', label: 'SSL mode', values: ['require', 'verify-full'] },
  entraTenantId: { kind: 'string', label: 'Entra tenant ID', max: 100 },
  entraClientId: { kind: 'string', label: 'Entra client ID', max: 100 },
  enforce2fa: { kind: 'boolean', label: 'Enforce 2FA' },
  allowedDomains: { kind: 'stringList', label: 'Allowed domains', maxItems: 50, maxLen: 253 },
};

/**
 * Entra sign-in -> local user. Matched on the immutable oid only (never email/UPN). The role comes
 * from the token on every sign-in, so removing an app role assignment in Entra takes effect at the
 * next sign-in (existing sessions live until they expire, max 8 h). A locally suspended account
 * stays blocked even with a valid Entra role.
 */
function entraSignIn(id: EntraUserIdentity, req: Request): { ok: true; token: string } | { ok: false; code: 'account_disabled' } {
  const state = enterpriseDb.getState();
  const ts = new Date().toISOString();
  let user = state.users.find((u) => (u.azureOid || '').toLowerCase() === id.oid);
  if (user && user.status !== 'approved') {
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'ENTRA_SIGN_IN_BLOCKED_LOCAL_STATUS',
      entityType: 'auth',
      entityId: user.id,
      details: { status: user.status },
      ipAddress: getClientIp(req),
    });
    return { ok: false, code: 'account_disabled' };
  }
  const previousRole = user?.role;
  if (!user) {
    user = {
      id: newUuid(),
      email: id.email,
      fullName: id.fullName,
      jobTitle: '',
      department: '',
      azureOid: id.oid,
      role: id.role,
      status: 'approved',
      totpEnabled: false,
      totpSecret: '',
      passwordHash: null,
      mfaVerifiedAt: null,
      lastLoginAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    state.users.push(user);
  }
  user.role = id.role;
  if (id.email) user.email = id.email;
  if (id.fullName) user.fullName = id.fullName;
  user.lastLoginAt = ts;
  user.mfaVerifiedAt = ts;
  user.updatedAt = ts;
  enterpriseDb.save();

  const token = signSessionToken({ sub: user.id, email: user.email, role: user.role, mfaVerified: true, authMethod: 'entra' });
  enterpriseDb.appendAudit({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'ENTRA_SIGN_IN_SUCCESS',
    entityType: 'auth',
    entityId: user.id,
    details: {
      provider: 'Microsoft Entra ID (OIDC code + PKCE)',
      tenantId: id.tenantId,
      oid: id.oid,
      roleChanged: previousRole && previousRole !== user.role ? `${previousRole} -> ${user.role}` : undefined,
      mfa: 'enforced by Entra Conditional Access, not by the app',
    },
    ipAddress: getClientIp(req),
  });
  return { ok: true, token };
}

export function createEnterpriseRouter(): express.Router {
  const router = express.Router();

  if (isDemoLoginEnabled()) {
    console.warn(
      `\n[auth] *** DEMO LOGIN IS ON (APP_ENV=${getAppEnv()}). Anyone who can reach this server can sign in as any seeded role. ` +
        'Testing only: it is on by default outside production; set DEMO_LOGIN=false or APP_ENV=production to switch it off (docs/ENTRA-ID.md, go-live checklist). ***\n',
    );
    enterpriseDb.appendAudit({
      actorId: '',
      actorEmail: 'system',
      actorRole: 'system',
      action: 'DEMO_LOGIN_ENABLED_AT_STARTUP',
      entityType: 'auth',
      entityId: '',
      details: { appEnv: getAppEnv(), entraConfigured: Boolean(getEntraConfig()) },
      ipAddress: '',
    });
  }

  // =========================================================
  // 1. MICROSOFT ENTRA ID SSO + RFC 6238 TOTP 2FA AUTH ROUTES
  // =========================================================
  router.get('/auth/config', (_req, res) => {
    const state = enterpriseDb.getState();
    const az = state.azure_environment_config[0];
    const entraLive = isEntraIdConfigured();

    // Return corporate directory directory hints for sandbox testing when Entra ID client secrets aren't configured yet
    const demoActive = isDemoLoginEnabled();
    const directoryAccounts = demoActive
      ? state.users
          .filter((u) => u.status === 'approved')
          .map((u) => ({
            email: u.email,
            fullName: u.fullName,
            role: u.role,
            jobTitle: u.jobTitle,
            department: u.department,
          }))
      : [];

    res.json({
      success: true,
      authMode: getAuthMode(),
      appEnv: getAppEnv(),
      demoLoginActive: demoActive,
      entraLiveConfigured: entraLive,
      tenantId: getEntraConfig()?.tenantId || az?.entraTenantId || '',
      enforce2fa: az?.enforce2fa ?? true,
      environmentName: az?.environmentName || 'Production',
      allowedDomains: az?.allowedDomains || [],
      directoryAccounts,
    });
  });

  // Microsoft Entra ID: OIDC authorization code + PKCE (src/server/entraOidc.ts)
  const entraCfg = getEntraConfig();
  if (entraCfg) {
    const entra = createEntraHandlers({
      cfg: entraCfg,
      sessionSecret: (process.env.SESSION_SECRET || '').trim(),
      signIn: (id, req) => entraSignIn(id, req),
      onFailure: (code, detail, req) => {
        console.warn(`[auth] Entra sign-in refused: ${code}: ${detail}`);
        enterpriseDb.appendAudit({
          actorId: '',
          actorEmail: 'anonymous',
          actorRole: 'anonymous',
          action: 'ENTRA_SIGN_IN_REFUSED',
          entityType: 'auth',
          entityId: '',
          details: { code, detail },
          ipAddress: getClientIp(req),
        });
      },
    });
    router.get('/auth/microsoft/login', (req, res) => entra.login(req, res));
    router.get('/auth/microsoft/callback', (req, res) => {
      entra.callback(req, res).catch((e) => {
        console.error('[auth] Entra callback error', e);
        if (!res.headersSent) redirect302(res, `${entraCfg.appUrl}/?sso_error=sign_in_failed`);
      });
    });
    router.post('/auth/microsoft/session', (req, res) => {
      const token = entra.session(req, res);
      if (!token) {
        res.status(401).json({ success: false, message: 'No completed Microsoft sign-in to resume. Sign in again.' });
        return;
      }
      const payload = verifySessionToken(token);
      const user = payload && enterpriseDb.getState().users.find((u) => u.id === payload.sub);
      if (!payload || !user || user.status !== 'approved' || revokedTokens.has(token)) {
        res.status(401).json({ success: false, message: 'Session is no longer valid. Sign in again.' });
        return;
      }
      res.json({
        success: true,
        token,
        user: { ...enterpriseDb.sanitizeUser(user), permissions: ROLE_PERMISSIONS_MATRIX[user.role] },
      });
    });
    router.get('/auth/microsoft/logout-url', (_req, res) => {
      res.json({ success: true, url: entra.logoutUrl() });
    });
  } else {
    const notConfigured = (_req: Request, res: Response) =>
      res.status(404).json({ success: false, code: 'ENTRA_NOT_CONFIGURED', message: 'Microsoft Entra ID sign-in is not configured on this server.' });
    router.get('/auth/microsoft/login', notConfigured);
    router.get('/auth/microsoft/callback', notConfigured);
    router.post('/auth/microsoft/session', notConfigured);
    router.get('/auth/microsoft/logout-url', notConfigured);
  }

  // Email + app TOTP sign-in: demo/dev only (see isDemoLoginEnabled).
  const demoOnly = (_req: Request, res: Response, next: NextFunction) => {
    if (isDemoLoginEnabled()) return next();
    res.status(404).json({
      success: false,
      code: 'DEMO_LOGIN_DISABLED',
      message: 'Demo login is off on this server. Use Sign in with Microsoft.',
    });
  };

  router.post('/auth/microsoft/initiate', demoOnly, (req, res) => {
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!rawEmail || !rawEmail.includes('@')) {
      res.status(400).json({ success: false, message: 'Enter a valid corporate Microsoft work email address.' });
      return;
    }

    const state = enterpriseDb.getState();
    const user = state.users.find((u) => u.email.toLowerCase() === rawEmail);
    if (!user) {
      const pendingReq = state.access_requests.find(
        (r) => r.email.toLowerCase() === rawEmail && r.status === 'pending',
      );
      if (pendingReq) {
        res.status(403).json({
          success: false,
          code: 'ACCESS_PENDING',
          message: 'Your access request is currently pending System Administrator approval.',
        });
        return;
      }
      res.status(404).json({
        success: false,
        code: 'USER_NOT_PROVISIONED',
        message: 'This Microsoft account is not provisioned yet. Submit an Access Request for Administrator approval.',
      });
      return;
    }

    if (user.status === 'pending') {
      res.status(403).json({
        success: false,
        code: 'ACCESS_PENDING',
        message: 'Your account is pending System Administrator approval.',
      });
      return;
    }
    if (user.status !== 'approved') {
      res.status(403).json({
        success: false,
        code: 'ACCOUNT_DISABLED',
        message: `Account access is currently ${user.status}. Contact your Platform Administrator.`,
      });
      return;
    }

    if (!user.totpSecret) {
      user.totpSecret = generateBase32Secret();
      enterpriseDb.save();
    }

    const challengeId = crypto.randomBytes(24).toString('hex');
    pendingMfaChallenges.set(challengeId, {
      challengeId,
      userId: user.id,
      email: user.email,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
    });

    // Clean expired challenges
    const now = Date.now();
    for (const [k, v] of pendingMfaChallenges.entries()) {
      if (v.expiresAt < now) pendingMfaChallenges.delete(k);
    }

    const entraLive = isEntraIdConfigured();
    const demoLogin = isDemoLoginEnabled();
    // The TOTP secret is only revealed for first-time enrolment (or in demo mode). Returning it
    // for an already-enrolled account lets anyone who knows the email generate valid codes.
    const revealSecret = demoLogin || !user.totpEnabled;
    const otpauthUri = revealSecret ? buildOtpAuthUri(user.email, user.totpSecret) : undefined;

    res.json({
      success: true,
      challengeId,
      mfaRequired: true,
      userPreview: {
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        department: user.department,
      },
      totpSetup: {
        issuer: 'CSDM Enterprise Governance',
        secretFormatted: revealSecret ? user.totpSecret.match(/.{1,4}/g)?.join(' ') || user.totpSecret : undefined,
        otpauthUri,
        // Live TOTP code ONLY in explicit demo mode (see isDemoLoginEnabled)
        sandboxLiveCode: demoLogin ? generateTotpCode(user.totpSecret) : undefined,
      },
    });
  });

  router.post('/auth/mfa/verify', demoOnly, (req, res) => {
    const challengeId = String(req.body?.challengeId || '').trim();
    const code = String(req.body?.code || '').trim();

    if (!challengeId || !code) {
      res.status(400).json({ success: false, message: 'Challenge ID and 6-digit Microsoft Authenticator code are required.' });
      return;
    }

    const challenge = pendingMfaChallenges.get(challengeId);
    if (!challenge || challenge.expiresAt < Date.now()) {
      pendingMfaChallenges.delete(challengeId);
      res.status(401).json({ success: false, message: '2FA verification challenge expired. Please initiate SSO again.' });
      return;
    }

    const user = enterpriseDb.getState().users.find((u) => u.id === challenge.userId);
    if (!user || user.status !== 'approved') {
      res.status(403).json({ success: false, message: 'User account is no longer active.' });
      return;
    }

    if (recentMfaFailures(user.id).length >= MAX_FAILURES_PER_USER) {
      pendingMfaChallenges.delete(challengeId);
      res.status(429).json({ success: false, message: 'Too many failed 2FA attempts. Try again in 15 minutes.' });
      return;
    }

    const valid = verifyTotpCode(user.totpSecret, code, 1);
    if (!valid) {
      challenge.attempts += 1;
      recentMfaFailures(user.id).push(Date.now());
      if (challenge.attempts >= MAX_ATTEMPTS_PER_CHALLENGE) pendingMfaChallenges.delete(challengeId);
      enterpriseDb.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'MFA_VERIFICATION_FAILED',
        entityType: 'auth',
        entityId: user.id,
        details: { method: 'TOTP_RFC6238' },
        ipAddress: getClientIp(req),
      });
      res.status(401).json({ success: false, message: 'Invalid 6-digit 2FA verification code. Please check your Authenticator app and try again.' });
      return;
    }

    pendingMfaChallenges.delete(challengeId);
    const ts = new Date().toISOString();
    user.mfaVerifiedAt = ts;
    user.lastLoginAt = ts;
    user.totpEnabled = true;
    enterpriseDb.save();

    const token = signSessionToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      mfaVerified: true,
      authMethod: 'demo',
    });

    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'DEMO_LOGIN_SUCCESS',
      entityType: 'auth',
      entityId: user.id,
      details: { provider: 'DEMO LOGIN (not Microsoft, testing only)', appEnv: getAppEnv() },
      ipAddress: getClientIp(req),
    });

    res.json({
      success: true,
      token,
      user: {
        ...enterpriseDb.sanitizeUser(user),
        permissions: ROLE_PERMISSIONS_MATRIX[user.role],
      },
    });
  });

  router.post('/auth/request-access', (req, res) => {
    if (isEntraIdConfigured()) {
      // With Entra on, access is granted by assigning a CI Compass app role in Entra, not by this form.
      res.status(404).json({ success: false, code: 'USE_ENTRA_ROLE_ASSIGNMENT', message: 'Ask your Entra ID administrator to assign you a CI Compass app role.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim();
    const department = String(req.body?.department || '').trim();
    const jobTitle = String(req.body?.jobTitle || '').trim();
    const requestedRole = String(req.body?.requestedRole || 'viewer') as EnterpriseRole;
    const businessJustification = String(req.body?.businessJustification || '').trim();

    if (!email || !email.includes('@') || !fullName || !businessJustification) {
      res.status(400).json({
        success: false,
        message: 'Full name, corporate email and business justification are required.',
      });
      return;
    }

    const allowedRoles: EnterpriseRole[] = ['admin', 'project_manager', 'cmdb_consultant', 'viewer'];
    const safeRole: EnterpriseRole = allowedRoles.includes(requestedRole) ? requestedRole : 'viewer';

    const state = enterpriseDb.getState();
    const existingUser = state.users.find((u) => u.email.toLowerCase() === email);
    if (existingUser) {
      res.status(409).json({
        success: false,
        message: 'An account with this email already exists. Sign in via Microsoft SSO.',
      });
      return;
    }

    const existingPending = state.access_requests.find(
      (r) => r.email.toLowerCase() === email && r.status === 'pending',
    );
    if (existingPending) {
      res.status(409).json({
        success: false,
        message: 'An access request for this email is already pending Administrator approval.',
      });
      return;
    }

    const record = {
      id: newUuid(),
      email,
      fullName,
      department: department || 'Enterprise IT',
      jobTitle: jobTitle || 'Consultant',
      requestedRole: safeRole,
      businessJustification,
      status: 'pending' as const,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };

    state.access_requests.unshift(record);
    enterpriseDb.appendAudit({
      actorId: '',
      actorEmail: email,
      actorRole: 'anonymous',
      action: 'ACCESS_REQUEST_SUBMITTED',
      entityType: 'access_requests',
      entityId: record.id,
      details: { requestedRole: safeRole, department: record.department },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      success: true,
      message: 'Access request submitted. A System Administrator will review and grant your role & project access.',
      data: record,
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    res.json({
      success: true,
      user: {
        ...enterpriseDb.sanitizeUser(user),
        permissions: ROLE_PERMISSIONS_MATRIX[user.role],
      },
      impersonatedBy: req.authImpersonator || null,
    });
  });

  // Sliding session: the client calls this while the user is active (throttled) and from the
  // "stay signed in" prompt. The previous token is left to run out on its own (at most 8 h), so a
  // pop-out graph window that borrowed it keeps working until it fetches the new one.
  router.post('/auth/session/extend', requireAuth, (req: AuthenticatedRequest, res) => {
    const payload = verifySessionToken(req.authToken!);
    const renewed = payload && renewSessionToken(payload);
    if (!renewed) {
      res.status(401).json({ success: false, code: 'SESSION_EXPIRED', message: 'Maximum session length reached. Please sign in again.' });
      return;
    }
    res.json({
      success: true,
      token: renewed.token,
      expiresAt: renewed.payload.exp,
      signedInAt: renewed.payload.authTime,
      impersonatedBy: req.authImpersonator || null,
    });
  });

  router.post('/auth/impersonate', requireAuth, requirePermission('canManageUsers'), (req: AuthenticatedRequest, res) => {
    if (req.authImpersonator) {
      res.status(403).json({ success: false, message: 'Nested impersonation is not allowed. Exit the current impersonation first.' });
      return;
    }
    const admin = req.authUser!;
    if (admin.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Only System Administrators may impersonate users.' });
      return;
    }
    const targetUserId = String(req.body?.targetUserId || '').trim();
    if (!targetUserId) {
      res.status(400).json({ success: false, message: 'Target user ID is required.' });
      return;
    }
    const target = enterpriseDb.getState().users.find((u) => u.id === targetUserId);
    if (!target) {
      res.status(404).json({ success: false, message: 'Target user not found.' });
      return;
    }
    if (target.id === admin.id) {
      res.status(400).json({ success: false, message: 'Administrators cannot impersonate themselves.' });
      return;
    }
    if (target.role === 'admin') {
      res.status(403).json({ success: false, message: 'Administrators cannot impersonate another administrator.' });
      return;
    }
    if (target.status !== 'approved') {
      res.status(400).json({ success: false, message: 'Only approved active accounts can be impersonated.' });
      return;
    }

    const currentPayload = verifySessionToken(req.authToken!);
    const issued = currentPayload && signImpersonatedSessionToken(currentPayload, target, admin);
    if (!issued) {
      res.status(401).json({ success: false, code: 'SESSION_EXPIRED', message: 'Maximum session length reached. Please sign in again.' });
      return;
    }

    const impersonatedBy: ImpersonatorInfo = {
      id: admin.id,
      email: admin.email,
      role: admin.role,
      fullName: admin.fullName,
    };

    enterpriseDb.appendAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'IMPERSONATION_STARTED',
      entityType: 'auth',
      entityId: target.id,
      details: {
        targetUserId: target.id,
        targetEmail: target.email,
        targetRole: target.role,
      },
      ipAddress: getClientIp(req),
    });

    res.json({
      success: true,
      token: issued.token,
      user: {
        ...enterpriseDb.sanitizeUser(target),
        permissions: ROLE_PERMISSIONS_MATRIX[target.role],
      },
      impersonatedBy,
    });
  });

  router.post('/auth/stop-impersonate', requireAuth, (req: AuthenticatedRequest, res) => {
    const impersonator = req.authImpersonator;
    if (!impersonator) {
      res.status(400).json({ success: false, message: 'Current session is not impersonating a user.' });
      return;
    }
    const admin = enterpriseDb.getState().users.find((u) => u.id === impersonator.id);
    if (!admin || admin.status !== 'approved' || admin.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Original administrator account is no longer active.' });
      return;
    }
    const currentPayload = verifySessionToken(req.authToken!);
    const restored = currentPayload && restoreAdminSessionToken(currentPayload, admin);
    if (!restored) {
      res.status(401).json({ success: false, code: 'SESSION_EXPIRED', message: 'Maximum session length reached. Please sign in again.' });
      return;
    }

    if (req.authToken) revokedTokens.add(req.authToken);
    const targetUser = req.authUser!;
    enterpriseDb.appendAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'IMPERSONATION_STOPPED',
      entityType: 'auth',
      entityId: targetUser.id,
      details: {
        targetUserId: targetUser.id,
        targetEmail: targetUser.email,
        targetRole: targetUser.role,
      },
      ipAddress: getClientIp(req),
    });

    res.json({
      success: true,
      token: restored.token,
      user: {
        ...enterpriseDb.sanitizeUser(admin),
        permissions: ROLE_PERMISSIONS_MATRIX[admin.role],
      },
      impersonatedBy: null,
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authToken) {
      revokedTokens.add(req.authToken);
      const sid = verifySessionToken(req.authToken)?.sid;
      if (sid) revokedSessionIds.add(sid);
    }
    const user = req.authUser!;
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'USER_LOGOUT',
      entityType: 'auth',
      entityId: user.id,
      details: {},
      ipAddress: getClientIp(req),
    });
    res.json({ success: true });
  });

  // =========================================================
  // 2. USERS DIRECTORY & ADMIN APPROVALS / RBAC MANAGEMENT
  // =========================================================
  router.get('/users', requireAuth, (_req, res) => {
    const users = enterpriseDb
      .getState()
      .users.map((u) => ({
        ...enterpriseDb.sanitizeUser(u),
        permissions: ROLE_PERMISSIONS_MATRIX[u.role],
      }));
    res.json({ success: true, data: users });
  });

  router.get('/admin/access-requests', requireAuth, requirePermission('canApproveRequests'), (_req, res) => {
    res.json({ success: true, data: enterpriseDb.getState().access_requests });
  });

  router.post(
    '/admin/access-requests/:id/review',
    requireAuth,
    requirePermission('canApproveRequests'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const requestRec = state.access_requests.find((r) => r.id === req.params.id);
      if (!requestRec) {
        res.status(404).json({ success: false, message: 'Access request not found.' });
        return;
      }

      const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      const assignedRole = (req.body?.assignedRole || requestRec.requestedRole) as EnterpriseRole;
      const projectIds: string[] = Array.isArray(req.body?.projectIds) ? req.body.projectIds : [];
      const projectRole = (req.body?.projectRole || 'cmdb_consultant') as ProjectRole;

      const ts = new Date().toISOString();
      requestRec.status = decision;
      requestRec.reviewedBy = req.authUser!.id;
      requestRec.reviewedAt = ts;

      let createdUser = null;
      if (decision === 'approved') {
        const existing = state.users.find((u) => u.email.toLowerCase() === requestRec.email.toLowerCase());
        if (existing) {
          existing.role = assignedRole;
          existing.status = 'approved';
          existing.updatedAt = ts;
          createdUser = existing;
        } else {
          createdUser = {
            id: newUuid(),
            email: requestRec.email,
            fullName: requestRec.fullName,
            jobTitle: requestRec.jobTitle,
            department: requestRec.department,
            azureOid: `oid-entra-${crypto.randomBytes(4).toString('hex')}`,
            role: assignedRole,
            status: 'approved' as const,
            totpEnabled: true,
            totpSecret: generateBase32Secret(),
            passwordHash: null,
            mfaVerifiedAt: null,
            lastLoginAt: null,
            createdAt: ts,
            updatedAt: ts,
          };
          state.users.push(createdUser);
        }

        // Assign initial projects selected by Admin
        for (const pid of projectIds) {
          const projectExists = state.projects.some((p) => p.id === pid);
          const alreadyMember = state.project_members.some(
            (m) => m.projectId === pid && m.userId === createdUser!.id,
          );
          if (projectExists && !alreadyMember) {
            state.project_members.push({
              id: newUuid(),
              projectId: pid,
              userId: createdUser.id,
              projectRole,
              assignedBy: req.authUser!.id,
              assignedAt: ts,
            });
          }
        }
      }

      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: decision === 'approved' ? 'ACCESS_REQUEST_APPROVED' : 'ACCESS_REQUEST_REJECTED',
        entityType: 'access_requests',
        entityId: requestRec.id,
        details: { targetEmail: requestRec.email, assignedRole, projectIds },
        ipAddress: getClientIp(req),
      });

      res.json({
        success: true,
        data: requestRec,
        user: createdUser ? enterpriseDb.sanitizeUser(createdUser) : null,
      });
    },
  );

  router.patch(
    '/admin/users/:id',
    requireAuth,
    requirePermission('canManageUsers'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const target = state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ success: false, message: 'User not found.' });
        return;
      }

      const allowedRoles: EnterpriseRole[] = ['admin', 'project_manager', 'cmdb_consultant', 'viewer'];
      const allowedStatuses = ['approved', 'suspended', 'pending', 'rejected'] as const;

      if (req.body?.role && allowedRoles.includes(req.body.role)) {
        target.role = req.body.role;
      }
      if (req.body?.status && allowedStatuses.includes(req.body.status)) {
        // Prevent admin from suspending themselves
        if (target.id === req.authUser!.id && req.body.status !== 'approved') {
          res.status(400).json({ success: false, message: 'Administrators cannot suspend their own active account.' });
          return;
        }
        target.status = req.body.status;
      }
      if (req.body?.reset2fa === true) {
        target.totpSecret = generateBase32Secret();
        target.mfaVerifiedAt = null;
      }
      if (typeof req.body?.department === 'string') target.department = req.body.department.trim();
      if (typeof req.body?.jobTitle === 'string') target.jobTitle = req.body.jobTitle.trim();
      target.updatedAt = new Date().toISOString();

      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'USER_RBAC_UPDATED',
        entityType: 'users',
        entityId: target.id,
        details: {
          targetEmail: target.email,
          newRole: target.role,
          newStatus: target.status,
          reset2fa: Boolean(req.body?.reset2fa),
        },
        ipAddress: getClientIp(req),
      });

      res.json({ success: true, data: enterpriseDb.sanitizeUser(target) });
    },
  );

  router.get('/admin/audit-logs', requireAuth, requirePermission('canViewAuditLogs'), (_req, res) => {
    res.json({ success: true, data: enterpriseDb.getState().audit_logs });
  });

  // =========================================================
  // 3. CUSTOMERS CRUD
  // =========================================================
  router.get('/customers', requireAuth, (_req, res) => {
    const state = enterpriseDb.getState();
    const data = state.customers.map((c) => ({
      ...c,
      projectCount: state.projects.filter((p) => p.customerId === c.id).length,
    }));
    res.json({ success: true, data });
  });

  router.post(
    '/customers',
    requireAuth,
    requirePermission('canCreateCustomer'),
    (req: AuthenticatedRequest, res) => {
      const name = String(req.body?.name || '').trim();
      const industry = String(req.body?.industry || '').trim();
      if (!name || !industry) {
        sendFieldError(res, 400, !name ? 'name' : 'industry', 'Customer name and industry are required.');
        return;
      }
      const nameError = checkName(name, 'Customer name');
      if (nameError) {
        sendFieldError(res, 400, 'name', nameError);
        return;
      }
      const state = enterpriseDb.getState();
      const idem = handleIdempotentCreate(req, res, state.customers, req.authUser!.id);
      if (!idem) return;
      const checked = parsePatchOrReply(res, req.body || {}, CUSTOMER_SPEC);
      if (!checked) return;
      const ts = new Date().toISOString();
      const code =
        String(req.body?.code || '')
          .trim()
          .toUpperCase() || `CUST-${name.replace(/[^A-Z0-9]/gi, '').slice(0, 4).toUpperCase()}-${state.customers.length + 1}`;

      if (state.customers.some((c) => c.code.toUpperCase() === code)) {
        sendFieldError(res, 409, 'code', `Customer code ${code} is already in use.`);
        return;
      }
      const sectorValue = (checked.values.sector || 'general_enterprise') as import('../types/enterprise.ts').ComplianceSector;
      const frameworksValue = Array.isArray(checked.values.regulatoryFrameworks)
        ? checked.values.regulatoryFrameworks
        : sectorValue === 'financial_services'
          ? ['DORA', 'GDPR', 'NIS2', 'EU AI Act', 'NIST']
          : sectorValue === 'energy_utilities' || sectorValue === 'telecom_digital'
            ? ['NIS2', 'GDPR', 'NIST']
            : ['GDPR', 'NIST'];
      const isolationTierValue = (checked.values.isolationTier ||
        (sectorValue === 'financial_services' || sectorValue === 'public_sector' ? 'dedicated_schema' : 'shared_rls')) as import('../types/enterprise.ts').CustomerIsolationTier;
      const residencyValue = String(checked.values.dataResidencyRegion || checked.values.region || 'EU-Central').trim();

      const canConfigSn = Boolean(
        ROLE_PERMISSIONS_MATRIX[req.authUser!.role]?.canConfigureServiceNowInstances,
      );
      const rawSnUrl = String(req.body?.servicenowInstanceUrl || '').trim();
      if (!canConfigSn && rawSnUrl) {
        sendFieldError(
          res,
          403,
          'servicenowInstanceUrl',
          'Only System Administrators may configure ServiceNow instance URLs.',
        );
        return;
      }

      const customer = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        code,
        name,
        industry,
        region: String(req.body?.region || 'Global').trim(),
        tier: (['Enterprise', 'Strategic', 'Mid-Market'].includes(req.body?.tier) ? req.body.tier : 'Enterprise') as
          | 'Enterprise'
          | 'Strategic'
          | 'Mid-Market',
        sector: sectorValue,
        regulatoryFrameworks: frameworksValue,
        isolationTier: isolationTierValue,
        dataResidencyRegion: residencyValue,
        primaryContactName: String(req.body?.primaryContactName || '').trim(),
        primaryContactEmail: String(req.body?.primaryContactEmail || '').trim(),
        servicenowInstanceUrl: canConfigSn ? rawSnUrl : '',
        status: (['active', 'onboarding', 'archived'].includes(req.body?.status) ? req.body.status : 'active') as
          | 'active'
          | 'onboarding'
          | 'archived',
        createdBy: req.authUser!.id,
        createdAt: ts,
        updatedAt: ts,
      };

      state.customers.unshift(customer);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'CUSTOMER_CREATED',
        entityType: 'customers',
        entityId: customer.id,
        details: { code: customer.code, name: customer.name },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ success: true, data: customer });
    },
  );

  router.patch(
    '/customers/:id',
    requireAuth,
    requirePermission('canEditCustomer'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const customer = state.customers.find((c) => c.id === req.params.id);
      if (!customer) {
        res.status(404).json({ success: false, message: 'Customer not found.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, CUSTOMER_SPEC);
      if (!checked) return;
      const { values } = checked;
      let fields = checked.fields;
      const canConfigSn = Boolean(
        ROLE_PERMISSIONS_MATRIX[req.authUser!.role]?.canConfigureServiceNowInstances,
      );
      if (!canConfigSn && 'servicenowInstanceUrl' in values) {
        const incomingUrl = String(values.servicenowInstanceUrl || '').trim();
        const existingUrl = String(customer.servicenowInstanceUrl || '').trim();
        if (incomingUrl !== existingUrl) {
          sendFieldError(
            res,
            403,
            'servicenowInstanceUrl',
            'Only System Administrators may configure ServiceNow instance URLs.',
          );
          return;
        }
        delete values.servicenowInstanceUrl;
        fields = fields.filter((f) => f !== 'servicenowInstanceUrl');
      }
      if (typeof values.code === 'string') {
        const code = values.code.toUpperCase();
        if (!code) {
          sendFieldError(res, 400, 'code', 'Customer code cannot be empty.');
          return;
        }
        if (state.customers.some((c) => c.id !== customer.id && c.code.toUpperCase() === code)) {
          sendFieldError(res, 409, 'code', `Customer code ${code} is already in use.`);
          return;
        }
        values.code = code;
      }
      if (fields.length === 0) {
        res.json({ success: true, data: customer });
        return;
      }
      Object.assign(customer, values);
      customer.updatedAt = new Date().toISOString();

      auditChange(req, 'CUSTOMER_UPDATED', 'customers', customer.id, {
        name: customer.name,
        status: customer.status,
        fields,
      });

      res.json({ success: true, data: customer });
    },
  );

  // =========================================================
  // 3B. CUSTOMER SCENARIOS (4-5 PER CUSTOMER)
  // =========================================================
  router.get('/customers/scenarios', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const customerId = String(req.query.customerId || '').trim();
    const data = customerId
      ? state.customer_scenarios.filter((s) => s.customerId === customerId)
      : state.customer_scenarios;
    res.json({ success: true, data });
  });

  router.post('/customers/:id/scenarios', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canEditCustomer && !perms.canManageSdlc && !perms.canManageCmdbAndPdi) {
      res.status(403).json({
        success: false,
        message: 'Access denied: insufficient permissions to add customer scenarios.',
      });
      return;
    }

    const state = enterpriseDb.getState();
    const customer = state.customers.find((c) => c.id === req.params.id);
    if (!customer) {
      res.status(404).json({ success: false, message: 'Customer not found.' });
      return;
    }

    const idem = handleIdempotentCreate(req, res, state.customer_scenarios, user.id);
    if (!idem) return;
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!title || !description) {
      sendFieldError(res, 400, !title ? 'title' : 'description', 'Scenario title and description are required.');
      return;
    }
    if (!parsePatchOrReply(res, req.body || {}, SCENARIO_SPEC)) return;

    const ts = new Date().toISOString();
    const existingCount = state.customer_scenarios.filter((s) => s.customerId === customer.id).length;
    const prefix = customer.code.replace('CUST-', '');
    const scenario: CustomerScenarioRecord = {
      id: newUuid(),
      ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(user.id, idem.key) } : {}),
      customerId: customer.id,
      projectId: req.body?.projectId ? String(req.body.projectId) : null,
      scenarioCode:
        String(req.body?.scenarioCode || '').trim() ||
        `${prefix}-SCN-${String(existingCount + 1).padStart(2, '0')}`,
      title,
      industryDomain: String(req.body?.industryDomain || customer.industry).trim(),
      csdmFocus: String(req.body?.csdmFocus || 'CSDM 5 End-to-End Service Lineage').trim(),
      targetStage: (['Crawl', 'Walk', 'Run', 'Fly'].includes(req.body?.targetStage)
        ? req.body.targetStage
        : 'Walk') as 'Crawl' | 'Walk' | 'Run' | 'Fly',
      description,
      expectedOutcome: String(req.body?.expectedOutcome || '').trim(),
      primaryServiceName: String(req.body?.primaryServiceName || '').trim(),
      linkedTables: Array.isArray(req.body?.linkedTables) ? req.body.linkedTables.map(String) : [],
      priority: (['critical', 'high', 'medium', 'low'].includes(req.body?.priority)
        ? req.body.priority
        : 'high') as StoryPriority,
      status: (['planned', 'active', 'validated'].includes(req.body?.status)
        ? req.body.status
        : 'active') as 'planned' | 'active' | 'validated',
      createdBy: user.id,
      createdAt: ts,
    };

    state.customer_scenarios.push(scenario);
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'CUSTOMER_SCENARIO_CREATED',
      entityType: 'customer_scenarios',
      entityId: scenario.id,
      details: { customerId: customer.id, scenarioCode: scenario.scenarioCode, title: scenario.title },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ success: true, data: scenario });
  });

  router.patch('/customers/scenarios/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canEditCustomer && !perms.canManageSdlc && !perms.canManageCmdbAndPdi) {
      res.status(403).json({
        success: false,
        message: 'Access denied: insufficient permissions to update customer scenarios.',
      });
      return;
    }

    const scenario = enterpriseDb.getState().customer_scenarios.find((s) => s.id === req.params.id);
    if (!scenario) {
      res.status(404).json({ success: false, message: 'Customer scenario not found.' });
      return;
    }

    const checked = parsePatchOrReply(res, req.body || {}, SCENARIO_SPEC);
    if (!checked) return;
    if (checked.fields.length === 0) {
      res.json({ success: true, data: scenario });
      return;
    }
    Object.assign(scenario, checked.values);
    scenario.updatedAt = new Date().toISOString();

    auditChange(req, 'CUSTOMER_SCENARIO_UPDATED', 'customer_scenarios', scenario.id, {
      scenarioCode: scenario.scenarioCode,
      status: scenario.status,
      fields: checked.fields,
    });

    res.json({ success: true, data: scenario });
  });

  // =========================================================
  // 3C. CUSTOMER TABLE EXCEPTIONS GOVERNANCE (CSDM 4/5 DUAL KPI)
  // =========================================================
  router.get('/governance/table-exceptions', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const customerId = String(req.query.customerId || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    let list = state.customer_table_exceptions || [];
    if (customerId) {
      list = list.filter((ex) => ex.customerId === customerId);
    }
    if (statusFilter) {
      list = list.filter((ex) => ex.status === statusFilter);
    }
    res.json({ success: true, data: list });
  });

  router.post(
    '/governance/table-exceptions',
    requireAuth,
    requirePermission('canRequestTableExceptions'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const user = req.authUser!;
      const tableName = String(req.body?.tableName || '').trim();
      const justification = String(req.body?.justification || '').trim();
      const customerId = String(req.body?.customerId || state.customers[0]?.id || '').trim();

      if (!tableName || !justification || !customerId) {
        res.status(400).json({
          success: false,
          message: 'Customer, ServiceNow table name and exception justification are required.',
        });
        return;
      }

      const customerExists = state.customers.some((c) => c.id === customerId);
      if (!customerExists) {
        res.status(404).json({ success: false, message: 'Customer not found.' });
        return;
      }

      const allowedReach: CustomerTableExceptionRecord['reachabilityStatus'][] = [
        'reachable_empty',
        'acl_restricted',
        'table_unavailable',
        'error',
      ];
      const reachabilityStatus = allowedReach.includes(req.body?.reachabilityStatus)
        ? req.body.reachabilityStatus
        : 'table_unavailable';

      const allowedReasons: ExceptionReasonCategory[] = [
        'Plugin Not Licensed',
        'ACL Restricted',
        'Out of Phase Scope',
        'Custom Architecture',
        'Decommissioned',
      ];
      const reasonCategory: ExceptionReasonCategory = allowedReasons.includes(req.body?.reasonCategory)
        ? req.body.reasonCategory
        : 'Plugin Not Licensed';

      const csdmVersion = (['csdm4', 'csdm5', 'both'].includes(req.body?.csdmVersion)
        ? req.body.csdmVersion
        : 'both') as 'csdm4' | 'csdm5' | 'both';

      const affectedKpiIds = Array.isArray(req.body?.affectedKpiIds)
        ? req.body.affectedKpiIds.map(String).filter(Boolean)
        : [];

      const ts = new Date().toISOString();
      const canAutoApprove = user.role === 'admin' && req.body?.autoApprove === true;

      // Check if an active pending/approved exception already exists for same customer + table
      const existing = state.customer_table_exceptions.find(
        (ex) =>
          ex.customerId === customerId &&
          ex.tableName === tableName &&
          ex.status !== 'rejected',
      );
      if (existing) {
        existing.reachabilityStatus = reachabilityStatus;
        existing.csdmVersion = csdmVersion;
        existing.reasonCategory = reasonCategory;
        existing.justification = justification;
        existing.affectedKpiIds =
          affectedKpiIds.length > 0 ? affectedKpiIds : existing.affectedKpiIds;
        if (canAutoApprove) {
          existing.status = 'approved';
          existing.approvedBy = user.id;
          existing.approvedAt = ts;
        }
        existing.updatedAt = ts;

        enterpriseDb.appendAudit({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'TABLE_EXCEPTION_UPDATED',
          entityType: 'customer_table_exceptions',
          entityId: existing.id,
          details: { tableName, customerId, status: existing.status, reasonCategory },
          ipAddress: getClientIp(req),
        });
        res.json({ success: true, data: existing });
        return;
      }

      const record: CustomerTableExceptionRecord = {
        id: newUuid(),
        customerId,
        projectId: req.body?.projectId ? String(req.body.projectId) : null,
        tableName,
        reachabilityStatus,
        csdmVersion,
        reasonCategory,
        justification,
        affectedKpiIds,
        status: canAutoApprove ? 'approved' : 'pending',
        requestedBy: user.id,
        approvedBy: canAutoApprove ? user.id : null,
        approvedAt: canAutoApprove ? ts : null,
        createdAt: ts,
        updatedAt: ts,
      };

      state.customer_table_exceptions.unshift(record);
      enterpriseDb.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: canAutoApprove ? 'TABLE_EXCEPTION_APPROVED' : 'TABLE_EXCEPTION_REQUESTED',
        entityType: 'customer_table_exceptions',
        entityId: record.id,
        details: { tableName, customerId, reasonCategory, affectedKpiIds },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ success: true, data: record });
    },
  );

  router.patch(
    '/governance/table-exceptions/:id',
    requireAuth,
    requirePermission('canApproveTableExceptions'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const record = state.customer_table_exceptions.find((ex) => ex.id === req.params.id);
      if (!record) {
        res.status(404).json({ success: false, message: 'Table exception record not found.' });
        return;
      }

      const user = req.authUser!;
      const ts = new Date().toISOString();

      if (['approved', 'rejected', 'pending'].includes(req.body?.status)) {
        record.status = req.body.status;
        if (req.body.status === 'approved') {
          record.approvedBy = user.id;
          record.approvedAt = ts;
        } else if (req.body.status === 'rejected') {
          record.approvedBy = user.id;
          record.approvedAt = ts;
        }
      }
      if (typeof req.body?.justification === 'string' && req.body.justification.trim()) {
        record.justification = req.body.justification.trim();
      }
      if (Array.isArray(req.body?.affectedKpiIds)) {
        record.affectedKpiIds = req.body.affectedKpiIds.map(String);
      }
      record.updatedAt = ts;

      enterpriseDb.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action:
          record.status === 'approved'
            ? 'TABLE_EXCEPTION_APPROVED'
            : record.status === 'rejected'
              ? 'TABLE_EXCEPTION_REJECTED'
              : 'TABLE_EXCEPTION_UPDATED',
        entityType: 'customer_table_exceptions',
        entityId: record.id,
        details: { tableName: record.tableName, customerId: record.customerId, status: record.status },
        ipAddress: getClientIp(req),
      });

      res.json({ success: true, data: record });
    },
  );

  router.delete(
    '/governance/table-exceptions/:id',
    requireAuth,
    requirePermission('canApproveTableExceptions'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const idx = state.customer_table_exceptions.findIndex((ex) => ex.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ success: false, message: 'Table exception record not found.' });
        return;
      }
      const [removed] = state.customer_table_exceptions.splice(idx, 1);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'TABLE_EXCEPTION_DELETED',
        entityType: 'customer_table_exceptions',
        entityId: removed.id,
        details: { tableName: removed.tableName, customerId: removed.customerId },
        ipAddress: getClientIp(req),
      });
      res.json({ success: true });
    },
  );

  // =========================================================
  // 4. PROJECTS, TEAM RBAC, CHARTER, MILESTONES & SDLC SUITE
  // =========================================================
  router.get('/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const user = req.authUser!;

    // Admins see all projects; others see all assigned projects (or all if PM created them)
    const visibleProjects =
      user.role === 'admin'
        ? state.projects
        : state.projects.filter(
            (p) =>
              p.managerId === user.id ||
              p.createdBy === user.id ||
              state.project_members.some((m) => m.projectId === p.id && m.userId === user.id),
          );

    const enriched = visibleProjects.map((p) => {
      const customer = state.customers.find((c) => c.id === p.customerId);
      const members = state.project_members.filter((m) => m.projectId === p.id);
      const stories = state.stories.filter((s) => s.projectId === p.id);
      const doneStories = stories.filter((s) => s.status === 'done').length;
      const risks = state.project_risks.filter((r) => r.projectId === p.id && r.status !== 'closed');
      return {
        ...p,
        customerName: customer?.name || 'Unknown Customer',
        customerCode: customer?.code || '',
        memberCount: members.length,
        storyCount: stories.length,
        completedStoryCount: doneStories,
        openRiskCount: risks.length,
      };
    });

    res.json({ success: true, data: enriched });
  });

  // Every /projects/:id[/...] route is project-scoped: only admins, the manager/creator, or
  // project members may read or change it (previously only stories/risks/actions checked this).
  router.use('/projects/:id', requireAuth, (req: AuthenticatedRequest, res, next) => {
    const project = enterpriseDb.getState().projects.find((p) => p.id === req.params.id);
    if (project && !canAccessProject(req.authUser!, project.id)) {
      res.status(403).json({ success: false, message: 'Access denied: you are not assigned to this project.' });
      return;
    }
    next();
  });

  router.post(
    '/projects',
    requireAuth,
    requirePermission('canCreateProject'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const customerId = String(req.body?.customerId || '').trim();
      const name = String(req.body?.name || '').trim();
      if (!customerId || !name) {
        sendFieldError(res, 400, !customerId ? 'customerId' : 'name', 'Customer and project name are required.');
        return;
      }
      const customer = state.customers.find((c) => c.id === customerId);
      if (!customer) {
        sendFieldError(res, 404, 'customerId', 'Selected customer does not exist.');
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.projects, req.authUser!.id);
      if (!idem) return;
      const checkedCreate = parsePatchOrReply(res, req.body || {}, PROJECT_SPEC);
      if (!checkedCreate) return;

      const ts = new Date().toISOString();
      const projectId = newUuid();
      // Generated codes are numbered within the customer and skip any code already taken (a count of
      // all projects repeated numbers once projects were deleted, or under PostgreSQL where the
      // caller only sees the projects of their own customers).
      let code = String(req.body?.code || '')
        .trim()
        .toUpperCase();
      if (!code) {
        const stem = `PRJ-${customer.code.replace('CUST-', '')}-`;
        const taken = new Set(state.projects.map((p) => p.code.toUpperCase()));
        let n = state.projects.filter((p) => p.customerId === customer.id).length + 101;
        while (taken.has(`${stem}${n}`)) n += 1;
        code = `${stem}${n}`;
      }

      const startDate = String(req.body?.startDate || ts.slice(0, 10));
      const targetEndDate = String(req.body?.targetEndDate || '2027-06-30');
      const managerId = String(req.body?.managerId || req.authUser!.id);

      if (state.projects.some((p) => p.code.toUpperCase() === code)) {
        sendFieldError(res, 409, 'code', `Project code ${code} is already in use.`);
        return;
      }

      const project = {
        id: projectId,
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        customerId,
        code,
        name,
        description: String(req.body?.description || '').trim(),
        methodology: (['Scrum', 'Kanban', 'Hybrid'].includes(req.body?.methodology)
          ? req.body.methodology
          : 'Scrum') as 'Scrum' | 'Kanban' | 'Hybrid',
        status: (['planning', 'active', 'on_hold', 'completed'].includes(req.body?.status)
          ? req.body.status
          : 'planning') as 'planning' | 'active' | 'on_hold' | 'completed',
        targetCsdmStage: (['Crawl', 'Walk', 'Run', 'Fly'].includes(req.body?.targetCsdmStage)
          ? req.body.targetCsdmStage
          : 'Walk') as 'Crawl' | 'Walk' | 'Run' | 'Fly',
        health: (['green', 'amber', 'red'].includes(req.body?.health) ? req.body.health : 'green') as
          | 'green'
          | 'amber'
          | 'red',
        startDate,
        targetEndDate,
        budgetUsd: Number(req.body?.budgetUsd || 0) || 0,
        managerId,
        createdBy: req.authUser!.id,
        createdAt: ts,
        updatedAt: ts,
      };

      state.projects.unshift(project);

      // Automatically provision project manager membership
      state.project_members.push({
        id: newUuid(),
        projectId,
        userId: managerId,
        projectRole: 'project_manager',
        assignedBy: req.authUser!.id,
        assignedAt: ts,
      });

      // Initialize empty Project Charter shell ready for operator input
      state.project_charters.push({
        id: newUuid(),
        projectId,
        executiveSummary: project.description || '',
        businessCase: '',
        objectives: [],
        inScope: [],
        outOfScope: [],
        successCriteria: [],
        sponsorName: customer.primaryContactName || '',
        signoffStatus: 'draft',
        signedOffAt: null,
        updatedBy: req.authUser!.id,
        updatedAt: ts,
      });

      // Initialize 4-phase governance milestones at 0% not_started (no fabricated progress)
      const phases: Array<{ phase: 1 | 2 | 3 | 4; title: string; deliv: string }> = [
        { phase: 1, title: 'Project Charter, Team RBAC & Scope Baseline', deliv: '' },
        { phase: 2, title: 'CMDB Discovery Scan, 3Cs Health & Risk Analysis', deliv: '' },
        { phase: 3, title: 'CSDM Gap Remediation & Target State Delivery', deliv: '' },
        { phase: 4, title: 'Compliance Verification, Chaos Drills & Sign-Off', deliv: '' },
      ];
      for (const ph of phases) {
        state.project_milestones.push({
          id: newUuid(),
          projectId,
          phaseNumber: ph.phase,
          title: ph.title,
          description: '',
          ownerId: managerId,
          startDate,
          dueDate: targetEndDate,
          progressPct: 0,
          status: 'not_started',
          deliverablesSummary: ph.deliv,
        });
      }

      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'PROJECT_CREATED',
        entityType: 'projects',
        entityId: project.id,
        details: { code: project.code, customerId, methodology: project.methodology },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ success: true, data: project });
    },
  );

  router.patch(
    '/projects/:id',
    requireAuth,
    requirePermission('canEditProject'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, PROJECT_SPEC);
      if (!checked) return;
      const { values, fields } = checked;
      const validationError = validateProjectPatch(project, values);
      if (validationError) {
        sendFieldError(res, 400, /budget/i.test(validationError) ? 'budgetUsd' : /name/i.test(validationError) ? 'name' : 'targetEndDate', validationError);
        return;
      }
      if (values.customerId !== undefined && values.customerId !== project.customerId) {
        sendFieldError(res, 400, 'customerId', 'A project cannot be moved to another customer.');
        return;
      }
      delete values.customerId;
      if (typeof values.code === 'string') {
        const code = values.code.toUpperCase();
        if (!code) {
          sendFieldError(res, 400, 'code', 'Project code cannot be empty.');
          return;
        }
        if (state.projects.some((p) => p.id !== project.id && p.code.toUpperCase() === code)) {
          sendFieldError(res, 409, 'code', `Project code ${code} is already in use.`);
          return;
        }
        values.code = code;
      }
      if (typeof values.managerId === 'string' && !state.users.some((u) => u.id === values.managerId)) {
        sendFieldError(res, 400, 'managerId', 'Project manager must be an existing user.');
        return;
      }
      const changed = fields.filter((f) => f !== 'customerId');
      if (changed.length === 0) {
        res.json({ success: true, data: project });
        return;
      }
      Object.assign(project, values);
      project.updatedAt = new Date().toISOString();

      auditChange(req, 'PROJECT_UPDATED', 'projects', project.id, {
        projectId: project.id,
        name: project.name,
        status: project.status,
        health: project.health,
        fields: changed,
      });

      res.json({ success: true, data: project });
    },
  );

  router.get('/projects/:id/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const project = state.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }

    const user = req.authUser!;
    const isAssigned =
      user.role === 'admin' ||
      project.managerId === user.id ||
      project.createdBy === user.id ||
      state.project_members.some((m) => m.projectId === project.id && m.userId === user.id);

    if (!isAssigned) {
      res.status(403).json({ success: false, message: 'You are not assigned to this project.' });
      return;
    }

    const customer = state.customers.find((c) => c.id === project.customerId) || null;
    const members = state.project_members
      .filter((m) => m.projectId === project.id)
      .map((m) => {
        const u = state.users.find((x) => x.id === m.userId);
        return {
          ...m,
          user: u ? enterpriseDb.sanitizeUser(u) : null,
        };
      });
    const charter = state.project_charters.find((ch) => ch.projectId === project.id) || null;
    const milestones = state.project_milestones
      .filter((ms) => ms.projectId === project.id)
      .sort((a, b) => a.phaseNumber - b.phaseNumber);
    const sprints = state.sprints.filter((sp) => sp.projectId === project.id);
    const stories = state.stories.filter((st) => st.projectId === project.id);
    const risks = state.project_risks.filter((rk) => rk.projectId === project.id);
    const actionPlans = state.action_plans.filter((ap) => ap.projectId === project.id);
    const snapshots = state.cmdb_snapshots.filter((sn) => sn.projectId === project.id);
    const projectAudit = state.audit_logs.filter(
      (al) => al.entityId === project.id || (al.details && (al.details as any).projectId === project.id),
    );

    res.json({
      success: true,
      data: {
        project,
        customer,
        members,
        charter,
        milestones,
        sprints,
        stories,
        risks,
        actionPlans,
        snapshots,
        auditLogs: projectAudit.slice(0, 50),
      },
    });
  });

  // Project Members (RBAC Assignment by Admin or Project Manager)
  router.post(
    '/projects/:id/members',
    requireAuth,
    requirePermission('canAssignProjectRoles'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      const userId = String(req.body?.userId || '').trim();
      const projectRole = (req.body?.projectRole || 'cmdb_consultant') as ProjectRole;
      const targetUser = state.users.find((u) => u.id === userId && u.status === 'approved');
      if (!targetUser) {
        res.status(404).json({ success: false, message: 'Approved user not found.' });
        return;
      }

      const existing = state.project_members.find((m) => m.projectId === project.id && m.userId === userId);
      if (existing) {
        existing.projectRole = projectRole;
        existing.assignedBy = req.authUser!.id;
        existing.assignedAt = new Date().toISOString();
      } else {
        state.project_members.push({
          id: newUuid(),
          projectId: project.id,
          userId,
          projectRole,
          assignedBy: req.authUser!.id,
          assignedAt: new Date().toISOString(),
        });
      }

      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'PROJECT_MEMBER_ASSIGNED',
        entityType: 'project_members',
        entityId: project.id,
        details: { projectId: project.id, userEmail: targetUser.email, projectRole },
        ipAddress: getClientIp(req),
      });

      res.json({ success: true });
    },
  );

  router.delete(
    '/projects/:id/members/:memberId',
    requireAuth,
    requirePermission('canAssignProjectRoles'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const idx = state.project_members.findIndex(
        (m) => m.id === req.params.memberId && m.projectId === req.params.id,
      );
      if (idx === -1) {
        res.status(404).json({ success: false, message: 'Project member not found.' });
        return;
      }
      const [removed] = state.project_members.splice(idx, 1);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'PROJECT_MEMBER_REMOVED',
        entityType: 'project_members',
        entityId: req.params.id,
        details: { projectId: req.params.id, removedUserId: removed.userId },
        ipAddress: getClientIp(req),
      });
      res.json({ success: true });
    },
  );

  // Project Charter
  router.put(
    '/projects/:id/charter',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, CHARTER_SPEC);
      if (!checked) return;
      const ts = new Date().toISOString();
      let charter = state.project_charters.find((c) => c.projectId === project.id);
      if (!charter) {
        charter = {
          id: newUuid(),
          projectId: project.id,
          executiveSummary: '',
          businessCase: '',
          objectives: [],
          inScope: [],
          outOfScope: [],
          successCriteria: [],
          sponsorName: '',
          signoffStatus: 'draft',
          signedOffAt: null,
          updatedBy: req.authUser!.id,
          updatedAt: ts,
        };
        state.project_charters.push(charter);
      }

      const { signoffStatus, ...rest } = checked.values as Record<string, any>;
      Object.assign(charter, rest);
      if (signoffStatus !== undefined) {
        charter.signoffStatus = signoffStatus;
        if (charter.signoffStatus === 'approved' && !charter.signedOffAt) {
          charter.signedOffAt = ts;
        }
      }
      charter.updatedBy = req.authUser!.id;
      charter.updatedAt = ts;

      auditChange(req, 'PROJECT_CHARTER_UPDATED', 'project_charters', project.id, {
        projectId: project.id,
        signoffStatus: charter.signoffStatus,
        fields: checked.fields,
      });

      res.json({ success: true, data: charter });
    },
  );

  // Project Milestones
  router.post(
    '/projects/:id/milestones',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.project_milestones, req.authUser!.id);
      if (!idem) return;
      if (!parsePatchOrReply(res, req.body || {}, MILESTONE_SPEC)) return;
      const phaseNum = Number(req.body?.phaseNumber || 1);
      const ms = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        projectId: project.id,
        phaseNumber: (phaseNum >= 1 && phaseNum <= 4 ? phaseNum : 1) as 1 | 2 | 3 | 4,
        title: String(req.body?.title || 'New Milestone').trim(),
        description: String(req.body?.description || '').trim(),
        ownerId: String(req.body?.ownerId || req.authUser!.id),
        startDate: String(req.body?.startDate || project.startDate),
        dueDate: String(req.body?.dueDate || project.targetEndDate),
        progressPct: Math.max(0, Math.min(100, Number(req.body?.progressPct || 0))),
        status: (['not_started', 'in_progress', 'completed', 'at_risk'].includes(req.body?.status)
          ? req.body.status
          : 'not_started') as 'not_started' | 'in_progress' | 'completed' | 'at_risk',
        deliverablesSummary: String(req.body?.deliverablesSummary || '').trim(),
      };
      state.project_milestones.push(ms);
      auditChange(req, 'MILESTONE_CREATED', 'project_milestones', ms.id, { projectId: project.id, title: ms.title });
      res.status(201).json({ success: true, data: ms });
    },
  );

  router.patch(
    '/milestones/:id',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const ms = enterpriseDb.getState().project_milestones.find((m) => m.id === req.params.id);
      if (!ms) {
        res.status(404).json({ success: false, message: 'Milestone not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, ms.projectId)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, MILESTONE_SPEC);
      if (!checked) return;
      const v = checked.values;
      const dateError = checkDateRange(v.startDate ?? ms.startDate, v.dueDate ?? ms.dueDate, 'Start date', 'Due date');
      if (dateError) {
        sendFieldError(res, 400, 'dueDate', dateError);
        return;
      }
      if (checked.fields.length === 0) {
        res.json({ success: true, data: ms });
        return;
      }
      Object.assign(ms, v);
      ms.updatedAt = new Date().toISOString();
      auditChange(req, 'MILESTONE_UPDATED', 'project_milestones', ms.id, {
        projectId: ms.projectId,
        status: ms.status,
        fields: checked.fields,
      });
      res.json({ success: true, data: ms });
    },
  );

  // Sprints
  router.post(
    '/projects/:id/sprints',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.sprints, req.authUser!.id);
      if (!idem) return;
      if (!parsePatchOrReply(res, req.body || {}, SPRINT_SPEC)) return;
      const sprintDateError = checkDateRange(req.body?.startDate, req.body?.endDate, 'Sprint start date', 'Sprint end date');
      if (sprintDateError) {
        sendFieldError(res, 400, 'endDate', sprintDateError);
        return;
      }
      const sprint = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        projectId: project.id,
        name: String(req.body?.name || `Sprint ${state.sprints.length + 1}`).trim(),
        goal: String(req.body?.goal || '').trim(),
        startDate: String(req.body?.startDate || new Date().toISOString().slice(0, 10)),
        endDate: String(req.body?.endDate || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)),
        status: (['planned', 'active', 'completed'].includes(req.body?.status) ? req.body.status : 'planned') as
          | 'planned'
          | 'active'
          | 'completed',
        velocityTarget: Number(req.body?.velocityTarget ?? 0),
        createdAt: new Date().toISOString(),
      };
      state.sprints.push(sprint);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'SPRINT_CREATED',
        entityType: 'sprints',
        entityId: sprint.id,
        details: { projectId: project.id, name: sprint.name },
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ success: true, data: sprint });
    },
  );

  router.patch(
    '/sprints/:id',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const sp = enterpriseDb.getState().sprints.find((s) => s.id === req.params.id);
      if (!sp) {
        res.status(404).json({ success: false, message: 'Sprint not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, sp.projectId)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, SPRINT_SPEC);
      if (!checked) return;
      const v = checked.values;
      const dateError = checkDateRange(v.startDate ?? sp.startDate, v.endDate ?? sp.endDate, 'Sprint start date', 'Sprint end date');
      if (dateError) {
        sendFieldError(res, 400, 'endDate', dateError);
        return;
      }
      if (checked.fields.length === 0) {
        res.json({ success: true, data: sp });
        return;
      }
      Object.assign(sp, v);
      sp.updatedAt = new Date().toISOString();
      auditChange(req, 'SPRINT_UPDATED', 'sprints', sp.id, { projectId: sp.projectId, status: sp.status, fields: checked.fields });
      res.json({ success: true, data: sp });
    },
  );

  // Stories / Kanban / Scrum Backlog
  router.get('/stories', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const visible = enterpriseDb
      .getState()
      .stories.filter((s) => canAccessProject(user, s.projectId));
    res.json({ success: true, data: visible });
  });

  router.post(
    '/projects/:id/stories',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, project.id)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.stories, req.authUser!.id);
      if (!idem) return;
      const title = String(req.body?.title || '').trim();
      if (!title) {
        sendFieldError(res, 400, 'title', 'Story title is required.');
        return;
      }
      if (!parsePatchOrReply(res, req.body || {}, STORY_SPEC)) return;
      const ts = new Date().toISOString();
      const existingCount = state.stories.filter((s) => s.projectId === project.id).length;
      const prefix = project.code.split('-')[1] || 'ST';
      const story = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        projectId: project.id,
        sprintId: req.body?.sprintId ? String(req.body.sprintId) : null,
        epic: String(req.body?.epic || 'General Delivery').trim(),
        storyKey: `${prefix}-${101 + existingCount}`,
        title,
        description: String(req.body?.description || '').trim(),
        type: (['story', 'task', 'bug', 'spike', 'deliverable'].includes(req.body?.type)
          ? req.body.type
          : 'story') as StoryType,
        status: (['backlog', 'todo', 'in_progress', 'in_review', 'done'].includes(req.body?.status)
          ? req.body.status
          : 'backlog') as StoryStatus,
        priority: (['critical', 'high', 'medium', 'low'].includes(req.body?.priority)
          ? req.body.priority
          : 'medium') as StoryPriority,
        storyPoints: Number(req.body?.storyPoints || 3),
        assigneeId: req.body?.assigneeId ? String(req.body.assigneeId) : null,
        acceptanceCriteria: Array.isArray(req.body?.acceptanceCriteria)
          ? req.body.acceptanceCriteria.map(String)
          : [],
        csdmDomain: String(req.body?.csdmDomain || 'operate'),
        dueDate: req.body?.dueDate ? String(req.body.dueDate) : null,
        createdBy: req.authUser!.id,
        createdAt: ts,
        updatedAt: ts,
      };
      state.stories.unshift(story);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'STORY_CREATED',
        entityType: 'stories',
        entityId: story.id,
        details: { projectId: project.id, storyKey: story.storyKey, title: story.title },
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ success: true, data: story });
    },
  );

  router.patch(
    '/stories/:id',
    requireAuth,
    requirePermission('canUpdateAssignedStories'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const story = state.stories.find((s) => s.id === req.params.id);
      if (!story) {
        res.status(404).json({ success: false, message: 'Story not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, story.projectId)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }

      const perms = ROLE_PERMISSIONS_MATRIX[req.authUser!.role];
      const checked = parsePatchOrReply(res, req.body || {}, STORY_SPEC);
      if (!checked) return;
      // CMDB Consultants may only move a story (status); PM/Admin can update every field.
      // A field the caller may not change is refused, not silently dropped.
      const forbidden = perms.canManageSdlc ? [] : checked.fields.filter((f) => f !== 'status');
      if (forbidden.length) {
        sendFieldError(res, 403, forbidden[0], 'Your role can only change the status of a story.');
        return;
      }
      const v = checked.values;
      if (typeof v.sprintId === 'string' && !state.sprints.some((sp) => sp.id === v.sprintId && sp.projectId === story.projectId)) {
        sendFieldError(res, 400, 'sprintId', 'Sprint must belong to this project.');
        return;
      }
      if (typeof v.assigneeId === 'string' && !state.users.some((u) => u.id === v.assigneeId)) {
        sendFieldError(res, 400, 'assigneeId', 'Assignee must be an existing user.');
        return;
      }
      if (checked.fields.length === 0) {
        res.json({ success: true, data: story });
        return;
      }
      Object.assign(story, v);
      story.updatedAt = new Date().toISOString();

      auditChange(req, 'STORY_UPDATED', 'stories', story.id, {
        projectId: story.projectId,
        storyKey: story.storyKey,
        status: story.status,
        fields: checked.fields,
      });

      res.json({ success: true, data: story });
    },
  );

  router.delete(
    '/stories/:id',
    requireAuth,
    requirePermission('canManageSdlc'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const idx = state.stories.findIndex((s) => s.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ success: false, message: 'Story not found.' });
        return;
      }
      const [removed] = state.stories.splice(idx, 1);
      enterpriseDb.appendAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.role,
        action: 'STORY_DELETED',
        entityType: 'stories',
        entityId: removed.id,
        details: { projectId: removed.projectId, storyKey: removed.storyKey },
        ipAddress: getClientIp(req),
      });
      res.json({ success: true });
    },
  );

  // Risks & Action Plans
  router.get('/risks', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const visible = enterpriseDb
      .getState()
      .project_risks.filter((r) => canAccessProject(user, r.projectId));
    res.json({ success: true, data: visible });
  });

  router.post(
    '/projects/:id/risks',
    requireAuth,
    requirePermission('canUpdateAssignedStories'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, project.id)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.project_risks, req.authUser!.id);
      if (!idem) return;
      if (!parsePatchOrReply(res, req.body || {}, RISK_SPEC)) return;
      const likelihood = Math.max(1, Math.min(5, Number(req.body?.likelihood || 3))) as 1 | 2 | 3 | 4 | 5;
      const impact = Math.max(1, Math.min(5, Number(req.body?.impact || 3))) as 1 | 2 | 3 | 4 | 5;
      const risk = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        projectId: project.id,
        riskKey: `RSK-${String(state.project_risks.length + 1).padStart(3, '0')}`,
        title: String(req.body?.title || 'Untitled Risk').trim(),
        category: (req.body?.category || 'Architecture') as any,
        likelihood,
        impact,
        severityScore: likelihood * impact,
        mitigationPlan: String(req.body?.mitigationPlan || '').trim(),
        ownerId: String(req.body?.ownerId || req.authUser!.id),
        status: 'open' as const,
        createdAt: new Date().toISOString(),
      };
      state.project_risks.unshift(risk);
      auditChange(req, 'RISK_CREATED', 'project_risks', risk.id, { projectId: project.id, riskKey: risk.riskKey, title: risk.title });
      res.status(201).json({ success: true, data: risk });
    },
  );

  router.patch(
    '/risks/:id',
    requireAuth,
    requirePermission('canUpdateAssignedStories'),
    (req: AuthenticatedRequest, res) => {
      const risk = enterpriseDb.getState().project_risks.find((r) => r.id === req.params.id);
      if (!risk) {
        res.status(404).json({ success: false, message: 'Risk not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, risk.projectId)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, RISK_SPEC);
      if (!checked) return;
      if (checked.fields.length === 0) {
        res.json({ success: true, data: risk });
        return;
      }
      Object.assign(risk, checked.values);
      risk.severityScore = risk.likelihood * risk.impact;
      risk.updatedAt = new Date().toISOString();
      auditChange(req, 'RISK_UPDATED', 'project_risks', risk.id, {
        projectId: risk.projectId,
        riskKey: risk.riskKey,
        status: risk.status,
        fields: checked.fields,
      });
      res.json({ success: true, data: risk });
    },
  );

  router.get('/action-plans', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const visible = enterpriseDb
      .getState()
      .action_plans.filter((a) => canAccessProject(user, a.projectId));
    res.json({ success: true, data: visible });
  });

  router.post(
    '/projects/:id/action-plans',
    requireAuth,
    requirePermission('canUpdateAssignedStories'),
    (req: AuthenticatedRequest, res) => {
      const state = enterpriseDb.getState();
      const project = state.projects.find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ success: false, message: 'Project not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, project.id)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const idem = handleIdempotentCreate(req, res, state.action_plans, req.authUser!.id);
      if (!idem) return;
      if (!String(req.body?.title || '').trim()) {
        sendFieldError(res, 400, 'title', 'Action title is required.');
        return;
      }
      if (!parsePatchOrReply(res, req.body || {}, ACTION_PLAN_SPEC)) return;
      const plan = {
        id: newUuid(),
        ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(req.authUser!.id, idem.key) } : {}),
        projectId: project.id,
        title: String(req.body?.title || '').trim(),
        category: (req.body?.category || 'CSDM Alignment') as any,
        priority: (req.body?.priority || 'high') as StoryPriority,
        ownerId: String(req.body?.ownerId || req.authUser!.id),
        dueDate: String(req.body?.dueDate || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)),
        status: 'open' as const,
        csdmTableRef: String(req.body?.csdmTableRef || 'cmdb_ci'),
        createdAt: new Date().toISOString(),
      };
      state.action_plans.unshift(plan);
      auditChange(req, 'ACTION_PLAN_CREATED', 'action_plans', plan.id, { projectId: project.id, title: plan.title });
      res.status(201).json({ success: true, data: plan });
    },
  );

  router.patch(
    '/action-plans/:id',
    requireAuth,
    requirePermission('canUpdateAssignedStories'),
    (req: AuthenticatedRequest, res) => {
      const ap = enterpriseDb.getState().action_plans.find((a) => a.id === req.params.id);
      if (!ap) {
        res.status(404).json({ success: false, message: 'Action plan not found.' });
        return;
      }
      if (!canAccessProject(req.authUser!, ap.projectId)) {
        res.status(403).json({ success: false, message: 'Access denied for this project.' });
        return;
      }
      const checked = parsePatchOrReply(res, req.body || {}, ACTION_PLAN_SPEC);
      if (!checked) return;
      if (checked.fields.length === 0) {
        res.json({ success: true, data: ap });
        return;
      }
      Object.assign(ap, checked.values);
      ap.updatedAt = new Date().toISOString();
      auditChange(req, 'ACTION_PLAN_UPDATED', 'action_plans', ap.id, {
        projectId: ap.projectId,
        status: ap.status,
        fields: checked.fields,
      });
      res.json({ success: true, data: ap });
    },
  );

  // =========================================================
  // 5. ADMIN DATABASE EXPLORER, POSTGRESQL 16 EXPORTS & AZURE CONFIG
  // =========================================================
  router.get('/database/schema', requireAuth, requirePermission('canManageAzureAndDb'), (_req, res) => {
    const state = enterpriseDb.getState();
    const tables = enterpriseDb.getSchemaMetadata();
    const previews: Record<string, unknown[]> = {
      users: state.users.slice(0, 10).map((u) => enterpriseDb.sanitizeUser(u)),
      access_requests: state.access_requests.slice(0, 10),
      customers: state.customers.slice(0, 10),
      projects: state.projects.slice(0, 10),
      project_members: state.project_members.slice(0, 10),
      project_charters: state.project_charters.slice(0, 10),
      project_milestones: state.project_milestones.slice(0, 10),
      sprints: state.sprints.slice(0, 10),
      stories: state.stories.slice(0, 10),
      project_risks: state.project_risks.slice(0, 10),
      action_plans: state.action_plans.slice(0, 10),
      azure_environment_config: state.azure_environment_config.slice(0, 10),
      audit_logs: state.audit_logs.slice(0, 10),
      cmdb_snapshots: state.cmdb_snapshots.slice(0, 10),
      customer_table_exceptions: (state.customer_table_exceptions || []).slice(0, 10),
      customer_scenarios: (state.customer_scenarios || []).slice(0, 10),
      servicenow_instances: (state.servicenow_instances || []).slice(0, 10).map((inst) => ({
        ...inst,
        sealedCredentials: '[REDACTED]',
      })),
      discovered_schema_registry: (state.discovered_schema_registry || []).slice(0, 10),
      schema_telemetry_profiles: (state.schema_telemetry_profiles || []).slice(0, 10),
      policy_enforcement_logs: (state.policy_enforcement_logs || []).slice(0, 10),
    };

    res.json({
      success: true,
      meta: {
        schemaVersion: state.schemaVersion,
        currentEngine: state.engine,
        targetEngine: state.targetEngine,
        totalTables: tables.length,
        totalRecords: tables.reduce((acc, t) => acc + t.rowCount, 0),
        databaseUrlConfigured: Boolean((process.env.DATABASE_URL || '').trim()),
      },
      tables,
      previews,
    });
  });

  router.get('/database/export/schema.sql', requireAuth, requirePermission('canManageAzureAndDb'), (req: AuthenticatedRequest, res) => {
    const sql = enterpriseDb.generatePostgresSchemaSql();
    enterpriseDb.appendAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'POSTGRES_SCHEMA_EXPORTED',
      entityType: 'database',
      entityId: '01_schema_postgres16.sql',
      details: { bytes: sql.length },
      ipAddress: getClientIp(req),
    });
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="01_schema_postgres16.sql"');
    res.send(sql);
  });

  router.get('/database/export/data.sql', requireAuth, requirePermission('canManageAzureAndDb'), (req: AuthenticatedRequest, res) => {
    const sql = enterpriseDb.generatePostgresDataDumpSql();
    enterpriseDb.appendAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'POSTGRES_DATA_EXPORTED',
      entityType: 'database',
      entityId: '02_data_dump_postgres16.sql',
      details: { bytes: sql.length },
      ipAddress: getClientIp(req),
    });
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="02_data_dump_postgres16.sql"');
    res.send(sql);
  });

  router.get('/database/export/combined.sql', requireAuth, requirePermission('canManageAzureAndDb'), (req: AuthenticatedRequest, res) => {
    const combined =
      enterpriseDb.generatePostgresSchemaSql() + '\n\n' + enterpriseDb.generatePostgresDataDumpSql();
    enterpriseDb.appendAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'POSTGRES_COMBINED_EXPORTED',
      entityType: 'database',
      entityId: 'azure_postgres16_full_migration.sql',
      details: { bytes: combined.length },
      ipAddress: getClientIp(req),
    });
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="azure_postgres16_full_migration.sql"');
    res.send(combined);
  });

  router.get('/database/export/snapshot.json', requireAuth, requirePermission('canManageAzureAndDb'), (_req, res) => {
    const state = enterpriseDb.getState();
    const safeSnapshot = {
      ...state,
      users: state.users.map((u) => enterpriseDb.sanitizeUser(u)),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="enterprise_db_snapshot.json"');
    res.send(JSON.stringify(safeSnapshot, null, 2));
  });

  router.get('/database/export/azure-runbook.md', requireAuth, requirePermission('canManageAzureAndDb'), (_req, res) => {
    const md = enterpriseDb.generateAzureMigrationRunbook();
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="AZURE_MIGRATION_RUNBOOK.md"');
    res.send(md);
  });

  router.get('/azure/config', requireAuth, requirePermission('canManageAzureAndDb'), (_req, res) => {
    const config = enterpriseDb.getState().azure_environment_config[0] || null;
    res.json({
      success: true,
      data: config,
      runtimeEnv: {
        nodeVersion: process.version,
        entraIdSecretBound: isEntraIdConfigured(),
        databaseUrlBound: Boolean((process.env.DATABASE_URL || '').trim()),
        aiEngineBound: isServerAiConfigured(),
        servicenowCredsBound: Boolean(
          (process.env.SERVICENOW_USERNAME || '').trim() && (process.env.SERVICENOW_PASSWORD || '').trim(),
        ),
      },
    });
  });

  router.put('/azure/config', requireAuth, requirePermission('canManageAzureAndDb'), (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const cfg = state.azure_environment_config[0];
    if (!cfg) {
      res.status(404).json({ success: false, message: 'Azure config record not found.' });
      return;
    }

    const checked = parsePatchOrReply(res, req.body || {}, AZURE_SPEC);
    if (!checked) return;
    if (checked.fields.length === 0) {
      res.json({ success: true, data: cfg });
      return;
    }
    Object.assign(cfg, checked.values);
    cfg.updatedBy = req.authUser!.id;
    cfg.updatedAt = new Date().toISOString();

    enterpriseDb.appendAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'AZURE_ENVIRONMENT_UPDATED',
      entityType: 'azure_environment_config',
      entityId: cfg.id,
      details: {
        resourceGroup: cfg.resourceGroup,
        appServiceName: cfg.appServiceName,
        postgresHost: cfg.postgresHost,
        enforce2fa: cfg.enforce2fa,
        fields: checked.fields,
      },
      ipAddress: getClientIp(req),
    });

    res.json({ success: true, data: cfg });
  });

  registerLifecycleRoutes(router, { requireAuth, canAccessProject, auditChange });

  return router;
}
