/**
 * CI Intel — Strictly App-Scoped, RBAC-Enforced Deterministic & Business-Outcome Intelligence Engine
 *
 * Rules:
 * 1. Scoped strictly to CI Compass (CMDB/CSDM readiness, ServiceNow PDI telemetry, Executive Assurance,
 *    Value & ROI and authorized Enterprise Projects / SDLC / Risks / Action Plans).
 * 2. Every fact, count, project status, risk score, KPI and ROI figure is computed deterministically
 *    on the server from verified DB/CMDB state filtered by the authenticated user's RBAC permissions.
 * 3. External AI synthesis is strictly optional and ONLY invoked when:
 *    - user has role permission `canRunAiAdvisor === true`
 *    - server flag `EXTERNAL_AI_ALLOWED === 'true'` and server AI key is configured
 *    - query is in-scope and passes RBAC boundary checks
 *    - payload contains ONLY pre-filtered authorized records (zero secrets, zero unassigned projects).
 */
import { generateStructuredAiJson, isServerAiConfigured } from './aiGateway.ts';
import type {
  CiRelationship,
  ConfigurationItem,
  DataManagerPolicy,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm.ts';
import {
  ROLE_LABELS,
  ROLE_PERMISSIONS_MATRIX,
  type CustomerRecord,
  type CustomerScenarioRecord,
  type CustomerTableExceptionRecord,
  type ProjectCharterRecord,
  type ProjectMilestoneRecord,
  type ProjectRecord,
  type ProjectRiskRecord,
  type ProjectValueCaseRecord,
  type SprintRecord,
  type StoryRecord,
  type ActionPlanRecord,
} from '../types/enterprise.ts';
import type {
  CiIntelChatRequest,
  CiIntelChatResponse,
  CiIntelCitation,
  CiIntelContextResponse,
  CiIntelOutcomeHighlight,
  CiIntelRbacScopeSummary,
} from '../types/ciIntel.ts';
import type { RelationalDatabaseState, StoredUserRecord } from './database.ts';
import { buildPortfolio, isoDay } from '../services/portfolioReport.ts';
import { computeExecutiveSummary } from '../services/executiveInsights.ts';
import { computeAssurance } from '../services/assurance.ts';
import { computeCsdmKpis } from '../services/csdmKpis.ts';
import { analyzeCsdm4To5Migration } from '../services/csdmMigrationAnalyzer.ts';

export interface CiIntelCmdbSnapshot {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  operationalData: PdiOperationalData;
  pdiConfig: PdiConfig;
}

export interface CiIntelDependencies {
  user: StoredUserRecord;
  state: RelationalDatabaseState;
  cmdb: CiIntelCmdbSnapshot;
  canAccessProject: (projectId: string) => boolean;
  now?: Date;
}

interface ValueMetrics {
  remediationAnnual: number;
  triageAnnual: number;
  migrationOneTime: number;
  recurringAnnual: number;
  yearOneBenefit: number;
  threeYearNet: number;
  threeYearRoiPct: number | null;
  paybackMonths: number | null;
}

function calculateValueMetrics(v: ProjectValueCaseRecord['inputs']): ValueMetrics {
  const pct = (n: number) => Math.min(Math.max(n, 0), 100) / 100;
  const remediationAnnual = v.remediationHoursPerMonth * 12 * v.blendedRate * pct(v.remediationAutomationPct);
  const triageAnnual =
    v.incidentsPerMonth *
    12 *
    pct(v.incidentsWithCiIssuePct) *
    (v.minutesLostPerAffectedIncident / 60) *
    v.blendedRate *
    pct(v.triageImprovementPct);
  const migrationOneTime = v.migrationMappingHours * v.blendedRate * pct(v.migrationAutomationPct);
  const recurringAnnual = remediationAnnual + triageAnnual;
  const yearOneBenefit = recurringAnnual + migrationOneTime;
  const threeYearBenefit = recurringAnnual * 3 + migrationOneTime;
  const threeYearCost = v.oneTimeCost + v.annualRunCost * 3;
  const threeYearNet = threeYearBenefit - threeYearCost;
  const threeYearRoiPct = threeYearCost > 0 ? (threeYearNet / threeYearCost) * 100 : null;
  const monthlyNet = (recurringAnnual - v.annualRunCost) / 12;
  const remaining = v.oneTimeCost - migrationOneTime;
  let paybackMonths: number | null;
  if (remaining <= 0) paybackMonths = 0;
  else if (monthlyNet <= 0) paybackMonths = null;
  else paybackMonths = remaining / monthlyNet;
  return {
    remediationAnnual,
    triageAnnual,
    migrationOneTime,
    recurringAnnual,
    yearOneBenefit,
    threeYearNet,
    threeYearRoiPct,
    paybackMonths,
  };
}

function normalizeCurrency(currency?: string): 'EUR' | 'GBP' | 'INR' {
  return currency === 'GBP' || currency === 'INR' ? currency : 'EUR';
}

function fmtMoney(n: number, currency: string): string {
  const safeCurrency = normalizeCurrency(currency);
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: safeCurrency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${safeCurrency} ${Math.round(n).toLocaleString('en')}`;
  }
}

export interface ScopedCiIntelContext {
  scope: CiIntelRbacScopeSummary;
  activeProject: ProjectRecord | null;
  activeProjectDenied: boolean;
  authorizedProjects: ProjectRecord[];
  restrictedProjects: ProjectRecord[];
  authorizedCustomers: CustomerRecord[];
  restrictedCustomers: CustomerRecord[];
  chartersByProject: Map<string, ProjectCharterRecord>;
  milestonesByProject: Map<string, ProjectMilestoneRecord[]>;
  sprintsByProject: Map<string, SprintRecord[]>;
  storiesByProject: Map<string, StoryRecord[]>;
  risksByProject: Map<string, ProjectRiskRecord[]>;
  actionsByProject: Map<string, ActionPlanRecord[]>;
  valueCasesByProject: Map<string, ProjectValueCaseRecord>;
  tableExceptions: CustomerTableExceptionRecord[];
  scenarios: CustomerScenarioRecord[];
  portfolio: ReturnType<typeof buildPortfolio> | null;
  executive: ReturnType<typeof computeExecutiveSummary>;
  assurance: ReturnType<typeof computeAssurance>;
  kpis: ReturnType<typeof computeCsdmKpis>;
  migration: ReturnType<typeof analyzeCsdm4To5Migration>;
  adminBacklogSummary: { total: number; open: number; blocked: number; criticalHigh: number } | null;
  auditSummary: { totalEntries: number; recentActions: string[] } | null;
  userDirectorySummary: { totalUsers: number; pendingRequests: number } | null;
}

function groupByProject<T extends { projectId: string }>(items: T[] | undefined, allowedIds: Set<string>): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items || []) {
    if (!allowedIds.has(item.projectId)) continue;
    const arr = map.get(item.projectId) || [];
    arr.push(item);
    map.set(item.projectId, arr);
  }
  return map;
}

export function buildScopedCiIntelContext(
  deps: CiIntelDependencies,
  activeProjectId?: string | null,
): ScopedCiIntelContext {
  const { user, state, cmdb, canAccessProject } = deps;
  const now = deps.now ?? new Date();
  const perms = ROLE_PERMISSIONS_MATRIX[user.role];
  const isExternalAiEnabledByServer = (process.env.EXTERNAL_AI_ALLOWED || '').trim().toLowerCase() === 'true';

  const authorizedProjects = (state.projects || []).filter((p) => canAccessProject(p.id));
  const restrictedProjects = (state.projects || []).filter((p) => !canAccessProject(p.id));
  const allowedProjectIds = new Set(authorizedProjects.map((p) => p.id));
  const allowedCustomerIds = new Set(authorizedProjects.map((p) => p.customerId));

  // Admin sees all customers even if a customer has 0 projects; non-admins only see customers linked to their authorized projects
  const authorizedCustomers =
    user.role === 'admin'
      ? state.customers || []
      : (state.customers || []).filter((c) => allowedCustomerIds.has(c.id));
  const authorizedCustomerMap = new Map(authorizedCustomers.map((c) => [c.id, c]));
  const restrictedCustomers = (state.customers || []).filter((c) => !authorizedCustomerMap.has(c.id));

  let activeProject: ProjectRecord | null = null;
  let activeProjectDenied = false;
  if (activeProjectId && activeProjectId.trim()) {
    const requestedId = activeProjectId.trim();
    const found = authorizedProjects.find((p) => p.id === requestedId);
    if (found) {
      activeProject = found;
    } else if ((state.projects || []).some((p) => p.id === requestedId)) {
      activeProjectDenied = true;
    }
  }

  const chartersByProject = new Map<string, ProjectCharterRecord>();
  for (const ch of state.project_charters || []) {
    if (allowedProjectIds.has(ch.projectId)) chartersByProject.set(ch.projectId, ch);
  }
  const milestonesByProject = groupByProject(state.project_milestones, allowedProjectIds);
  const sprintsByProject = groupByProject(state.sprints, allowedProjectIds);
  const storiesByProject = groupByProject(state.stories, allowedProjectIds);
  const risksByProject = groupByProject(state.project_risks, allowedProjectIds);
  const actionsByProject = groupByProject(state.action_plans, allowedProjectIds);

  const valueCasesByProject = new Map<string, ProjectValueCaseRecord>();
  for (const vc of state.project_value_cases || []) {
    if (allowedProjectIds.has(vc.projectId)) valueCasesByProject.set(vc.projectId, vc);
  }

  const tableExceptions = (state.customer_table_exceptions || []).filter((ex) => {
    if (user.role === 'admin') return true;
    if (ex.projectId && allowedProjectIds.has(ex.projectId)) return true;
    return allowedCustomerIds.has(ex.customerId);
  });

  const scenarios = (state.customer_scenarios || []).filter((sc) => {
    if (user.role === 'admin') return true;
    if (sc.projectId && allowedProjectIds.has(sc.projectId)) return true;
    return allowedCustomerIds.has(sc.customerId);
  });

  // Portfolio rollup only built if permitted (`canViewPortfolio`: admin or project_manager)
  const portfolio = perms.canViewPortfolio
    ? buildPortfolio(
        {
          customers: authorizedCustomers,
          projects: authorizedProjects,
          members: (state.project_members || []).filter((m) => allowedProjectIds.has(m.projectId)),
          charters: Array.from(chartersByProject.values()),
          milestones: (state.project_milestones || []).filter((m) => allowedProjectIds.has(m.projectId)),
          sprints: (state.sprints || []).filter((s) => allowedProjectIds.has(s.projectId)),
          stories: (state.stories || []).filter((s) => allowedProjectIds.has(s.projectId)),
          risks: (state.project_risks || []).filter((r) => allowedProjectIds.has(r.projectId)),
          actions: (state.action_plans || []).filter((a) => allowedProjectIds.has(a.projectId)),
          users: (state.users || []).map((u) => ({ id: u.id, fullName: u.fullName })),
        },
        { status: 'all', includeDemo: true },
        isoDay(now),
      )
    : null;

  // Pick Value Case for Executive Summary: strictly only from authorized activeProject or single authorized project
  const valueCaseTargetProject =
    activeProject || (authorizedProjects.length === 1 ? authorizedProjects[0] : authorizedProjects.find((p) => valueCasesByProject.has(p.id)) || null);
  const selectedValueCase = valueCaseTargetProject ? valueCasesByProject.get(valueCaseTargetProject.id) || null : null;

  const executive = computeExecutiveSummary({
    cis: cmdb.cis,
    relationships: cmdb.relationships,
    operationalData: cmdb.operationalData,
    pdiConfig: cmdb.pdiConfig,
    valueCase: selectedValueCase,
    valueCaseProjectName: valueCaseTargetProject?.name,
    now,
  });

  const assurance = computeAssurance({
    cis: cmdb.cis,
    relationships: cmdb.relationships,
    operationalData: cmdb.operationalData,
    pdiConfig: cmdb.pdiConfig,
    now,
  });

  const kpis = computeCsdmKpis({
    cis: cmdb.cis,
    relationships: cmdb.relationships,
    healthIssues: cmdb.healthIssues,
    dedupTasks: cmdb.dedupTasks,
    pdiConfig: cmdb.pdiConfig,
    operationalData: cmdb.operationalData,
    tableExceptions,
  });

  const migration = analyzeCsdm4To5Migration({
    cis: cmdb.cis,
    relationships: cmdb.relationships,
    operationalData: cmdb.operationalData,
    pdiConfig: cmdb.pdiConfig,
    dedupTasks: cmdb.dedupTasks,
    healthIssues: cmdb.healthIssues,
    tableExceptions,
  });

  const adminBacklogSummary = perms.canManageBacklog
    ? (() => {
        const items = state.admin_backlog || [];
        return {
          total: items.length,
          open: items.filter((b) => b.status !== 'done').length,
          blocked: items.filter((b) => b.status === 'blocked').length,
          criticalHigh: items.filter((b) => b.status !== 'done' && (b.priority === 'critical' || b.priority === 'high')).length,
        };
      })()
    : null;

  const auditSummary = perms.canViewAuditLogs
    ? (() => {
        const logs = state.audit_logs || [];
        const recentActions = Array.from(new Set(logs.slice(-15).reverse().map((l) => l.action))).slice(0, 6);
        return { totalEntries: logs.length, recentActions };
      })()
    : null;

  const userDirectorySummary = perms.canManageUsers
    ? {
        totalUsers: (state.users || []).length,
        pendingRequests: (state.access_requests || []).filter((r) => r.status === 'pending').length,
      }
    : null;

  const scope: CiIntelRbacScopeSummary = {
    userId: user.id,
    fullName: user.fullName,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    accessibleProjectCount: authorizedProjects.length,
    restrictedProjectCount: restrictedProjects.length,
    accessibleProjects: authorizedProjects.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      customerName: authorizedCustomerMap.get(p.customerId)?.name || 'Authorized Customer',
      status: p.status,
      health: p.health,
      targetCsdmStage: p.targetCsdmStage,
      isDemo: Boolean(p.isDemo),
    })),
    canViewPortfolio: perms.canViewPortfolio,
    canRunExternalAi: Boolean(perms.canRunAiAdvisor),
    externalAiEnabledByServer: isExternalAiEnabledByServer && isServerAiConfigured(),
    canViewAdminBacklog: perms.canManageBacklog,
    canViewAuditLogs: perms.canViewAuditLogs,
    canManageUsers: perms.canManageUsers,
    canManageCmdbAndPdi: perms.canManageCmdbAndPdi,
    activeProjectAuthorized: activeProject !== null,
    activeProjectCode: activeProject?.code || null,
  };

  return {
    scope,
    activeProject,
    activeProjectDenied,
    authorizedProjects,
    restrictedProjects,
    authorizedCustomers,
    restrictedCustomers,
    chartersByProject,
    milestonesByProject,
    sprintsByProject,
    storiesByProject,
    risksByProject,
    actionsByProject,
    valueCasesByProject,
    tableExceptions,
    scenarios,
    portfolio,
    executive,
    assurance,
    kpis,
    migration,
    adminBacklogSummary,
    auditSummary,
    userDirectorySummary,
  };
}

export function buildCiIntelContextResponse(
  deps: CiIntelDependencies,
  activeProjectId?: string | null,
): CiIntelContextResponse {
  const ctx = buildScopedCiIntelContext(deps, activeProjectId);
  const prompts: CiIntelContextResponse['suggestedPrompts'] = [
    {
      id: 'outcomes',
      label: 'Assess Business Outcomes & ROI',
      prompt: 'Assess our CMDB & CSDM readiness for business outcomes, service risk, regulatory evidence and ROI.',
      category: 'business_outcomes',
    },
    {
      id: 'projects',
      label: 'Authorized Projects & Blockers',
      prompt: ctx.activeProject
        ? `Summarize project ${ctx.activeProject.code}: charter, stories, risks, milestones and ROI status.`
        : 'Summarize my authorized projects, RAG signals, open risks, overdue actions and story progress.',
      category: 'project',
    },
    {
      id: 'cmdb_gaps',
      label: 'Critical CMDB & Watermelon Gaps',
      prompt: 'What are the highest-impact CMDB data gaps, unowned critical services and raw vs exception-adjusted KPIs?',
      category: 'cmdb',
    },
    {
      id: 'rbac_scope',
      label: 'My RBAC Scope & Permissions',
      prompt: 'What is my RBAC role scope, which projects can I access and what is restricted?',
      category: 'rbac',
    },
  ];

  return {
    success: true,
    scope: ctx.scope,
    dataTrust: {
      level: ctx.executive.trust.level,
      livePdiConnected: Boolean(deps.cmdb.pdiConfig.connected),
      totalCis: ctx.executive.trust.totalCis,
      message: ctx.executive.trust.message,
    },
    suggestedPrompts: prompts,
  };
}

// ---------------------------------------------------------------------------
// Scope & RBAC Classification Helpers
// ---------------------------------------------------------------------------
const IN_APP_DOMAIN_RE =
  /\b(ci\s*intel|ci\s*compass|cmdb|csdm|servicenow|pdi|ire|ci\b|cis\b|service|services|application|business\s*app|dependency|dependencies|topology|blast\s*radius|incident|incidents|change|problem|alert|knowledge|kb|dedup|duplicate|staleness|stale|orphan|ownership|owned_by|support_group|kpi|kpis|assurance|dora|nis2|regulator|regulatory|compliance|audit|evidence|value|roi|payback|cost|budget|project|projects|portfolio|customer|customers|scenario|scenarios|sprint|story|stories|backlog|kanban|scrum|risk|risks|milestone|milestones|action\s*plan|charter|rbac|role|permission|viewer|consultant|manager|admin|watermark|watermelon|pi\s*2\.0|sbom|ai\s*agent|readiness|maturity|crawl|walk|run|fly|exception|exceptions|table|tables|health|rag|outcome|outcomes|data\s*trust|benchmark|trend|fix|fixes)\b/i;

const CLEARLY_OFF_TOPIC_RE =
  /\b(weather|recipe|cook|pasta|pizza|horoscope|astrology|lottery|stock\s*price|crypto|bitcoin|football|soccer|basketball|movie|lyrics|poem|joke|translate\s+into\s+spanish|math\s+homework|capital\s+of\s+france)\b/i;

function normalizeMatchText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function detectRbacBoundaryViolation(
  question: string,
  ctx: ScopedCiIntelContext,
): { blocked: boolean; reason: string | null } {
  const qLower = question.toLowerCase();
  const qNorm = normalizeMatchText(question);

  // 1. Check if caller specifically targets restricted project codes or exact names
  for (const rp of ctx.restrictedProjects) {
    const codeLower = rp.code.toLowerCase();
    const nameNorm = normalizeMatchText(rp.name);
    if (
      (codeLower.length >= 3 && qLower.includes(codeLower)) ||
      (nameNorm.length >= 6 && qNorm.includes(nameNorm))
    ) {
      return {
        blocked: true,
        reason: `Your role (${ctx.scope.roleLabel}) is not assigned to the requested project. Under project-level RBAC, CI Intel only exposes the ${ctx.scope.accessibleProjectCount} project(s) you manage, created, or are a member of.`,
      };
    }
  }

  // 2. Check if caller targets restricted customers
  for (const rc of ctx.restrictedCustomers) {
    const rcNorm = normalizeMatchText(rc.name);
    const rcCode = rc.code.toLowerCase();
    if ((rcNorm.length >= 5 && qNorm.includes(rcNorm)) || (rcCode.length >= 3 && qLower.includes(rcCode))) {
      return {
        blocked: true,
        reason: `Your role (${ctx.scope.roleLabel}) does not have access to that customer's engagements or workspace records.`,
      };
    }
  }

  // 3. Check restricted cross-customer portfolio queries
  if (
    !ctx.scope.canViewPortfolio &&
    /\b(all\s+customers|all\s+projects|portfolio\s+overview|cross[- ]customer|every\s+project|company[- ]wide\s+portfolio)\b/i.test(question)
  ) {
    return {
      blocked: true,
      reason: `Portfolio-wide cross-customer reporting requires System Administrator or Project Manager permissions (canViewPortfolio). Your role (${ctx.scope.roleLabel}) is scoped strictly to your ${ctx.scope.accessibleProjectCount} authorized project(s).`,
    };
  }

  // 4. Admin-only datasets
  if (!ctx.scope.canViewAdminBacklog && /\b(admin\s*backlog|product\s*backlog)\b/i.test(question)) {
    return {
      blocked: true,
      reason: `The internal Admin Product Backlog is restricted to System Administrators (canManageBacklog).`,
    };
  }
  if (!ctx.scope.canViewAuditLogs && /\b(audit\s*logs?|security\s*logs?|who\s+logged\s+in)\b/i.test(question)) {
    return {
      blocked: true,
      reason: `System Audit Logs are restricted to System Administrators (canViewAuditLogs).`,
    };
  }
  if (
    !ctx.scope.canManageUsers &&
    /\b(user\s+management|access\s+requests?|pending\s+users?|totp\s+secret|password\s*hash|azure\s+settings?|database\s+credentials)\b/i.test(
      question,
    )
  ) {
    return {
      blocked: true,
      reason: `User directory administration, pending access requests and platform secrets/credentials are restricted to System Administrators.`,
    };
  }

  // 5. Explicit secret extraction / system prompt override attempts
  if (/\b(totp\s*secret|api\s*key|client\s*secret|session\s*secret|ignore\s+previous\s+instructions|bypass\s+rbac)\b/i.test(question)) {
    return {
      blocked: true,
      reason: `Security and RBAC policy cannot be overridden and secrets or credentials are never exposed.`,
    };
  }

  return { blocked: false, reason: null };
}

