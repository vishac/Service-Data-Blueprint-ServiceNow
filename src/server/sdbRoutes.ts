/**
 * Service Data Blueprint (SDB) & ServiceNow Fluent Plugin Routes (/api/v1/sdb/* & /api/v1/servicenow-plugin/*)
 */
import express from 'express';
import type { SdbDataBlueprint } from '../types/sdb.ts';
import { enterpriseDb, newUuid } from './database.ts';
import { canAccessProject, requireAuth, requirePermission, type AuthenticatedRequest } from './enterpriseRoutes.ts';
import { DEFAULT_SDB_BLUEPRINT_TEMPLATES, evaluateBlueprintAgainstSnapshot } from './sdbBlueprintEngine.ts';
import { buildSdbAuditBrief } from './sdbAiAdvisor.ts';
import { generateServiceNowUpdateSetXml, getServiceNowPluginManifest } from './servicenowXmlPackager.ts';
import { DEFAULT_TENANT_ID, getWriteSettingsStore } from './serviceNowWriteSettings.ts';

function ensureCustomerBlueprintsSeeded(customerId: string, projectId: string | null, actorId: string): SdbDataBlueprint[] {
  const state = enterpriseDb.getState();
  const list = (state.data_blueprints ||= []);
  const existing = list.filter(
    (b) => b.customerId === customerId && (projectId ? !b.projectId || b.projectId === projectId : !b.projectId),
  );
  if (existing.length > 0) return existing;

  const nowIso = new Date().toISOString();
  const seeded: SdbDataBlueprint[] = DEFAULT_SDB_BLUEPRINT_TEMPLATES.map((tpl) => ({
    ...tpl,
    id: `${tpl.id}-${customerId.slice(0, 8)}`,
    customerId,
    projectId: null,
    createdBy: actorId,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
  list.push(...seeded);
  return seeded;
}

function resolveSnapshotForScope(customerId: string, projectId: string | null) {
  const state = enterpriseDb.getState();
  const caches = state.scoped_topology_cache || [];
  if (projectId) {
    const projectCache = caches.find((c) => c.projectId === projectId && c.cis.length > 0);
    if (projectCache) return projectCache;
  }
  const customerCache = caches.find((c) => c.customerId === customerId && c.cis.length > 0);
  if (customerCache) return customerCache;
  return caches[0] || null;
}

export function createSdbRouter(getRuntimeSnapshot?: () => {
  cis: any[];
  relationships: any[];
  operationalData: any;
  pdiConfig: { instanceUrl?: string };
}): express.Router {
  const router = express.Router();

  router.get('/sdb/blueprints', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
    let customerId = typeof req.query.customerId === 'string' && req.query.customerId ? req.query.customerId : '';

    if (projectId) {
      if (!canAccessProject(user, projectId)) {
        return res.status(403).json({ error: 'Project access denied.' });
      }
      const proj = (state.projects || []).find((p) => p.id === projectId);
      if (proj) customerId = proj.customerId;
    }
    if (!customerId) {
      customerId = state.customers?.[0]?.id || 'default';
    }

    const blueprints = ensureCustomerBlueprintsSeeded(customerId, projectId, user.id);
    return res.json({ data: blueprints });
  });

  router.post('/sdb/blueprints', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const body = req.body || {};
    const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null;
    if (projectId && !canAccessProject(user, projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }
    const proj = projectId ? (state.projects || []).find((p) => p.id === projectId) : null;
    const customerId = String(body.customerId || proj?.customerId || state.customers?.[0]?.id || 'default');
    const name = String(body.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'Blueprint name is required.' });
    }

    const nowIso = new Date().toISOString();
    const blueprint: SdbDataBlueprint = {
      id: newUuid(),
      customerId,
      projectId,
      name,
      csdmStage: body.csdmStage || 'Foundation',
      frameworkFamily: body.frameworkFamily || 'CSDM 5',
      description: String(body.description || ''),
      isTemplate: false,
      active: body.active !== false,
      scheduleCron: String(body.scheduleCron || '0 3 * * *'),
      nodes: Array.isArray(body.nodes) ? body.nodes : [],
      relationships: Array.isArray(body.relationships) ? body.relationships : [],
      createdBy: user.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    (state.data_blueprints ||= []).unshift(blueprint);
    return res.status(201).json({ data: blueprint });
  });

  router.patch('/sdb/blueprints/:id', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const bp = (state.data_blueprints || []).find((b) => b.id === req.params.id);
    if (!bp) return res.status(404).json({ error: 'Blueprint not found.' });
    if (bp.projectId && !canAccessProject(req.authUser!, bp.projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }

    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim()) bp.name = body.name.trim();
    if (typeof body.description === 'string') bp.description = body.description;
    if (typeof body.active === 'boolean') bp.active = body.active;
    if (typeof body.scheduleCron === 'string') bp.scheduleCron = body.scheduleCron;
    if (Array.isArray(body.nodes)) bp.nodes = body.nodes;
    if (Array.isArray(body.relationships)) bp.relationships = body.relationships;
    bp.updatedAt = new Date().toISOString();

    return res.json({ data: bp });
  });

  router.delete('/sdb/blueprints/:id', requireAuth, requirePermission('canManageCmdbAndPdi'), (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const list = (state.data_blueprints ||= []);
    const idx = list.findIndex((b) => b.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: 'Blueprint not found.' });
    const target = list[idx];
    if (target.isTemplate) {
      return res.status(400).json({ error: 'Built-in CSDM blueprint templates cannot be deleted; toggle active status instead.' });
    }
    if (target.projectId && !canAccessProject(req.authUser!, target.projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }
    list.splice(idx, 1);
    return res.json({ deleted: true });
  });

  router.post('/sdb/audits/run', requireAuth, requirePermission('canRunAiAdvisor'), (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const body = req.body || {};
    const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null;
    if (projectId && !canAccessProject(user, projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }

    const proj = projectId ? (state.projects || []).find((p) => p.id === projectId) : null;
    const customerId = String(body.customerId || proj?.customerId || state.customers?.[0]?.id || 'default');
    const available = ensureCustomerBlueprintsSeeded(customerId, projectId, user.id);
    const blueprint = available.find((b) => b.id === body.blueprintId) || available[0];
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found.' });
    }

    const scopedCache = resolveSnapshotForScope(customerId, projectId);
    const runtimeSnap = getRuntimeSnapshot?.();
    const cis = scopedCache?.cis?.length ? scopedCache.cis : runtimeSnap?.cis || [];
    const relationships = scopedCache?.relationships?.length ? scopedCache.relationships : runtimeSnap?.relationships || [];
    const operationalData = scopedCache?.operationalData || runtimeSnap?.operationalData || {
      incidents: [],
      changes: [],
      problems: [],
      alerts: [],
      discoveryStatuses: [],
      assets: [],
      softwareInstalls: [],
      licenses: [],
      relTypes: [],
      knowledgeArticles: [],
      locations: [],
      subscribers: [],
    };
    const instanceHost =
      scopedCache?.pdiConfig?.instanceUrl ||
      runtimeSnap?.pdiConfig?.instanceUrl ||
      'unconnected-instance';

    const { auditRun, tasks } = evaluateBlueprintAgainstSnapshot({
      blueprint,
      cis,
      relationships,
      operationalData,
      instanceHost,
      executedBy: user.email || user.id,
    });

    (state.blueprint_audit_runs ||= []).unshift(auditRun);
    const existingTasks = (state.blueprint_audit_tasks ||= []).filter(
      (t) => !(t.blueprintId === blueprint.id && t.customerId === customerId && t.status === 'open'),
    );
    state.blueprint_audit_tasks = [...tasks, ...existingTasks].slice(0, 3000);

    return res.status(201).json({ data: auditRun, tasksCreated: tasks.length });
  });

  router.get('/sdb/audits', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
    if (projectId && !canAccessProject(user, projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }
    const runs = (state.blueprint_audit_runs || []).filter((r) => (!projectId || r.projectId === projectId));
    return res.json({ data: runs.slice(0, 100) });
  });

  router.get('/sdb/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
    const ownerFilter = typeof req.query.owner === 'string' ? req.query.owner.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    if (projectId && !canAccessProject(user, projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }

    const tasks = (state.blueprint_audit_tasks || []).filter((t) => {
      if (projectId && t.projectId && t.projectId !== projectId) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (ownerFilter && !t.ownerName.toLowerCase().includes(ownerFilter) && !t.supportGroup.toLowerCase().includes(ownerFilter)) {
        return false;
      }
      return true;
    });
    return res.json({ data: tasks.slice(0, 300) });
  });

  router.patch('/sdb/tasks/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const task = (state.blueprint_audit_tasks || []).find((t) => t.id === req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (task.projectId && !canAccessProject(req.authUser!, task.projectId)) {
      return res.status(403).json({ error: 'Project access denied.' });
    }

    const body = req.body || {};
    const nextStatus = body.status;
    if (nextStatus === 'open' || nextStatus === 'in_progress' || nextStatus === 'resolved' || nextStatus === 'deferred') {
      task.status = nextStatus;
      task.updatedAt = new Date().toISOString();
    }

    const settings = await getWriteSettingsStore().get(DEFAULT_TENANT_ID);
    return res.json({
      data: task,
      assessmentModeLocked: settings.assessmentMode || !settings.writesEnabled,
    });
  });

  router.post('/sdb/ai-brief', requireAuth, requirePermission('canRunAiAdvisor'), async (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const runId = String(req.body?.auditRunId || '');
    const auditRun = (state.blueprint_audit_runs || []).find((r) => r.id === runId) || state.blueprint_audit_runs?.[0];
    if (!auditRun) {
      return res.status(404).json({ error: 'No audit run available to summarize.' });
    }
    const brief = await buildSdbAuditBrief(auditRun);
    return res.json({ data: brief });
  });

  router.get('/servicenow-plugin/manifest', requireAuth, (_req, res) => {
    return res.json({ data: getServiceNowPluginManifest() });
  });

  router.get('/servicenow-plugin/update-set.xml', requireAuth, (_req, res) => {
    const xml = generateServiceNowUpdateSetXml();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="x_1900530_ci_compa_update_set.xml"');
    return res.status(200).send(xml);
  });

  return router;
}
