import { getAuthToken } from './enterpriseApi';

export interface AiTriageResult {
  rootCauseHypothesis: string;
  recommendedRunbook: string;
  regulatoryAssessment: string;
  containmentSteps: string[];
  humanOversightNote: string;
}

export interface AiChangeRiskResult {
  verdict: string;
  blastAnalysis: string;
  complianceChecks: string[];
  mitigationSteps: string[];
  humanOversightNote: string;
}

export interface AiProblemRcaResult {
  fiveWhys: string[];
  preventiveChange: string;
  telemetryEvidence: string;
  humanOversightNote: string;
}

export interface AiExecutiveBriefResult {
  headline: string;
  valueProtectionFocus: string;
  topRegulatoryAction: string;
  governancePriority: string;
}

async function postAiJson<T>(url: string, body: unknown): Promise<{ success: boolean; data?: T; message?: string }> {
  const token = getAuthToken();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload?.success === false) {
    return {
      success: false,
      message: payload?.message || `Request failed (HTTP ${res.status}).`,
    };
  }
  return { success: true, data: payload.data as T };
}

export function requestAiIncidentTriage(payload: {
  incident: unknown;
  blastSummary: unknown;
  projectContext?: string | null;
}) {
  return postAiJson<AiTriageResult>('/api/v1/ai/operations/triage', payload);
}

export function requestAiChangeRisk(payload: {
  change: unknown;
  assessment: unknown;
  projectContext?: string | null;
}) {
  return postAiJson<AiChangeRiskResult>('/api/v1/ai/operations/change-risk', payload);
}

export function requestAiProblemRca(payload: {
  problem: unknown;
  cluster: unknown;
  projectContext?: string | null;
}) {
  return postAiJson<AiProblemRcaResult>('/api/v1/ai/operations/rca', payload);
}

export function requestAiExecutiveBrief(payload: {
  projectName?: string | null;
  summary: unknown;
  assurance: unknown;
}) {
  return postAiJson<AiExecutiveBriefResult>('/api/v1/ai/executive-brief', payload);
}