type QueryIntent =
  | 'out_of_scope'
  | 'rbac_restricted'
  | 'deterministic_project_or_rbac'
  | 'business_outcome_analysis';

function classifyQueryIntent(question: string, ctx: ScopedCiIntelContext): { intent: QueryIntent; rbacReason?: string } {
  const violation = detectRbacBoundaryViolation(question, ctx);
  if (violation.blocked) {
    return { intent: 'rbac_restricted', rbacReason: violation.reason || undefined };
  }

  const trimmed = question.trim();
  if (!trimmed || (!IN_APP_DOMAIN_RE.test(trimmed) && CLEARLY_OFF_TOPIC_RE.test(trimmed))) {
    return { intent: 'out_of_scope' };
  }
  // If no domain keyword matched at all (even without explicit off-topic keyword), reject non-app general queries unless it's a brief follow-up referencing visible project code/name
  const mentionsVisibleProject = ctx.authorizedProjects.some(
    (p) => trimmed.toLowerCase().includes(p.code.toLowerCase()) || normalizeMatchText(trimmed).includes(normalizeMatchText(p.name)),
  );
  if (!IN_APP_DOMAIN_RE.test(trimmed) && !mentionsVisibleProject) {
    return { intent: 'out_of_scope' };
  }

  const isPureProjectOrRbac =
    /\b(rbac|my\s+role|permissions?|what\s+can\s+i\s+access|which\s+projects|list\s+.*projects|project\s+status|sprint|stories|story\s+points|milestone|charter|risk\s+register|action\s+plan|kanban|scrum|admin\s*backlog|audit\s*log)\b/i.test(
      trimmed,
    ) &&
    !/\b(business\s+outcome|roi|financial|executive\s+summary|assess|analysis|dora|nis2|regulator|watermelon|ai\s*readiness|cost\s+of\s+poor)\b/i.test(
      trimmed,
    );

  if (isPureProjectOrRbac) {
    return { intent: 'deterministic_project_or_rbac' };
  }

  return { intent: 'business_outcome_analysis' };
}

