import express from 'express';
import { consentFor, instanceKey, recordScoreSafely, scoreHistoryFor, setConsent, validateConsentPatch } from './assuranceScores.ts';
import { enterpriseDb } from './database.ts';
import { buildEvidencePack, evidencePackCsv, verifyEvidencePack } from './evidencePack.ts';
import { PdiRuntimeStore } from './pdiRuntime.ts';
import { getWriteSettingsStore, resolveTenantId } from './serviceNowWriteSettings.ts';
import { computeAssurance } from '../services/assurance.ts';

export function registerAssuranceRoutes(app: express.Express, runtime: PdiRuntimeStore): void {
  // Assurance score records (counts and percentages only). Never contacts ServiceNow.
  app.get('/api/v1/assurance/scores', (_req, res) => {
    res.json({ success: true, ...scoreHistoryFor(runtime.buildSafePdiConfig()) });
  });

  app.post('/api/v1/assurance/scores', (req, res) => {
    const record = recordScoreSafely(
      'manual',
      {
        cis: runtime.cis,
        relationships: runtime.relationships,
        operationalData: runtime.operationalData,
        pdiConfig: runtime.buildSafePdiConfig(),
      },
      (req as any).authUser?.id,
    );
    if (!record) {
      res.status(409).json({ success: false, message: 'No CMDB data is loaded, so there is nothing to score.' });
      return;
    }
    res.status(201).json({ success: true, record });
  });

  // Regulatory evidence pack built from data read by the server (ci-compass-evidence/2).
  // Fails closed: incomplete reads, reference data or a workspace that can write = INCOMPLETE.
  app.get('/api/v1/assurance/evidence-pack', async (req, res) => {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const fwRaw = String(req.query.framework || '').toUpperCase();
    const framework = fwRaw === 'DORA' || fwRaw === 'NIS2' ? (fwRaw as 'DORA' | 'NIS2') : undefined;
    if (!runtime.cis.length) {
      res.status(409).json({ success: false, message: 'No CMDB data is loaded, so there is no evidence to pack.' });
      return;
    }
    try {
      const user = (req as any).authUser || {};
      const pdiConfig = runtime.buildSafePdiConfig();
      const writeSettings = await getWriteSettingsStore().get(resolveTenantId(req));
      const result = computeAssurance({
        cis: runtime.cis,
        relationships: runtime.relationships,
        operationalData: runtime.operationalData,
        pdiConfig,
      });
      const pack = buildEvidencePack({
        result,
        pdiConfig,
        writeSettings,
        generatedBy: { email: String(user.email || ''), role: String(user.role || '') },
        framework,
      });
      enterpriseDb.appendAudit({
        actorId: String(user.id || ''),
        actorEmail: String(user.email || ''),
        actorRole: String(user.role || ''),
        action: 'EVIDENCE_PACK_EXPORTED',
        entityType: 'evidence_pack',
        entityId: pack.integrity!.sha256,
        details: {
          sha256: pack.integrity!.sha256,
          status: pack.status,
          instance: pack.instance,
          format,
          framework: pack.framework,
          incompleteReasons: pack.incompleteReasons.length,
          functions: pack.functions.length,
        },
        ipAddress: req.ip || req.socket?.remoteAddress || '',
      });
      const stamp = pack.generatedAt.replace(/[:.]/g, '-');
      const tag = pack.status === 'complete' ? '' : '-INCOMPLETE';
      res.setHeader('X-Evidence-Sha256', pack.integrity!.sha256);
      res.setHeader('X-Evidence-Status', pack.status);
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="ci-compass-evidence${tag}-${stamp}.csv"`);
        res.send(evidencePackCsv(pack));
        return;
      }
      res.setHeader('Content-Disposition', `attachment; filename="ci-compass-evidence${tag}-${stamp}.json"`);
      res.type('application/json').send(JSON.stringify(pack, null, 2));
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'Could not build the evidence pack.' });
    }
  });

  app.post('/api/v1/assurance/evidence-pack/verify', (req, res) => {
    const v = verifyEvidencePack(req.body);
    if (!v.ok) {
      res.status(400).json({ success: false, message: v.error });
      return;
    }
    const issued = v.matches
      ? enterpriseDb.getState().audit_logs.find((a) => a.action === 'EVIDENCE_PACK_EXPORTED' && a.entityId === v.computed)
      : undefined;
    res.json({
      success: true,
      matches: v.matches,
      claimedSha256: v.claimed,
      computedSha256: v.computed,
      issuedRecord: issued ? { at: issued.createdAt, by: issued.actorEmail, format: issued.details?.format } : null,
      message: !v.matches
        ? 'The pack was changed after it was issued: its contents do not match its SHA-256.'
        : issued
          ? 'Unchanged and issued by this server.'
          : 'Unchanged, but no issue record was found in the recent audit log of this server.',
    });
  });

  app.get('/api/v1/assurance/consent', (_req, res) => {
    const instance = instanceKey(runtime.buildSafePdiConfig());
    res.json({ success: true, instance, consent: consentFor(instance) });
  });

  app.put('/api/v1/assurance/consent', (req, res) => {
    const instance = instanceKey(runtime.buildSafePdiConfig());
    if (instance === 'reference-data') {
      res.status(409).json({ success: false, message: 'Reference data is never pooled. Connect or import a client instance first.' });
      return;
    }
    const { patch, error } = validateConsentPatch(req.body);
    if (!patch) {
      res.status(400).json({ success: false, message: error });
      return;
    }
    const authUser = (req as any).authUser;
    const before = consentFor(instance);
    const consent = setConsent(instance, patch, authUser?.id || 'unknown');
    enterpriseDb.appendAudit({
      actorId: authUser?.id || 'unknown',
      actorEmail: authUser?.email || '',
      actorRole: authUser?.role || '',
      action: 'BENCHMARK_CONSENT_UPDATED',
      entityType: 'benchmark_consent',
      entityId: instance,
      details: { from: before ? { pooling: before.pooling, contractReference: before.contractReference } : null, to: patch },
      ipAddress: req.ip || req.socket?.remoteAddress || '',
    });
    res.json({ success: true, instance, consent });
  });
}
