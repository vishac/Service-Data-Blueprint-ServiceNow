/**
 * Customer / project lifecycle (archive, delete), cloning plan content between projects and
 * customers, Value & ROI inputs per project and CI inspector edits per customer.
 *
 * Everything here writes only to the app's own database. Nothing calls ServiceNow: CI inspector
 * edits are saved as app-side overrides and never pushed to the instance.
 *
 * Tenancy: with PostgreSQL, rows of customers the caller may not see are not even loaded (RLS), so
 * another tenant's records answer 404. The checks below (canAccessProject / canAccessCustomer)
 * give the same protection on the JSON store and inside a tenant.
 */
import type express from 'express';
import type { Response } from 'express';
import { enterpriseDb, newUuid, RelationalDatabaseState, StoredUserRecord } from './database.ts';
import { ROLE_PERMISSIONS_MATRIX } from '../types/enterprise.ts';
import type {
  CiOverrideRecord,
  ProjectRecord,
  ProjectValueCaseRecord,
  StoryPriority,
} from '../types/enterprise.ts';
import { parsePatchOrReply, sendFieldError, PatchSpec } from './autosaveSupport.ts';

type Req = express.Request & { authUser?: StoredUserRecord };
type Handler = (req: any, res: Response, next: express.NextFunction) => void;

export interface LifecycleDeps {
  requireAuth: Handler;
  canAccessProject: (user: StoredUserRecord, projectId: string) => boolean;
  auditChange: (req: any, action: string, entityType: string, entityId: string, details: Record<string, unknown>) => void;
}

export const CLONE_PARTS = ['charter', 'milestones', 'sprints', 'stories', 'risks', 'actionPlans'] as const;
export type ClonePart = (typeof CLONE_PARTS)[number];

/** Rows that belong to a project, by collection. */
const PROJECT_CHILDREN = [
  'project_members',
  'project_charters',
  'project_milestones',
  'sprints',
  'stories',
  'project_risks',
  'action_plans',
  'cmdb_snapshots',
  'project_value_cases',
] as const;

/** Rows that belong to a customer and may point at one of its projects. */
const CUSTOMER_CHILDREN = ['customer_scenarios', 'customer_table_exceptions', 'ci_overrides'] as const;

export function canAccessCustomer(user: StoredUserRecord, customerId: string, state: RelationalDatabaseState): boolean {
  if (user.role === 'admin') return true;
  const c = state.customers.find((x) => x.id === customerId);
  if (!c) return false;
  if (c.createdBy === user.id) return true;
  return state.projects.some(
    (p) =>
      p.customerId === customerId &&
      (p.managerId === user.id ||
        p.createdBy === user.id ||
        state.project_members.some((m) => m.projectId === p.id && m.userId === user.id)),
  );
}

function isOwnerOrAdmin(user: StoredUserRecord, rec: { createdBy?: string }): boolean {
  return user.role === 'admin' || (Boolean(rec.createdBy) && rec.createdBy === user.id);
}

export function projectImpact(state: RelationalDatabaseState, projectId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of PROJECT_CHILDREN) out[k] = ((state as any)[k] || []).filter((r: any) => r.projectId === projectId).length;
  return out;
}

function removeWhere(state: RelationalDatabaseState, key: string, pred: (r: any) => boolean): string[] {
  const arr: any[] = (state as any)[key] || [];
  const removed = arr.filter(pred).map((r) => String(r.id));
  (state as any)[key] = arr.filter((r) => !pred(r));
  return removed;
}

/** Deletes a project and everything that belongs to it; unlinks customer rows that pointed at it. */
function deleteProjectCascade(state: RelationalDatabaseState, projectId: string): string[] {
  const removed: string[] = [];
  for (const k of PROJECT_CHILDREN) removed.push(...removeWhere(state, k, (r) => r.projectId === projectId));
  for (const k of CUSTOMER_CHILDREN) for (const r of ((state as any)[k] || []) as any[]) if (r.projectId === projectId) r.projectId = null;
  removed.push(...removeWhere(state, 'projects', (p) => p.id === projectId));
  return removed;
}