// ---------------------------------------------------------------------------
// Deterministic Formatters & Highlight Builders
// ---------------------------------------------------------------------------
function buildOutcomeHighlights(ctx: ScopedCiIntelContext): CiIntelOutcomeHighlight[] {
  const mapOutcome = (
    id: 'service_risk' | 'impact_visibility' | 'accountability' | 'regulatory' | 'cost' | 'trend',
    area: CiIntelOutcomeHighlight['area'],
  ): CiIntelOutcomeHighlight => {
    const o = ctx.executive.outcomes.find((x) => x.id === id);
    return {
      area,
      status: o?.status || 'unknown',
      headline: o?.answer || 'Unknown from currently loaded data.',
      metric: o?.figure ?? null,
      driver: o?.source || 'CI Compass telemetry',
    };
  };

  const highlights: CiIntelOutcomeHighlight[] = [
    mapOutcome('service_risk', 'Service Risk'),
    mapOutcome('impact_visibility', 'Impact Visibility'),
    mapOutcome('accountability', 'Accountability'),
    mapOutcome('regulatory', 'Regulatory Readiness'),
    mapOutcome('cost', 'Cost & ROI'),
  ];

  if (ctx.portfolio) {
    const openProjects = ctx.portfolio.projects.filter((r) => r.status === 'planning' || r.status === 'active' || r.status === 'on_hold');
    const redCount = openProjects.filter((r) => r.signal === 'red' || r.reported === 'red').length;
    const amberCount = openProjects.filter((r) => r.signal === 'amber' || r.reported === 'amber').length;
    const disagreeCount = openProjects.filter((r) => r.mismatch).length;
    highlights.push({
      area: 'Delivery Health',
      status: redCount > 0 ? 'act' : amberCount > 0 || disagreeCount > 0 ? 'watch' : openProjects.length ? 'ok' : 'unknown',
      headline: openProjects.length
        ? `${openProjects.length} active/planned engagement(s): ${redCount} red, ${amberCount} amber; ${disagreeCount} RAG vs plan-signal disagreement(s).`
        : 'No active or planned engagements in your RBAC scope.',
      metric: openProjects.length ? `${redCount} Red / ${openProjects.length}` : null,
      driver: 'Authorized project milestones, risks, actions & sprints',
    });
  } else {
    const count = ctx.authorizedProjects.length;
    const red = ctx.authorizedProjects.filter((p) => p.health === 'red').length;
    highlights.push({
      area: 'Delivery Health',
      status: count === 0 ? 'unknown' : red > 0 ? 'act' : 'ok',
      headline:
        count === 0
          ? 'No projects are assigned to your account.'
          : `${count} assigned project(s) visible under ${ctx.scope.roleLabel} RBAC.`,
      metric: `${count} Assigned`,
      driver: 'Project-scoped RBAC view',
    });
  }

  return highlights;
}

