import express from 'express';
import { generateStructuredAiJson, isExternalAiAllowed, isServerAiConfigured } from './aiGateway.ts';
import { enterpriseDb } from './database.ts';
import type { AuthenticatedRequest } from './enterpriseRoutes.ts';

export interface AiTriageResponse {
  rootCauseHypothesis: string;
  recommendedRunbook: string;
  regulatoryAssessment: string;
  containmentSteps: string[];
  humanOversightNote: string;
}

export interface AiChangeRiskResponse {
  verdict: string;
  blastAnalysis: string;
  complianceChecks: string[];
  mitigationSteps: string[];
  humanOversightNote: string;
}

export interface AiProblemRcaResponse {
  fiveWhys: string[];
  preventiveChange: string;
  telemetryEvidence: string;
  humanOversightNote: string;
}

export interface AiExecutiveBriefResponse {
  headline: string;
  valueProtectionFocus: string;
  topRegulatoryAction: string;
  governancePriority: string;
}

function checkAiReady(res: express.Response): boolean {
  if (!isExternalAiAllowed()) {
    res.status(403).json({
      success: false,
      code: 'EXTERNAL_AI_DISABLED',
      message:
        'External AI synthesis is switched off: enable EXTERNAL_AI_ALLOWED=true where approved by your organization.',
    });
    return false;
  }
  if (!isServerAiConfigured()) {
    res.status(400).json({
      success: false,
      code: 'AI_KEY_MISSING',
      message: 'Server AI secret key is not configured.',
    });
    return false;
  }
  return true;
}

function formatAiError(res: express.Response, err: any, fallback: string): void {
  const status =
    typeof err?.status === 'number'
      ? err.status
      : typeof err?.statusCode === 'number'
        ? err.statusCode
        : 502;
  const msg = String(err?.message || fallback);
  res.status(status).json({
    success: false,
    message: msg.includes('high demand') || status === 503
      ? 'The AI reasoning service is temporarily busy. Please retry in a few moments.'
      : msg,
  });
}

function auditAiCall(req: express.Request, action: string, entityId: string, details: Record<string, unknown>): void {
  const user = (req as AuthenticatedRequest).authUser;
  if (!user) return;
  try {
    enterpriseDb.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action,
      entityType: 'ai_operations',
      entityId,
      details,
      ipAddress: req.ip || req.socket?.remoteAddress || '',
    });
  } catch {
    // ignore when DB is uninitialized in isolated unit checks
  }
}