function deleteCustomerCascade(state: RelationalDatabaseState, customerId: string): string[] {
  const removed: string[] = [];
  for (const p of state.projects.filter((x) => x.customerId === customerId)) removed.push(...deleteProjectCascade(state, p.id));
  for (const k of CUSTOMER_CHILDREN) removed.push(...removeWhere(state, k, (r) => r.customerId === customerId));
  removed.push(...removeWhere(state, 'customers', (c) => c.id === customerId));
  return removed;
}

/** Deprecated no-op retained for call compatibility now that PostgreSQL handles deletes directly. */
function rememberDeleted(_state: RelationalDatabaseState, _ids: string[]) {}

function confirmMatches(body: any, code: string): boolean {
  const v = typeof body?.confirmCode === 'string' ? body.confirmCode.trim().toUpperCase() : '';
  return v.length > 0 && v === code.toUpperCase();
}

const VALUE_SPEC: PatchSpec = {
  currency: { kind: 'enum', label: 'Currency', values: ['EUR', 'GBP', 'INR'] },
  blendedRate: { kind: 'number', label: 'Blended rate', min: 0, max: 100000 },
  remediationHoursPerMonth: { kind: 'number', label: 'Remediation hours / month', min: 0, max: 1e6 },
  remediationAutomationPct: { kind: 'number', label: 'Remediation automation %', min: 0, max: 100 },
  incidentsPerMonth: { kind: 'number', label: 'Incidents / month', min: 0, max: 1e7 },
  incidentsWithCiIssuePct: { kind: 'number', label: 'Incidents with CI issue %', min: 0, max: 100 },
  minutesLostPerAffectedIncident: { kind: 'number', label: 'Minutes lost per incident', min: 0, max: 100000 },
  triageImprovementPct: { kind: 'number', label: 'Triage improvement %', min: 0, max: 100 },
  migrationMappingHours: { kind: 'number', label: 'Migration mapping hours', min: 0, max: 1e7 },
  migrationAutomationPct: { kind: 'number', label: 'Migration automation %', min: 0, max: 100 },
  oneTimeCost: { kind: 'number', label: 'One-time cost', min: 0, max: 1e12 },
  annualRunCost: { kind: 'number', label: 'Annual run cost', min: 0, max: 1e12 },
};

export const EMPTY_VALUE_INPUTS: ProjectValueCaseRecord['inputs'] = {
  currency: 'EUR',
  blendedRate: 0,
  remediationHoursPerMonth: 0,
  remediationAutomationPct: 0,
  incidentsPerMonth: 0,
  incidentsWithCiIssuePct: 0,
  minutesLostPerAffectedIncident: 0,
  triageImprovementPct: 0,
  migrationMappingHours: 0,
  migrationAutomationPct: 0,
  oneTimeCost: 0,
  annualRunCost: 0,
};

const CI_CRITICALITY = ['mission_critical', 'business_critical', 'operational', 'non_critical', 'unspecified'] as const;
export const CI_OVERRIDE_SPEC: PatchSpec = {
  ciName: { kind: 'string', label: 'CI name', max: 300 },
  owner: { kind: 'string', label: 'Owner', max: 200 },
  criticality: { kind: 'enum', label: 'Criticality', values: CI_CRITICALITY },
};
const CI_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/** These endpoints are new, so they are strict: a field outside the spec is an error, not ignored. */
function rejectUnknownFields(res: Response, body: unknown, spec: PatchSpec): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const extra = Object.keys(body).find((k) => !(k in spec));
  if (!extra) return false;
  sendFieldError(res, 400, extra, `${extra} cannot be set here.`);
  return true;
}