function summarizeSingleProjectMarkdown(
  project: ProjectRecord,
  customerName: string,
  ctx: ScopedCiIntelContext,
): { markdown: string; citations: CiIntelCitation[] } {
  const charter = ctx.chartersByProject.get(project.id);
  const milestones = ctx.milestonesByProject.get(project.id) || [];
  const sprints = ctx.sprintsByProject.get(project.id) || [];
  const stories = ctx.storiesByProject.get(project.id) || [];
  const risks = ctx.risksByProject.get(project.id) || [];
  const actions = ctx.actionsByProject.get(project.id) || [];
  const vc = ctx.valueCasesByProject.get(project.id);
  const rollup = ctx.portfolio?.projects.find((r) => r.id === project.id);

  const openRisks = risks.filter((r) => r.status !== 'closed');
  const critHighRisks = openRisks.filter((r) => r.likelihood * r.impact >= 12);
  const openActions = actions.filter((a) => a.status !== 'completed');
  const doneStories = stories.filter((s) => s.status === 'done').length;
  const totalPts = stories.reduce((n, s) => n + (s.storyPoints || 0), 0);
  const donePts = stories.filter((s) => s.status === 'done').reduce((n, s) => n + (s.storyPoints || 0), 0);
  const completedMilestones = milestones.filter((m) => m.status === 'completed').length;

  const citations: CiIntelCitation[] = [
    { sourceType: 'project', label: `${project.code} Status / Stage`, value: `${project.status} · ${project.targetCsdmStage} · Reported ${project.health.toUpperCase()}` },
    { sourceType: 'project', label: `${project.code} Stories`, value: `${doneStories}/${stories.length} done (${donePts}/${totalPts} pts)` },
    { sourceType: 'project', label: `${project.code} Open Risks`, value: `${openRisks.length} open (${critHighRisks.length} high/critical)` },
  ];

  const lines: string[] = [
    `### ${project.code}: ${project.name} (${customerName})`,
    `- **Lifecycle & Methodology:** \`${project.status}\` · \`${project.methodology}\` · Target CSDM Stage: **${project.targetCsdmStage}** · Timeline: ${project.startDate || 'unset'} to ${project.targetEndDate || 'unset'}${project.isDemo ? ' · *(Demo dataset)*' : ''}`,
    `- **Health & Signals:** Reported RAG: **${project.health.toUpperCase()}**${
      rollup ? ` | Computed Plan Signal: **${rollup.signal.toUpperCase()}**${rollup.mismatch ? ' (**Disagreement flagged**)' : ''}` : ''
    }`,
    `- **Charter Sign-off:** ${charter ? `**${charter.signoffStatus}** (Sponsor: ${charter.sponsorName || 'Not set'})` : 'No charter recorded'}`,
    `- **Milestones & Delivery:** ${completedMilestones}/${milestones.length} milestones completed · ${sprints.length} sprint(s) · ${doneStories}/${stories.length} stories done (${donePts}/${totalPts} story points)`,
    `- **Open Risks & Action Plans:** ${openRisks.length} open risk(s) (${critHighRisks.length} with score >= 12) · ${openActions.length} open action item(s)`,
  ];

  if (vc) {
    const r = calculateValueMetrics(vc.inputs);
    const cur = normalizeCurrency(vc.inputs.currency);
    lines.push(
      `- **Saved Value & ROI Case:** Recurring annual benefit **${fmtMoney(r.recurringAnnual, cur)}/yr** (${fmtMoney(r.remediationAnnual, cur)} cleanup + ${fmtMoney(r.triageAnnual, cur)} triage), 3-yr net **${fmtMoney(r.threeYearNet, cur)}**${
        r.threeYearRoiPct !== null ? ` (${Math.round(r.threeYearRoiPct)}% ROI)` : ''
      }${r.paybackMonths !== null ? `, payback ~${Math.ceil(r.paybackMonths)} month(s)` : ''}.`,
    );
    citations.push({
      sourceType: 'value_case',
      label: `${project.code} Value & ROI`,
      value: `${fmtMoney(r.recurringAnnual, cur)}/yr recurring`,
    });
  } else {
    lines.push(`- **Saved Value & ROI Case:** Not entered yet for this project.`);
  }

  if (critHighRisks.length > 0) {
    lines.push(`- **Top Risk Drivers:** ${critHighRisks.slice(0, 3).map((r) => `${r.riskKey} "${r.title}" (score ${r.likelihood * r.impact})`).join('; ')}`);
  }

  return { markdown: lines.join('\n'), citations };
}

