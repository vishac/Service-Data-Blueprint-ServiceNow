/**
 * Optional Smart AI Advisor for Service Data Blueprint (SDB) Audit Runs.
 * Uses only the neutral server AI gateway when configured and falls back cleanly
 * to deterministic root-cause guidance without external dependencies.
 */
import type { SdbAuditRun } from '../types/sdb.ts';
import { generateStructuredAiJson, isExternalAiAllowed, isServerAiConfigured } from './aiGateway.ts';

export interface SdbAiBriefResponse {
  mode: 'ai_grounded' | 'deterministic_fallback';
  headline: string;
  priorityActions: string[];
  guardrailNote: string;
}

export async function buildSdbAuditBrief(auditRun: SdbAuditRun): Promise<SdbAiBriefResponse> {
  const topRules = auditRun.ruleResults.filter((r) => r.failedCount > 0).slice(0, 5);
  const deterministic: SdbAiBriefResponse = {
    mode: 'deterministic_fallback',
    headline:
      topRules.length > 0
        ? `${auditRun.blueprintName} scored ${auditRun.overallCompliancePct}% across ${auditRun.exactUniverseCount} CIs with ${auditRun.failCount} open rule gaps.`
        : `${auditRun.blueprintName} achieved ${auditRun.overallCompliancePct}% compliance with zero open blueprint violations.`,
    priorityActions:
      topRules.length > 0
        ? topRules.map(
            (r) =>
              `Remediate "${r.ruleLabel}" on ${r.tableName} (${r.failedCount} failed records, blast radius ${r.blastRadiusScore}).`,
          )
        : ['Maintain scheduled daily audits and link completed blueprints into CSDM maturity tracking.'],
    guardrailNote: 'Deterministic telemetry evaluation applied. Human approval and IRE validation remain mandatory before any CMDB write.',
  };

  if (!isServerAiConfigured() || !isExternalAiAllowed()) {
    return deterministic;
  }

  try {
    const res = await generateStructuredAiJson<Omit<SdbAiBriefResponse, 'mode'>>({
      logTag: 'sdb-ai-brief',
      systemInstruction:
        'You are an Enterprise ServiceNow CMDB and CSDM advisor. Summarize ONLY the metrics in the JSON input without inventing numbers and return JSON with headline, priorityActions (array of 3 strings) and guardrailNote.',
      contents: JSON.stringify({
        blueprintName: auditRun.blueprintName,
        csdmStage: auditRun.csdmStage,
        exactUniverseCount: auditRun.exactUniverseCount,
        overallCompliancePct: auditRun.overallCompliancePct,
        roiMetrics: auditRun.roiMetrics,
        topFailedRules: topRules,
      }),
    });
    if (res.data?.headline && Array.isArray(res.data?.priorityActions)) {
      return {
        mode: 'ai_grounded',
        headline: String(res.data.headline),
        priorityActions: res.data.priorityActions.map((x) => String(x)).slice(0, 5),
        guardrailNote: String(res.data.guardrailNote || deterministic.guardrailNote),
      };
    }
  } catch {
    // Graceful deterministic fallback on transient gateway unavailability
  }

  return deterministic;
}
