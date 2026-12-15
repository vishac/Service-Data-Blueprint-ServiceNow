import express from 'express';
import { CSDM_DOMAINS_INFO } from '../data/mockCsdmData.ts';
import { computeBlastRadiusFromSnapshot } from './blastRadiusHelper.ts';
import { enterpriseDb } from './database.ts';
import { PdiRuntimeStore } from './pdiRuntime.ts';

export function registerCmdbRoutes(app: express.Express, runtime: PdiRuntimeStore): void {
  app.get('/api/v1/cmdb/cis', (_req, res) => {
    res.json({
      success: true,
      count: runtime.cis.length,
      data: runtime.cis,
    });
  });

  app.get('/api/v1/cmdb/cis/:id', (req, res) => {
    const ci = runtime.cis.find((c) => c.id === req.params.id);
    if (!ci) {
      res.status(404).json({ success: false, error: 'Configuration Item not found' });
      return;
    }
    res.json({ success: true, data: ci });
  });

  app.patch('/api/v1/cmdb/cis/:id', (req, res) => {
    // Only the two fields the inspector edits may change; anything else is refused.
    // Per-customer edits that must survive a restart go to PUT /api/v1/projects/:id/ci-overrides/:ciId.
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    const allowed = ['owner', 'criticality'];
    const CRIT = ['mission_critical', 'business_critical', 'operational', 'non_critical', 'unspecified'];
    if (!body) {
      res.status(400).json({ success: false, error: 'Expected a JSON object.' });
      return;
    }
    const extra = Object.keys(body).filter((k) => !allowed.includes(k));
    if (extra.length) {
      res.status(400).json({ success: false, error: `Field not editable: ${extra[0]}`, field: extra[0] });
      return;
    }
    if ('owner' in body && (typeof body.owner !== 'string' || body.owner.trim().length > 200)) {
      res.status(400).json({ success: false, error: 'Owner must be text of at most 200 characters.', field: 'owner' });
      return;
    }
    if ('criticality' in body && !CRIT.includes(body.criticality)) {
      res.status(400).json({ success: false, error: 'Unknown criticality.', field: 'criticality' });
      return;
    }
    const ci = runtime.cis.find((c) => c.id === req.params.id);
    if (!ci) {
      res.status(404).json({ success: false, error: 'Configuration Item not found' });
      return;
    }
    if ('owner' in body) (ci as any).owner = body.owner.trim();
    if ('criticality' in body) (ci as any).criticality = body.criticality;
    runtime.emitBroadcast('CI_UPDATED', ci);
    res.json({ success: true, data: ci });
  });

  app.get('/api/v1/cmdb/relationships', (_req, res) => {
    res.json({
      success: true,
      count: runtime.relationships.length,
      data: runtime.relationships,
    });
  });

  app.get('/api/v1/csdm/domains', (_req, res) => {
    res.json({
      success: true,
      data: CSDM_DOMAINS_INFO,
    });
  });

  app.get('/api/v1/events/history', (_req, res) => {
    res.json({
      success: true,
      data: runtime.events,
    });
  });

  app.get('/api/v1/blast-radius/:ciId', (req, res) => {
    const analysis = computeBlastRadiusFromSnapshot({
      ciId: req.params.ciId,
      cis: runtime.cis,
      relationships: runtime.relationships,
      operationalData: runtime.operationalData,
    });
    if (!analysis) {
      res.status(404).json({ success: false, error: 'CI not found' });
      return;
    }
    res.json({ success: true, data: analysis });
  });

  app.post('/api/v1/simulation/chaos', (req, res) => {
    const { targetCiId, scenario } = req.body || {};
    const targetId = targetCiId || runtime.cis[0]?.id || '';
    const targetCi = runtime.cis.find((c) => c.id === targetId);
    if (!targetCi) {
      res.status(404).json({ success: false, message: 'No Configuration Item available for simulation.' });
      return;
    }

    runtime.activeChaosScenario = {
      id: 'CHAOS-' + Date.now().toString().slice(-4),
      targetCiId: targetCi.id,
      description: scenario || `Simulated failure on ${targetCi.name}`,
      startTime: new Date().toISOString(),
    };

    targetCi.status = 'critical';

    runtime.emitBroadcast('INCIDENT_TRIGGERED', {
      scenario: runtime.activeChaosScenario,
      targetCi,
    });

    res.json({ success: true, data: runtime.activeChaosScenario });
  });

  app.post('/api/v1/simulation/resolve', (_req, res) => {
    runtime.activeChaosScenario = null;
    for (const ci of runtime.cis) {
      if (ci.status === 'critical' || ci.status === 'degraded') {
        ci.status = 'operational';
      }
    }
    runtime.emitBroadcast('INCIDENT_RESOLVED', {
      message: 'Baseline restored.',
    });
    res.json({ success: true, message: 'All incidents resolved' });
  });

  app.get('/api/v1/governance/state', (_req, res) => {
    res.json({
      success: true,
      dedupTasks: runtime.dedupTasks,
      dataPolicies: runtime.dataPolicies,
      healthIssues: runtime.healthIssues,
      operationalData: runtime.operationalData,
      reviewDecisions: enterpriseDb.getState().governance_review_decisions || [],
    });
  });

  app.get('/api/v1/governance/review-decisions', (_req, res) => {
    res.json({
      success: true,
      decisions: enterpriseDb.getState().governance_review_decisions || [],
    });
  });

  app.post('/api/v1/governance/review-decisions', (req, res) => {
    const { itemKey, queueType, ciId, ciName, decision, proposedValue, reviewedBy } = req.body || {};
    if (!itemKey || !queueType || (decision !== 'approved' && decision !== 'rejected')) {
      res.status(400).json({ success: false, message: 'itemKey, queueType and decision (approved|rejected) are required.' });
      return;
    }
    const state = enterpriseDb.getState();
    const list = state.governance_review_decisions || [];
    const record = {
      itemKey: String(itemKey),
      queueType,
      ciId: String(ciId || ''),
      ciName: String(ciName || ''),
      decision,
      proposedValue: String(proposedValue || ''),
      reviewedBy: String(reviewedBy || 'CMDB Steward'),
      reviewedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
      appliedToServiceNow: false,
    };
    const idx = list.findIndex((d) => d.itemKey === record.itemKey);
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);
    state.governance_review_decisions = list;
    enterpriseDb.save();
    res.json({ success: true, decisions: list });
  });

  app.post('/api/v1/governance/remediate-health', (req, res) => {
    const { issueId, status = 'whitelisted' } = req.body || {};
    const resolvedStatus = status === 'remediated' ? 'remediated' : 'whitelisted';
    runtime.healthIssues = runtime.healthIssues.map((h) =>
      h.id === issueId ? { ...h, status: resolvedStatus } : h,
    );
    runtime.emitBroadcast('PDI_SYNCED', {
      healthIssues: runtime.healthIssues,
    });
    res.json({
      success: true,
      appliedToServiceNow: false,
      note: 'Recorded in workbench triage queue; re-scan PDI after fixing the CI in ServiceNow.',
      healthIssues: runtime.healthIssues,
    });
  });

  app.post('/api/v1/governance/remediate-dedup', (req, res) => {
    const { taskId, masterId } = req.body || {};
    runtime.dedupTasks = runtime.dedupTasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            state: 'remediated',
            selectedMasterId: masterId,
            remediatedDate: new Date().toISOString().replace('T', ' ').slice(0, 19),
            remediatedBy: 'Workbench Steward (Pending ServiceNow Merge)',
          }
        : t,
    );
    runtime.emitBroadcast('PDI_SYNCED', {
      dedupTasks: runtime.dedupTasks,
    });
    res.json({
      success: true,
      appliedToServiceNow: false,
      note: 'Master CI candidate recorded in workbench. Execute merge inside ServiceNow Duplicate CI Remediator; next PDI scan reflects live ServiceNow state.',
      dedupTasks: runtime.dedupTasks,
    });
  });
}