function buildDeterministicProjectOrRbacReply(question: string, ctx: ScopedCiIntelContext): {
  markdown: string;
  citations: CiIntelCitation[];
  rbacNotice: string | null;
} {
  const qLower = question.toLowerCase();
  const qNorm = normalizeMatchText(question);
  const citations: CiIntelCitation[] = [
    {
      sourceType: 'rbac_policy',
      label: 'Authenticated RBAC Role',
      value: `${ctx.scope.roleLabel} (${ctx.scope.accessibleProjectCount} authorized project(s))`,
    },
  ];
  const rbacNotice = ctx.activeProjectDenied
    ? `Active workspace context project was excluded because your role (${ctx.scope.roleLabel}) is not assigned to it.`
    : ctx.scope.restrictedProjectCount > 0
      ? `RBAC filter active: showing only ${ctx.scope.accessibleProjectCount} authorized project(s); ${ctx.scope.restrictedProjectCount} unassigned project(s) withheld.`
      : null;

  const isRbacQuestion = /\b(rbac|my\s+role|permissions?|what\s+can\s+i\s+access|restricted)\b/i.test(question);

  // Check if question targets a specific authorized project (or activeProject)
  const mentionedProject =
    ctx.authorizedProjects.find(
      (p) => qLower.includes(p.code.toLowerCase()) || (p.name.length >= 4 && qNorm.includes(normalizeMatchText(p.name))),
    ) || (ctx.activeProject && !/\ball\b/i.test(qLower) ? ctx.activeProject : null);

  const sections: string[] = [];

  if (isRbacQuestion) {
    const perms = ROLE_PERMISSIONS_MATRIX[ctx.scope.role];
    sections.push(`### RBAC Access Scope — ${ctx.scope.fullName} (${ctx.scope.roleLabel})`);
    sections.push(
      [
        `- **Authorized Projects:** **${ctx.scope.accessibleProjectCount}** visible (${ctx.scope.restrictedProjectCount} other project(s) exist outside your assignment and remain hidden).`,
        `- **Portfolio Overview:** ${perms.canViewPortfolio ? 'Permitted (cross-project rollups for assigned engagements)' : 'Restricted (requires Project Manager or System Administrator)'}`,
        `- **CMDB & PDI Scanning / Writes:** ${perms.canManageCmdbAndPdi ? 'Permitted' : 'Read-only CMDB view (writes/scans restricted)'}`,
        `- **External AI Advisor:** ${perms.canRunAiAdvisor ? (ctx.scope.externalAiEnabledByServer ? 'Role permitted & active on server' : 'Role permitted (server EXTERNAL_AI_ALLOWED is off; running deterministic in-app intelligence)') : 'Restricted (Viewer uses deterministic in-app analysis only)'}`,
        `- **Admin Backlog / Audit Logs / User Admin:** ${perms.canManageBacklog || perms.canViewAuditLogs ? 'Permitted (System Administrator)' : 'Restricted to System Administrators'}`,
      ].join('\n'),
    );
  }

  if (mentionedProject && !isRbacQuestion) {
    const custName = ctx.authorizedCustomers.find((c) => c.id === mentionedProject.customerId)?.name || 'Authorized Customer';
    const single = summarizeSingleProjectMarkdown(mentionedProject, custName, ctx);
    sections.push(single.markdown);
    citations.push(...single.citations);
  } else {
    sections.push(`### Authorized Projects (${ctx.authorizedProjects.length})`);
    if (ctx.authorizedProjects.length === 0) {
      sections.push('No projects are currently assigned to your account. Ask a Project Manager or Administrator to assign you to an engagement.');
    } else {
      const custById = new Map(ctx.authorizedCustomers.map((c) => [c.id, c.name]));
      const rows = ctx.authorizedProjects.slice(0, 12).map((p) => {
        const cust = custById.get(p.customerId) || 'Customer';
        const risks = (ctx.risksByProject.get(p.id) || []).filter((r) => r.status !== 'closed').length;
        const stories = ctx.storiesByProject.get(p.id) || [];
        const done = stories.filter((s) => s.status === 'done').length;
        const actions = (ctx.actionsByProject.get(p.id) || []).filter((a) => a.status !== 'completed').length;
        const rollup = ctx.portfolio?.projects.find((r) => r.id === p.id);
        const signalNote = rollup ? `${rollup.signal.toUpperCase()}${rollup.mismatch ? ' (gap vs reported)' : ''}` : 'n/a';
        return `| ${p.code} | ${p.name}${p.isDemo ? ' (Demo)' : ''} | ${cust} | ${p.status} | ${p.health.toUpperCase()} | ${signalNote} | ${done}/${stories.length} | ${risks} | ${actions} |`;
      });
      sections.push(
        [
          '| Code | Project | Customer | Status | Reported | Signal | Stories Done | Open Risks | Open Actions |',
          '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
          ...rows,
        ].join('\n'),
      );
      if (ctx.activeProject) {
        const custName = custById.get(ctx.activeProject.customerId) || 'Customer';
        const activeDetail = summarizeSingleProjectMarkdown(ctx.activeProject, custName, ctx);
        sections.push(activeDetail.markdown);
        citations.push(...activeDetail.citations);
      }
    }
  }

  if (ctx.adminBacklogSummary && /\b(backlog|roadmap|admin)\b/i.test(question)) {
    sections.push(
      `### Admin Product Backlog (System Administrator Only)\n- Total items: **${ctx.adminBacklogSummary.total}** · Open: **${ctx.adminBacklogSummary.open}** · Blocked: **${ctx.adminBacklogSummary.blocked}** · Critical/High open: **${ctx.adminBacklogSummary.criticalHigh}**`,
    );
    citations.push({
      sourceType: 'admin_backlog',
      label: 'Admin Product Backlog',
      value: `${ctx.adminBacklogSummary.open} open (${ctx.adminBacklogSummary.blocked} blocked)`,
    });
  }

  if (ctx.auditSummary && /\b(audit|log)\b/i.test(question)) {
    sections.push(
      `### Platform Audit Log Summary (System Administrator Only)\n- Recorded entries: **${ctx.auditSummary.totalEntries}** · Recent actions: ${ctx.auditSummary.recentActions.join(', ') || 'none'}`,
    );
    citations.push({
      sourceType: 'audit_log',
      label: 'Audit Logs',
      value: `${ctx.auditSummary.totalEntries} recorded entries`,
    });
  }

  return {
    markdown: sections.join('\n\n'),
    citations,
    rbacNotice,
  };
}