export function registerLifecycleRoutes(router: express.Router, deps: LifecycleDeps) {
  const { requireAuth, canAccessProject, auditChange } = deps;

  // ------------------------------------------------------------------ customers: delete
  router.get('/customers/:id/delete-impact', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const c = state.customers.find((x) => x.id === req.params.id);
    if (!c || !canAccessCustomer(req.authUser!, c.id, state)) {
      res.status(404).json({ success: false, message: 'Customer not found.' });
      return;
    }
    const projects = state.projects.filter((p) => p.customerId === c.id);
    const totals: Record<string, number> = {};
    for (const p of projects) for (const [k, n] of Object.entries(projectImpact(state, p.id))) totals[k] = (totals[k] || 0) + n;
    for (const k of CUSTOMER_CHILDREN) totals[k] = ((state as any)[k] || []).filter((r: any) => r.customerId === c.id).length;
    res.json({
      success: true,
      data: {
        customer: { id: c.id, code: c.code, name: c.name },
        canDelete: isOwnerOrAdmin(req.authUser!, c),
        projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name })),
        counts: totals,
      },
    });
  });

  router.delete('/customers/:id', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const c = state.customers.find((x) => x.id === req.params.id);
    if (!c || !canAccessCustomer(req.authUser!, c.id, state)) {
      res.status(404).json({ success: false, message: 'Customer not found.' });
      return;
    }
    if (!isOwnerOrAdmin(req.authUser!, c)) {
      res.status(403).json({ success: false, message: 'Only an administrator or the person who created this customer can delete it.' });
      return;
    }
    if (!confirmMatches(req.body, c.code)) {
      sendFieldError(res, 400, 'confirmCode', `Type the customer code ${c.code} to confirm the deletion.`);
      return;
    }
    const projects = state.projects.filter((p) => p.customerId === c.id).map((p) => ({ id: p.id, code: p.code }));
    const removed = deleteCustomerCascade(state, c.id);
    rememberDeleted(state, removed);
    auditChange(req, 'CUSTOMER_DELETED', 'customers', c.id, {
      code: c.code,
      name: c.name,
      projects: projects.map((p) => p.code),
      rowsRemoved: removed.length,
    });
    res.json({ success: true, data: { id: c.id, projectsRemoved: projects.length, rowsRemoved: removed.length } });
  });

  // ------------------------------------------------------------------ projects: delete
  router.get('/projects/:id/delete-impact', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(req.authUser!, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    res.json({
      success: true,
      data: { project: { id: p.id, code: p.code, name: p.name }, canDelete: isOwnerOrAdmin(req.authUser!, p), counts: projectImpact(state, p.id) },
    });
  });

  router.delete('/projects/:id', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(req.authUser!, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    if (!isOwnerOrAdmin(req.authUser!, p)) {
      res.status(403).json({ success: false, message: 'Only an administrator or the person who created this project can delete it.' });
      return;
    }
    if (!confirmMatches(req.body, p.code)) {
      sendFieldError(res, 400, 'confirmCode', `Type the project code ${p.code} to confirm the deletion.`);
      return;
    }
    const counts = projectImpact(state, p.id);
    const removed = deleteProjectCascade(state, p.id);
    rememberDeleted(state, removed);
    auditChange(req, 'PROJECT_DELETED', 'projects', p.id, { projectId: p.id, code: p.code, name: p.name, counts });
    res.json({ success: true, data: { id: p.id, rowsRemoved: removed.length } });
  });

  // ------------------------------------------------------------------ cloning
  router.post('/projects/:id/clone', requireAuth, (req: Req, res) => {
    const user = req.authUser!;
    if (!ROLE_PERMISSIONS_MATRIX[user.role].canManageSdlc) {
      res.status(403).json({ success: false, message: 'Your role cannot copy plans into a project.' });
      return;
    }
    const state = enterpriseDb.getState();
    const target = state.projects.find((x) => x.id === req.params.id);
    const sourceId = typeof req.body?.sourceProjectId === 'string' ? req.body.sourceProjectId : '';
    const source = state.projects.find((x) => x.id === sourceId);
    if (!target || !canAccessProject(user, target.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    // Another tenant's project is invisible: same answer as a project that does not exist.
    if (!source || !canAccessProject(user, source.id)) {
      sendFieldError(res, 404, 'sourceProjectId', 'Source project not found.');
      return;
    }
    if (source.id === target.id) {
      sendFieldError(res, 400, 'sourceProjectId', 'Choose a different project to copy from.');
      return;
    }
    const parts: unknown = req.body?.parts;
    if (!Array.isArray(parts) || parts.length === 0 || parts.some((x) => !CLONE_PARTS.includes(x as ClonePart))) {
      sendFieldError(res, 400, 'parts', `Choose what to copy: ${CLONE_PARTS.join(', ')}.`);
      return;
    }
    const counts = cloneProjectParts(state, source, target, parts as ClonePart[], user.id);
    target.clonedFrom = [...(target.clonedFrom || []), { projectId: source.id, at: new Date().toISOString(), by: user.id, parts: parts as string[] }];
    target.updatedAt = new Date().toISOString();
    auditChange(req, 'PROJECT_PLAN_CLONED', 'projects', target.id, {
      projectId: target.id,
      sourceProjectId: source.id,
      sourceCode: source.code,
      parts,
      counts,
    });
    res.json({ success: true, data: { counts } });
  });

  router.post('/customers/:id/scenarios/clone', requireAuth, (req: Req, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    if (!perms.canEditCustomer && !perms.canManageSdlc && !perms.canManageCmdbAndPdi) {
      res.status(403).json({ success: false, message: 'Your role cannot add customer scenarios.' });
      return;
    }
    const state = enterpriseDb.getState();
    const target = state.customers.find((c) => c.id === req.params.id);
    if (!target || !canAccessCustomer(user, target.id, state)) {
      res.status(404).json({ success: false, message: 'Customer not found.' });
      return;
    }
    const ids: unknown = req.body?.scenarioIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50 || ids.some((x) => typeof x !== 'string')) {
      sendFieldError(res, 400, 'scenarioIds', 'Choose one to 50 scenarios to copy.');
      return;
    }
    const sources = (ids as string[]).map((id) => state.customer_scenarios.find((s) => s.id === id));
    if (sources.some((s) => !s || !canAccessCustomer(user, s.customerId, state))) {
      sendFieldError(res, 404, 'scenarioIds', 'One or more scenarios were not found.');
      return;
    }
    const ts = new Date().toISOString();
    const prefix = target.code.replace('CUST-', '');
    let n = state.customer_scenarios.filter((s) => s.customerId === target.id).length;
    const created = sources.map((src) => {
      n += 1;
      // Plan content only: no project link, no customer-specific service name, fresh status.
      const copy = {
        id: newUuid(),
        customerId: target.id,
        projectId: null,
        scenarioCode: `${prefix}-SCN-${String(n).padStart(2, '0')}`,
        title: src!.title,
        industryDomain: target.industry || src!.industryDomain,
        csdmFocus: src!.csdmFocus,
        targetStage: src!.targetStage,
        description: src!.description,
        expectedOutcome: src!.expectedOutcome,
        primaryServiceName: '',
        linkedTables: [...src!.linkedTables],
        priority: src!.priority,
        status: 'planned' as const,
        createdBy: user.id,
        createdAt: ts,
      };
      state.customer_scenarios.push(copy);
      return copy;
    });
    auditChange(req, 'CUSTOMER_SCENARIOS_CLONED', 'customer_scenarios', target.id, {
      customerId: target.id,
      sourceScenarioIds: ids,
      created: created.map((c) => c.id),
    });
    res.json({ success: true, data: created });
  });

  // ------------------------------------------------------------------ Value & ROI per project
  const normalizeCurrency = (raw: unknown): ProjectValueCaseRecord['inputs']['currency'] =>
    raw === 'GBP' || raw === 'INR' ? raw : 'EUR';

  router.get('/projects/:id/value-case', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(req.authUser!, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    const vc = state.project_value_cases.find((v) => v.projectId === p.id) || null;
    if (!vc) {
      res.json({ success: true, data: null });
      return;
    }
    const currency = normalizeCurrency(vc.inputs?.currency);
    res.json({
      success: true,
      data: currency === vc.inputs?.currency ? vc : { ...vc, inputs: { ...vc.inputs, currency } },
    });
  });

  router.put('/projects/:id/value-case', requireAuth, (req: Req, res) => {
    const user = req.authUser!;
    const perms = ROLE_PERMISSIONS_MATRIX[user.role];
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(user, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    if (!perms.canManageSdlc && !perms.canUpdateAssignedStories) {
      res.status(403).json({ success: false, message: 'Your role can view but not change the value case.' });
      return;
    }
    if (rejectUnknownFields(res, req.body, VALUE_SPEC)) return;
    const checked = parsePatchOrReply(res, req.body || {}, VALUE_SPEC);
    if (!checked) return;
    const ts = new Date().toISOString();
    let vc = state.project_value_cases.find((v) => v.projectId === p.id);
    if (!vc) {
      vc = { id: newUuid(), projectId: p.id, inputs: { ...EMPTY_VALUE_INPUTS }, updatedBy: user.id, updatedAt: ts };
      state.project_value_cases.push(vc);
    }
    if (checked.fields.length) {
      const nextInputs = { ...vc.inputs, ...(checked.values as any) };
      nextInputs.currency = normalizeCurrency(nextInputs.currency);
      vc.inputs = nextInputs;
      vc.updatedBy = user.id;
      vc.updatedAt = ts;
      auditChange(req, 'VALUE_CASE_UPDATED', 'project_value_cases', vc.id, { projectId: p.id, fields: checked.fields });
    } else if (vc.inputs?.currency !== normalizeCurrency(vc.inputs?.currency)) {
      vc.inputs = { ...vc.inputs, currency: 'EUR' };
    }
    res.json({ success: true, data: vc });
  });

  // ------------------------------------------------------------------ CI inspector edits
  router.get('/projects/:id/ci-overrides', requireAuth, (req: Req, res) => {
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(req.authUser!, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    res.json({ success: true, data: state.ci_overrides.filter((o) => o.customerId === p.customerId) });
  });

  router.put('/projects/:id/ci-overrides/:ciId', requireAuth, (req: Req, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const p = state.projects.find((x) => x.id === req.params.id);
    if (!p || !canAccessProject(user, p.id)) {
      res.status(404).json({ success: false, message: 'Project not found.' });
      return;
    }
    if (!ROLE_PERMISSIONS_MATRIX[user.role].canManageCmdbAndPdi) {
      res.status(403).json({ success: false, message: 'Your role cannot edit CI attributes.' });
      return;
    }
    const ciId = String(req.params.ciId || '');
    if (!CI_ID_RE.test(ciId)) {
      sendFieldError(res, 400, 'ciId', 'Not a valid CI id.');
      return;
    }
    if (rejectUnknownFields(res, req.body, CI_OVERRIDE_SPEC)) return;
    const checked = parsePatchOrReply(res, req.body || {}, CI_OVERRIDE_SPEC);
    if (!checked) return;
    const ts = new Date().toISOString();
    let o = state.ci_overrides.find((x) => x.customerId === p.customerId && x.ciId === ciId);
    if (!o) {
      o = { id: newUuid(), customerId: p.customerId, projectId: p.id, ciId, ciName: '', updatedBy: user.id, updatedAt: ts } as CiOverrideRecord;
      state.ci_overrides.push(o);
    }
    if (checked.fields.length) {
      Object.assign(o, checked.values);
      o.projectId = p.id;
      o.updatedBy = user.id;
      o.updatedAt = ts;
      auditChange(req, 'CI_OVERRIDE_SAVED', 'ci_overrides', o.id, {
        projectId: p.id,
        customerId: p.customerId,
        ciId,
        fields: checked.fields,
      });
    }
    res.json({ success: true, data: o });
  });
}

// ------------------------------------------------------------------------------------------------
// Copy plan content from one project to another. Only plan content is copied: names, structure,
// descriptions. Nothing customer-specific (sponsor, people, sprint/assignee links, progress,
// statuses, ServiceNow details) and nothing outside the two projects the caller can see.
// ------------------------------------------------------------------------------------------------
export function cloneProjectParts(
  state: RelationalDatabaseState,
  source: ProjectRecord,
  target: ProjectRecord,
  parts: ClonePart[],
  userId: string,
): Record<string, number> {
  const ts = new Date().toISOString();
  const counts: Record<string, number> = {};
  const want = new Set(parts);
  const prefix = target.code.split('-')[1] || 'ST';

  if (want.has('charter')) {
    const src = state.project_charters.find((c) => c.projectId === source.id);
    let dst = state.project_charters.find((c) => c.projectId === target.id);
    if (src) {
      if (!dst) {
        dst = {
          id: newUuid(),
          projectId: target.id,
          executiveSummary: '',
          businessCase: '',
          objectives: [],
          inScope: [],
          outOfScope: [],
          successCriteria: [],
          sponsorName: '',
          signoffStatus: 'draft',
          signedOffAt: null,
          updatedBy: userId,
          updatedAt: ts,
        };
        state.project_charters.push(dst);
      }
      dst.executiveSummary = src.executiveSummary;
      dst.businessCase = src.businessCase;
      dst.objectives = [...src.objectives];
      dst.inScope = [...src.inScope];
      dst.outOfScope = [...src.outOfScope];
      dst.successCriteria = [...src.successCriteria];
      // The sponsor and sign-off belong to the target customer: not copied.
      dst.signoffStatus = 'draft';
      dst.signedOffAt = null;
      dst.updatedBy = userId;
      dst.updatedAt = ts;
      counts.charter = 1;
    } else counts.charter = 0;
  }

  if (want.has('milestones')) {
    const src = state.project_milestones.filter((m) => m.projectId === source.id);
    for (const m of src) {
      state.project_milestones.push({
        id: newUuid(),
        projectId: target.id,
        phaseNumber: m.phaseNumber,
        title: m.title,
        description: m.description,
        ownerId: userId,
        startDate: target.startDate,
        dueDate: target.targetEndDate,
        progressPct: 0,
        status: 'not_started',
        deliverablesSummary: m.deliverablesSummary,
      });
    }
    counts.milestones = src.length;
  }

  if (want.has('sprints')) {
    const src = state.sprints.filter((s) => s.projectId === source.id);
    for (const s of src) {
      state.sprints.push({
        id: newUuid(),
        projectId: target.id,
        name: s.name,
        goal: s.goal,
        startDate: target.startDate,
        endDate: target.targetEndDate,
        status: 'planned',
        velocityTarget: s.velocityTarget,
        createdAt: ts,
      });
    }
    counts.sprints = src.length;
  }

  if (want.has('stories')) {
    const src = state.stories.filter((s) => s.projectId === source.id);
    let n = state.stories.filter((s) => s.projectId === target.id).length;
    for (const s of src) {
      n += 1;
      state.stories.push({
        id: newUuid(),
        projectId: target.id,
        sprintId: null,
        epic: s.epic,
        storyKey: `${prefix}-${100 + n}`,
        title: s.title,
        description: s.description,
        type: s.type,
        status: 'backlog',
        priority: s.priority,
        storyPoints: s.storyPoints,
        assigneeId: null,
        acceptanceCriteria: [...s.acceptanceCriteria],
        csdmDomain: s.csdmDomain,
        dueDate: null,
        createdBy: userId,
        createdAt: ts,
        updatedAt: ts,
      });
    }
    counts.stories = src.length;
  }

  if (want.has('risks')) {
    const src = state.project_risks.filter((r) => r.projectId === source.id);
    for (const r of src) {
      state.project_risks.unshift({
        id: newUuid(),
        projectId: target.id,
        riskKey: `RSK-${String(state.project_risks.length + 1).padStart(3, '0')}`,
        title: r.title,
        category: r.category,
        likelihood: r.likelihood,
        impact: r.impact,
        severityScore: r.likelihood * r.impact,
        mitigationPlan: r.mitigationPlan,
        ownerId: userId,
        status: 'open',
        createdAt: ts,
      });
    }
    counts.risks = src.length;
  }

  if (want.has('actionPlans')) {
    const src = state.action_plans.filter((a) => a.projectId === source.id);
    for (const a of src) {
      state.action_plans.unshift({
        id: newUuid(),
        projectId: target.id,
        title: a.title,
        category: a.category,
        priority: a.priority as StoryPriority,
        ownerId: userId,
        dueDate: target.targetEndDate,
        status: 'open',
        csdmTableRef: a.csdmTableRef,
        createdAt: ts,
      });
    }
    counts.actionPlans = src.length;
  }
  return counts;
}