export function registerAiOperationsRoutes(app: express.Express): void {
  app.post('/api/v1/ai/operations/triage', async (req, res) => {
    const body = (req.body || {}) as Record<string, any>;
    const incident = body.incident;
    if (!incident || !incident.number) {
      res.status(400).json({ success: false, message: 'Incident payload with number is required.' });
      return;
    }
    if (!checkAiReady(res)) return;

    try {
      const blastSummary = body.blastSummary || {};
      const contents = JSON.stringify({
        incident,
        blastSummary,
        projectContext: body.projectContext || null,
      });

      const result = await generateStructuredAiJson<AiTriageResponse>({
        contents,
        systemInstruction: `You are an Enterprise ITSM & CSDM Triage Advisor. Produce a concise structured triage brief strictly from the provided ServiceNow incident and CSDM blast-radius payload. Never invent CI names or numbers not present in the input. Address NIS2/DORA incident reporting relevance and EU AI Act Art. 14 human oversight. Return valid JSON matching:
{
  "rootCauseHypothesis": "1-2 concise sentences",
  "recommendedRunbook": "1-2 concise sentences",
  "regulatoryAssessment": "1-2 concise sentences",
  "containmentSteps": ["2-4 concrete actions"],
  "humanOversightNote": "1 concise sentence requiring named human sign-off before any ServiceNow action"
}`,
        maxRetries: 2,
        logTag: 'OperationsTriage',
      });

      auditAiCall(req, 'AI_OPERATIONS_TRIAGE', String(incident.number), {
        priority: incident.priority,
        mapped: Boolean(blastSummary.mapped),
      });

      res.json({ success: true, data: result.data });
    } catch (err: any) {
      formatAiError(res, err, 'Incident triage synthesis failed.');
    }
  });

  app.post('/api/v1/ai/operations/change-risk', async (req, res) => {
    const body = (req.body || {}) as Record<string, any>;
    const change = body.change;
    const assessment = body.assessment;
    if (!change || !change.number || !assessment) {
      res.status(400).json({
        success: false,
        message: 'Change payload and deterministic risk assessment are required.',
      });
      return;
    }
    if (!checkAiReady(res)) return;

    try {
      const result = await generateStructuredAiJson<AiChangeRiskResponse>({
        contents: JSON.stringify({
          change,
          assessment,
          projectContext: body.projectContext || null,
        }),
        systemInstruction: `You are an Enterprise Change Advisory Board (eCAB) Risk Analyst. Synthesize the deterministic Change Risk Score, CSDM blast radius, change overlaps and incident collisions provided in the payload. Never fabricate metrics. Return valid JSON matching:
{
  "verdict": "1-2 concise sentences",
  "blastAnalysis": "1-2 concise sentences",
  "complianceChecks": ["1-3 concise DORA/NIS2/ITIL checks"],
  "mitigationSteps": ["2-4 concise pre-deployment safeguards"],
  "humanOversightNote": "1 concise sentence requiring named CAB/eCAB approval"
}`,
        maxRetries: 2,
        logTag: 'OperationsChangeRisk',
      });

      auditAiCall(req, 'AI_OPERATIONS_CHANGE_RISK', String(change.number), {
        riskScore: assessment.riskScore,
        riskTier: assessment.riskTier,
      });

      res.json({ success: true, data: result.data });
    } catch (err: any) {
      formatAiError(res, err, 'Change risk synthesis failed.');
    }
  });

  app.post('/api/v1/ai/operations/rca', async (req, res) => {
    const body = (req.body || {}) as Record<string, any>;
    const problem = body.problem;
    if (!problem || !problem.number) {
      res.status(400).json({ success: false, message: 'Problem record payload with number is required.' });
      return;
    }
    if (!checkAiReady(res)) return;

    try {
      const result = await generateStructuredAiJson<AiProblemRcaResponse>({
        contents: JSON.stringify({
          problem,
          cluster: body.cluster || null,
          projectContext: body.projectContext || null,
        }),
        systemInstruction: `You are a Principal Reliability & Problem Management Architect analyzing ServiceNow Problem records and clustered incident evidence. Ground every point strictly in the provided payload without inventing facts. Return valid JSON matching:
{
  "fiveWhys": ["3-5 concise diagnostic cause steps grounded in available telemetry"],
  "preventiveChange": "1-2 concise sentences on permanent fix and CSDM remediation",
  "telemetryEvidence": "1-2 concise sentences summarizing correlated incidents and CI lineage",
  "humanOversightNote": "1 concise sentence requiring human Problem Manager sign-off"
}`,
        maxRetries: 2,
        logTag: 'OperationsProblemRca',
      });

      auditAiCall(req, 'AI_OPERATIONS_PROBLEM_RCA', String(problem.number), {
        linkedIncidentsCount: Array.isArray(body.cluster?.linkedIncidents) ? body.cluster.linkedIncidents.length : 0,
      });

      res.json({ success: true, data: result.data });
    } catch (err: any) {
      formatAiError(res, err, 'Problem RCA synthesis failed.');
    }
  });

  app.post('/api/v1/ai/executive-brief', async (req, res) => {
    const body = (req.body || {}) as Record<string, any>;
    const summary = body.summary;
    const assurance = body.assurance;
    if (!summary || !assurance) {
      res.status(400).json({
        success: false,
        message: 'Executive summary and assurance metrics are required.',
      });
      return;
    }
    if (Number(summary?.trust?.totalCis ?? 0) === 0) {
      res.status(400).json({
        success: false,
        message: 'Executive brief requires live CMDB telemetry (0 CIs currently loaded).',
      });
      return;
    }
    if (!checkAiReady(res)) return;

    try {
      const result = await generateStructuredAiJson<AiExecutiveBriefResponse>({
        contents: JSON.stringify({
          projectName: body.projectName || 'Workspace Scope',
          verdict: summary.verdict,
          trust: summary.trust,
          counts: summary.counts,
          scores: assurance.scores,
          outcomes: (summary.outcomes || []).map((o: any) => ({
            id: o.id,
            question: o.question,
            figure: o.figure,
            status: o.status,
            answer: o.answer,
          })),
          decisions: summary.decisions,
        }),
        systemInstruction: `You translate ServiceNow CMDB/CSDM assurance scores and ITSM metrics into a crisp Board and CIO Executive Brief. Use ONLY figures present in the payload. Never invent percentages or financial figures. Return valid JSON matching:
{
  "headline": "1-2 concise executive sentences",
  "valueProtectionFocus": "1-2 concise sentences on service reliability and financial/cost impact",
  "topRegulatoryAction": "1-2 concise sentences on DORA/NIS2 and accountability readiness",
  "governancePriority": "1-2 concise sentences on the highest-leverage CMDB/AI gate action"
}`,
        maxRetries: 2,
        logTag: 'ExecutiveBrief',
      });

      auditAiCall(req, 'AI_EXECUTIVE_BRIEF', String(body.projectName || 'workspace'), {
        totalCis: summary.trust?.totalCis ?? 0,
      });

      res.json({ success: true, data: result.data });
    } catch (err: any) {
      formatAiError(res, err, 'Executive brief synthesis failed.');
    }
  });
}