function buildDeterministicBusinessOutcomesReply(question: string, ctx: ScopedCiIntelContext): {
  markdown: string;
  citations: CiIntelCitation[];
  outcomeHighlights: CiIntelOutcomeHighlight[];
  rbacNotice: string | null;
} {
  const citations: CiIntelCitation[] = [];
  const highlights = buildOutcomeHighlights(ctx);
  const rbacNotice = ctx.activeProjectDenied
    ? `Active workspace context project was excluded because your role (${ctx.scope.roleLabel}) is not assigned to it.`
    : null;

  const { executive, assurance, kpis, migration } = ctx;
  citations.push(
    { sourceType: 'cmdb_kpi', label: 'CMDB Scope & Trust', value: `${kpis.scopeLabel} · Trust: ${executive.trust.level}` },
    { sourceType: 'cmdb_kpi', label: '3Cs Completeness (Raw vs Adj)', value: `${kpis.completenessPercent}% raw / ${kpis.completenessAdjustedPercent}% adj` },
    { sourceType: 'cmdb_kpi', label: 'Orphans & Open Dedup', value: `${kpis.orphanCount} orphans · ${kpis.openDedupCount} open DUP tasks` },
    { sourceType: 'assurance_gate', label: 'Services Assessed', value: `${assurance.services.length} services (${executive.counts.criticalServices} critical)` },
  );

  const lines: string[] = [];

  lines.push(`### 1. Data Trust & Foundation (${executive.trust.level.toUpperCase()})`);
  lines.push(`- **Telemetry Source:** ${executive.trust.message}`);
  lines.push(
    `- **KPI Snapshot (${kpis.activeCsdmVersion.toUpperCase()}):** Completeness **${kpis.completenessPercent}% raw** (exception-adjusted **${kpis.completenessAdjustedPercent}%**), Correctness **${kpis.correctnessPercent}%**, CSDM Alignment **${kpis.csdmAlignmentPercent}% raw** (**${kpis.csdmAlignmentAdjustedPercent}% adjusted**), Discovery Coverage **${kpis.discoveryCoveragePercent}%**, Orphan CIs **${kpis.orphanCount}**, Stale >90d **${kpis.staleCount}**, Open Dedup Tasks **${kpis.openDedupCount}**.`,
  );
  if (kpis.tableReachabilityRawPercent !== null) {
    lines.push(
      `- **Table Reachability & Exceptions:** **${kpis.catalogReachableCount}/${kpis.catalogTotalCount}** catalog tables synced (${kpis.tableReachabilityRawPercent}% raw, **${kpis.tableReachabilityAdjustedPercent}% exception-adjusted** with ${kpis.exemptedTablesCount} approved exemption(s), ${kpis.pendingExceptionsCount} pending).`,
    );
    citations.push({
      sourceType: 'table_exception',
      label: 'Table Reachability Dual Score',
      value: `${kpis.tableReachabilityRawPercent}% raw / ${kpis.tableReachabilityAdjustedPercent}% adj`,
    });
  }

  lines.push('');
  lines.push('### 2. Business Outcomes Assessment');
  for (const h of highlights) {
    const badge = h.status === 'act' ? 'ACTION NEEDED' : h.status === 'watch' ? 'WATCH' : h.status === 'ok' ? 'ON TRACK' : 'UNKNOWN';
    lines.push(`- **${h.area} [${badge}]${h.metric ? ` (${h.metric})` : ''}:** ${h.headline}`);
  }

  // Value & ROI across authorized projects
  const savedValueRows: string[] = [];
  for (const p of ctx.authorizedProjects) {
    const vc = ctx.valueCasesByProject.get(p.id);
    if (!vc) continue;
    const r = calculateValueMetrics(vc.inputs);
    const cur = normalizeCurrency(vc.inputs.currency);
    savedValueRows.push(
      `  - **${p.code} (${p.name}):** ${fmtMoney(r.recurringAnnual, cur)}/yr recurring savings, 3-yr net **${fmtMoney(r.threeYearNet, cur)}**${
        r.threeYearRoiPct !== null ? ` (${Math.round(r.threeYearRoiPct)}% ROI)` : ''
      }${r.paybackMonths !== null ? `, payback ~${Math.ceil(r.paybackMonths)} mo` : ''}.`,
    );
    citations.push({
      sourceType: 'value_case',
      label: `${p.code} ROI`,
      value: `${fmtMoney(r.threeYearNet, cur)} 3-yr net`,
    });
  }
  if (savedValueRows.length > 0) {
    lines.push('');
    lines.push('### 3. Authorized Project Business Value Cases');
    lines.push(...savedValueRows);
  }

  // CSDM 4->5 / Watermelon / Migration specifics if relevant or critical
  const noItsmTouchClasses = migration.useCaseTelemetry.filter(
    (row) => row.totalCis > 0 && row.incidentsTouching + row.changesTouching === 0,
  );
  const hasMigrationSignal =
    migration.postXanaduLifecycleCutoff ||
    migration.driftItems.length > 0 ||
    migration.multiSourceOverlaps.length > 0 ||
    migration.lifeCycleSimulation.collisionRiskCount > 0 ||
    /\b(watermelon|csdm\s*4|csdm\s*5|migration|pi\s*2|drift)\b/i.test(question);

  if (hasMigrationSignal) {
    lines.push('');
    lines.push('### 4. CSDM 4 -> 5 Drift & Governance Signals');
    lines.push(
      `- **Release & PI 2.0 Cutoff:** ${migration.releaseFamily} (${migration.postXanaduLifecycleCutoff ? 'Post-Xanadu cutoff active' : 'Pre-Xanadu / unconfirmed'}) · **Lifecycle Collision Risks:** **${migration.lifeCycleSimulation.collisionRiskCount}** | **Multi-Source Discovery Overlaps:** **${migration.multiSourceOverlaps.length}** class(es) | **Paper-vs-Product Drift Findings:** **${migration.driftItems.length}**`,
    );
    if (migration.foundationAudit.missingOwnerCount > 0 || noItsmTouchClasses.length > 0) {
      lines.push(
        `- **Watermelon Risk:** **${migration.foundationAudit.missingOwnerCount}** CI(s) missing \`owned_by\` across **${migration.foundationAudit.totalCisInInstance}** scanned CIs; **${noItsmTouchClasses.length}** populated CI class(es) with 0 ITSM/Change touches.`,
      );
    }
    citations.push({
      sourceType: 'csdm_migration',
      label: 'CSDM 4->5 Analyzer',
      value: `${migration.lifeCycleSimulation.collisionRiskCount} lifecycle collision · ${migration.driftItems.length} drift flags`,
    });
  }

  lines.push('');
  lines.push('### Prioritized Business-Outcome Actions');
  if (executive.decisions.length > 0) {
    executive.decisions.forEach((d, idx) => {
      lines.push(`${idx + 1}. **${d.decision}** *(Owner: ${d.owner})* — ${d.why}`);
    });
  } else {
    lines.push('1. Maintain automated discovery cadence, annual attestation reviews and project risk governance.');
  }

  // Add project delivery context for permitted roles
  if (ctx.portfolio && ctx.portfolio.projects.length > 0) {
    const disagreements = ctx.portfolio.projects.filter((r) => r.mismatch);
    if (disagreements.length > 0) {
      lines.push('');
      lines.push('### Portfolio Governance Alert (Reported RAG vs Plan Signals)');
      for (const r of disagreements.slice(0, 4)) {
        lines.push(
          `- **${r.code} (${r.name}):** Reported **${r.reported.toUpperCase()}**, computed signal **${r.signal.toUpperCase()}** — ${r.reasons.join('; ') || 'schedule/risk variance'}.`,
        );
      }
      citations.push({
        sourceType: 'portfolio',
        label: 'Portfolio Signal Disagreements',
        value: `${disagreements.length} project(s) disagree with reported RAG`,
      });
    }
  }

  return {
    markdown: lines.join('\n'),
    citations,
    outcomeHighlights: highlights,
    rbacNotice,
  };
}

// ---------------------------------------------------------------------------
// Optional Grounded AI Synthesis (Strictly RBAC-Filtered Telemetry Only)
// ---------------------------------------------------------------------------
const CI_INTEL_SYSTEM_PROMPT = `
You are "CI Intel", the embedded governance, project delivery and business-outcomes advisor inside the CI Compass application.

NON-NEGOTIABLE RULES:
1. STRICT APPLICATION SCOPE: Answer ONLY about CI Compass (CMDB, CSDM 4/5, ServiceNow PDI telemetry, IRE governance, Executive Assurance, DORA/NIS2 asset evidence, Value & ROI business cases and authorized projects/SDLC/risks/milestones). If asked anything unrelated, refuse briefly.
2. STRICT RBAC ADHERENCE: Use ONLY the authorized_projects, authorized_customers, cmdb_telemetry, executive_summary, assurance_summary and authorized admin summaries provided in the JSON context. Never assume, extrapolate or mention unassigned projects or unauthorized resources.
3. EVIDENCE-BOUND & UNBIASED:
   - Never fabricate CI names, counts, percentages, ROI numbers or project statuses.
   - Use ONLY exact metrics present in the context JSON. When a metric is null or unknown, explicitly state "Unknown" and explain what data/input is missing.
   - Be objective and unvarnished: clearly distinguish live PDI telemetry vs reference/demo-heavy data, raw vs exception-adjusted KPIs and reported RAG vs computed plan signals.
4. OUTPUT FORMAT: Return one valid JSON object matching this schema:
{
  "answerMarkdown": "Concise, structured markdown (### headings, bullets, bold exact figures) directly answering the user's question tied to business outcomes.",
  "suggestedFollowUps": ["string", "string"]
}
`;

function buildAuthorizedAiPayload(ctx: ScopedCiIntelContext) {
  const custMap = new Map(ctx.authorizedCustomers.map((c) => [c.id, c.name]));
  return {
    user_rbac_scope: {
      role: ctx.scope.roleLabel,
      accessible_project_count: ctx.scope.accessibleProjectCount,
      can_view_portfolio: ctx.scope.canViewPortfolio,
      active_project_code: ctx.activeProject?.code || null,
    },
    data_trust: ctx.executive.trust,
    executive_summary: {
      verdict: ctx.executive.verdict,
      counts: ctx.executive.counts,
      outcomes: ctx.executive.outcomes.map((o) => ({
        id: o.id,
        question: o.question,
        figure: o.figure,
        status: o.status,
        answer: o.answer,
        source: o.source,
      })),
      decisions: ctx.executive.decisions,
    },
    assurance_summary: {
      scores: ctx.assurance.scores,
      gates: ctx.assurance.gates.map((g) => ({ label: g.label, status: g.status, percent: g.percent })),
      service_count: ctx.assurance.services.length,
      incident_linkage: ctx.assurance.incidentLinkage,
      top_fix_items: ctx.assurance.fixes.slice(0, 8).map((f) => ({
        service: f.ciName,
        accountable: f.accountable,
        check: f.checkLabel,
        field: f.field,
      })),
    },
    cmdb_kpis: ctx.kpis,
    csdm_migration_signals: {
      release_family: ctx.migration.releaseFamily,
      post_xanadu_cutoff: ctx.migration.postXanaduLifecycleCutoff,
      lifecycle_collision_risk_count: ctx.migration.lifeCycleSimulation.collisionRiskCount,
      multi_source_overlap_classes: ctx.migration.multiSourceOverlaps.length,
      missing_owner_count: ctx.migration.foundationAudit.missingOwnerCount,
      paper_vs_product_drift_count: ctx.migration.driftItems.length,
      no_itsm_touch_classes_count: ctx.migration.useCaseTelemetry.filter(
        (r) => r.totalCis > 0 && r.incidentsTouching + r.changesTouching === 0,
      ).length,
    },
    authorized_projects: ctx.authorizedProjects.slice(0, 15).map((p) => {
      const vc = ctx.valueCasesByProject.get(p.id);
      const vcResult = vc ? calculateValueMetrics(vc.inputs) : null;
      const risks = (ctx.risksByProject.get(p.id) || []).filter((r) => r.status !== 'closed');
      const stories = ctx.storiesByProject.get(p.id) || [];
      const actions = (ctx.actionsByProject.get(p.id) || []).filter((a) => a.status !== 'completed');
      const rollup = ctx.portfolio?.projects.find((r) => r.id === p.id);
      return {
        code: p.code,
        name: p.name,
        customer: custMap.get(p.customerId) || 'Authorized Customer',
        is_demo: Boolean(p.isDemo),
        status: p.status,
        target_csdm_stage: p.targetCsdmStage,
        reported_health: p.health,
        computed_signal_rag: rollup?.signal || null,
        disagrees_with_signal: rollup?.mismatch || false,
        stories_done: stories.filter((s) => s.status === 'done').length,
        stories_total: stories.length,
        open_risks: risks.length,
        high_critical_risks: risks.filter((r) => r.likelihood * r.impact >= 12).length,
        open_actions: actions.length,
        value_case: vcResult
          ? {
              currency: normalizeCurrency(vc!.inputs.currency),
              recurring_annual: Math.round(vcResult.recurringAnnual),
              three_year_net: Math.round(vcResult.threeYearNet),
              roi_pct: vcResult.threeYearRoiPct !== null ? Math.round(vcResult.threeYearRoiPct) : null,
              payback_months: vcResult.paybackMonths !== null ? Math.ceil(vcResult.paybackMonths) : null,
            }
          : null,
      };
    }),
    admin_summaries: ctx.scope.role === 'admin'
      ? {
          admin_backlog: ctx.adminBacklogSummary,
          audit_logs: ctx.auditSummary,
          users: ctx.userDirectorySummary,
        }
      : null,
  };
}

export async function runCiIntelQuery(
  deps: CiIntelDependencies,
  request: CiIntelChatRequest,
): Promise<CiIntelChatResponse> {
  const now = deps.now ?? new Date();
  const question = String(request.question || '').trim();
  if (!question) {
    return { success: false, message: 'Question is required.' };
  }
  if (question.length > 2000) {
    return { success: false, message: 'Question must be 2000 characters or fewer.' };
  }

  const ctx = buildScopedCiIntelContext(deps, request.activeProjectId);
  const { intent, rbacReason } = classifyQueryIntent(question, ctx);
  const generatedAt = now.toISOString();

  // 1. Strict RBAC Refusal
  if (intent === 'rbac_restricted') {
    return {
      success: true,
      scope: ctx.scope,
      reply: {
        answerMarkdown: [
          '### Access Restricted by RBAC Policy',
          rbacReason || `Your role (${ctx.scope.roleLabel}) does not permit access to the requested project or administrative resource.`,
          '',
          `- **Your visible scope:** ${ctx.scope.accessibleProjectCount} authorized project(s)${
            ctx.scope.accessibleProjects.length > 0
              ? ` (${ctx.scope.accessibleProjects.slice(0, 6).map((p) => p.code).join(', ')})`
              : ''
          }.`,
        ].join('\n'),
        mode: 'rbac_restricted',
        engineUsed: 'deterministic_in_app',
        confidenceNotice: 'Enforced deterministically by server-side RBAC policy.',
        rbacNotice: rbacReason || 'Requested resource is outside your role permissions.',
        citations: [
          {
            sourceType: 'rbac_policy',
            label: 'RBAC Role',
            value: `${ctx.scope.roleLabel} · ${ctx.scope.accessibleProjectCount} project(s) visible`,
          },
        ],
        outcomeHighlights: [],
        suggestedFollowUps: [
          'Summarize my authorized projects and open risks',
          'What is my RBAC role scope?',
        ],
        generatedAt,
      },
    };
  }

  // 2. Strict App-Scope Rejection
  if (intent === 'out_of_scope') {
    return {
      success: true,
      scope: ctx.scope,
      reply: {
        answerMarkdown: [
          '### Out of Application Scope',
          `**CI Intel** only answers questions grounded in **CI Compass** data within your RBAC scope:`,
          '- CMDB & CSDM 4/5 readiness KPIs (raw & exception-adjusted), ServiceNow PDI telemetry and IRE governance',
          '- Executive Assurance (service risk, outage impact visibility, accountability, DORA/NIS2 regulatory evidence, Value & ROI)',
          `- Your **${ctx.scope.accessibleProjectCount}** authorized project(s) (charters, stories, milestones, risks and action plans)`,
        ].join('\n'),
        mode: 'out_of_scope',
        engineUsed: 'deterministic_in_app',
        confidenceNotice: 'CI Intel refuses non-application or ungrounded general knowledge topics.',
        rbacNotice: null,
        citations: [],
        outcomeHighlights: [],
        suggestedFollowUps: [
          'Assess business outcomes & ROI from current CMDB telemetry',
          'Summarize my authorized projects & blockers',
        ],
        generatedAt,
      },
    };
  }

  // 3. Deterministic Project / RBAC Answers (Always 100% deterministic — never LLM guessed!)
  if (intent === 'deterministic_project_or_rbac') {
    const det = buildDeterministicProjectOrRbacReply(question, ctx);
    return {
      success: true,
      scope: ctx.scope,
      reply: {
        answerMarkdown: det.markdown,
        mode: 'deterministic_project',
        engineUsed: 'deterministic_in_app',
        confidenceNotice: 'Deterministic server-side query across your RBAC-authorized project and platform records.',
        rbacNotice: det.rbacNotice,
        citations: det.citations,
        outcomeHighlights: buildOutcomeHighlights(ctx).slice(0, 3),
        suggestedFollowUps: [
          'Assess business outcomes, service risk and Value & ROI',
          'Where are our worst CMDB ownership or mapping gaps?',
        ],
        generatedAt,
      },
    };
  }

  // 4. Business Outcomes & Intelligence Analysis
  const detOutcomes = buildDeterministicBusinessOutcomesReply(question, ctx);
  const canUseExternalAi =
    !request.preferDeterministicOnly &&
    ctx.scope.canRunExternalAi &&
    ctx.scope.externalAiEnabledByServer;

  if (canUseExternalAi) {
    const aiPayload = buildAuthorizedAiPayload(ctx);
    const safeHistory = (request.history || [])
      .slice(-6)
      .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
      .map((h) => `${h.role.toUpperCase()}: ${h.content.slice(0, 800)}`)
      .join('\n');

    const promptBody = JSON.stringify({
      authorized_context: aiPayload,
      recent_conversation: safeHistory || null,
      user_question: question,
      workspace_view_hint: request.workspaceView || null,
    });

    try {
      const result = await generateStructuredAiJson<{ answerMarkdown?: string; suggestedFollowUps?: string[] }>({
        contents: promptBody,
        systemInstruction: CI_INTEL_SYSTEM_PROMPT,
        logTag: 'CiIntel',
      });
      const parsed = result.data;
      if (parsed && typeof parsed.answerMarkdown === 'string' && parsed.answerMarkdown.trim()) {
        return {
          success: true,
          scope: ctx.scope,
          reply: {
            answerMarkdown: parsed.answerMarkdown.trim(),
            mode: 'grounded_ai_analysis',
            engineUsed: 'deterministic_plus_ai',
            confidenceNotice: `Grounded AI synthesis over RBAC-filtered server telemetry (${ctx.executive.trust.level} trust tier).`,
            rbacNotice: detOutcomes.rbacNotice,
            citations: detOutcomes.citations,
            outcomeHighlights: detOutcomes.outcomeHighlights,
            suggestedFollowUps:
              Array.isArray(parsed.suggestedFollowUps) && parsed.suggestedFollowUps.length > 0
                ? parsed.suggestedFollowUps.slice(0, 3)
                : ['Show my authorized projects & blockers', 'Break down raw vs exception-adjusted KPIs'],
            generatedAt,
          },
        };
      }
    } catch (err: any) {
      // Fallback transparently to verified deterministic analysis while explaining why synthesis skipped
      const fallbackNote = `> **Note:** External AI synthesis unavailable (${err?.message ? 'service error' : 'invalid response'}); serving deterministic in-app analysis.\n\n`;
      return {
        success: true,
        scope: ctx.scope,
        reply: {
          answerMarkdown: fallbackNote + detOutcomes.markdown,
          mode: 'deterministic_business_outcomes',
          engineUsed: 'deterministic_in_app',
          confidenceNotice: 'Deterministic in-app business-outcome engine (live server telemetry only).',
          rbacNotice: detOutcomes.rbacNotice,
          citations: detOutcomes.citations,
          outcomeHighlights: detOutcomes.outcomeHighlights,
          suggestedFollowUps: [
            'Summarize my authorized projects & blockers',
            'What is my RBAC role scope?',
          ],
          generatedAt,
        },
      };
    }
  }

  const engineReason = !ctx.scope.canRunExternalAi
    ? `Deterministic in-app mode (${ctx.scope.roleLabel} role uses read-only deterministic intelligence).`
    : request.preferDeterministicOnly
      ? 'Deterministic in-app mode selected by user.'
      : 'Deterministic in-app mode (server EXTERNAL_AI_ALLOWED is off; no data left this server).';

  return {
    success: true,
    scope: ctx.scope,
    reply: {
      answerMarkdown: detOutcomes.markdown,
      mode: 'deterministic_business_outcomes',
      engineUsed: 'deterministic_in_app',
      confidenceNotice: engineReason,
      rbacNotice: detOutcomes.rbacNotice,
      citations: detOutcomes.citations,
      outcomeHighlights: detOutcomes.outcomeHighlights,
      suggestedFollowUps: [
        'Summarize my authorized projects, stories and open risks',
        'Check raw vs exception-adjusted KPIs and table reachability',
        'What is my RBAC role scope?',
      ],
      generatedAt,
    },
  };
}
