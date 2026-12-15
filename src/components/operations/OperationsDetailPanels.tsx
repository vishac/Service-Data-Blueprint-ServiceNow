import React from 'react';
import { Cpu, GitPullRequest, Network, ShieldAlert, Wrench } from 'lucide-react';
import type { ConfigurationItem, ServiceNowChange, ServiceNowIncident } from '../../types/csdm';
import type {
  ChangeRiskAssessment,
  OperationsBlastRadius,
  ProblemClusterSummary,
} from '../../services/operationsRisk';
import type {
  AiChangeRiskResult,
  AiProblemRcaResult,
  AiTriageResult,
} from '../../services/operationsApi';

function riskBadgeClass(tier: ChangeRiskAssessment['riskTier']) {
  if (tier === 'Critical') return 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]';
  if (tier === 'Elevated') return 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]';
  return 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]';
}

export const IncidentDetailPanel: React.FC<{
  incident: ServiceNowIncident;
  blast: OperationsBlastRadius;
  aiResult?: AiTriageResult;
  loading: boolean;
  canRunAi: boolean;
  onRunAi: () => void;
  onInspectCi: (ci: ConfigurationItem) => void;
}> = ({ incident, blast, aiResult, loading, canRunAi, onRunAi, onInspectCi }) => (
  <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[11px] font-mono text-[var(--color-text-secondary)]">
          {incident.number} · {incident.priority || 'Priority unset'} · {incident.state || 'Open'}
        </div>
        <h3 className="mt-1 text-sm font-bold text-[var(--color-text-primary)]">
          {incident.shortDescription || 'No short description recorded'}
        </h3>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {blast.rootCi && (
          <button
            type="button"
            onClick={() => onInspectCi(blast.rootCi!)}
            className="ui-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
          >
            <Network className="w-3.5 h-3.5" />
            <span>Inspect CI</span>
          </button>
        )}
        {canRunAi && (
          <button
            type="button"
            disabled={loading}
            onClick={onRunAi}
            className="ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>{loading ? 'Analyzing...' : 'Run AI Triage'}</span>
          </button>
        )}
      </div>
    </div>

    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Target CI</div>
        <div className="mt-0.5 font-semibold truncate text-[var(--color-text-primary)]">
          {blast.rootCi?.name || incident.cmdbCiName || 'Unmapped'}
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Blast CIs</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {blast.mapped ? blast.impactedCis.length : '—'}
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Impacted Services</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {blast.mapped ? blast.impactedServices.length : '—'}
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Assignment Group</div>
        <div className="mt-0.5 font-semibold truncate text-[var(--color-text-primary)]">
          {incident.assignmentGroup || 'Unassigned'}
        </div>
      </div>
    </div>

    {blast.regulatoryFlags.length > 0 && (
      <div className="flex flex-wrap gap-1.5">
        {blast.regulatoryFlags.map((flag) => (
          <span
            key={flag}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]"
          >
            <ShieldAlert className="w-3 h-3" />
            {flag}
          </span>
        ))}
      </div>
    )}

    {blast.impactedServices.length > 0 && (
      <div className="pt-2 border-t border-[var(--color-border-default)]">
        <div className="text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1.5">
          Correlated CSDM Business &amp; Technical Services ({blast.impactedServices.length})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {blast.impactedServices.slice(0, 12).map((svc) => (
            <button
              key={svc.id}
              type="button"
              onClick={() => onInspectCi(svc)}
              className="px-2 py-1 rounded-md text-[11px] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] hover:border-[var(--color-action-primary)] text-[var(--color-text-primary)]"
            >
              {svc.name}
            </button>
          ))}
        </div>
      </div>
    )}

    {aiResult && (
      <div className="pt-3 border-t border-[var(--color-border-default)] space-y-2.5 text-xs">
        <div className="font-bold text-[var(--color-action-primary)]">Structured Triage Synthesis</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Root Cause Hypothesis</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{aiResult.rootCauseHypothesis}</p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Recommended Runbook</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{aiResult.recommendedRunbook}</p>
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
          <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Containment Steps</div>
          <ul className="mt-1 list-disc pl-4 space-y-1 text-[var(--color-text-primary)]">
            {aiResult.containmentSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>
        </div>
        <div className="text-[11px] text-[var(--color-text-secondary)]">
          <strong className="text-[var(--color-text-primary)]">Regulatory &amp; Oversight:</strong>{' '}
          {aiResult.regulatoryAssessment} {aiResult.humanOversightNote}
        </div>
      </div>
    )}
  </div>
);

export const ChangeDetailPanel: React.FC<{
  change: ServiceNowChange;
  assessment: ChangeRiskAssessment;
  aiResult?: AiChangeRiskResult;
  loading: boolean;
  canRunAi: boolean;
  onRunAi: () => void;
  onInspectCi: (ci: ConfigurationItem) => void;
}> = ({ change, assessment, aiResult, loading, canRunAi, onRunAi, onInspectCi }) => (
  <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--color-text-secondary)]">
          <span>{change.number}</span>
          <span>·</span>
          <span>{change.type || 'Normal'}</span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${riskBadgeClass(assessment.riskTier)}`}>
            {assessment.riskTier} ({assessment.riskScore}/99)
          </span>
        </div>
        <h3 className="mt-1 text-sm font-bold text-[var(--color-text-primary)]">
          {change.shortDescription || 'No change summary recorded'}
        </h3>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {assessment.targetCi && (
          <button
            type="button"
            onClick={() => onInspectCi(assessment.targetCi!)}
            className="ui-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
          >
            <Network className="w-3.5 h-3.5" />
            <span>Inspect Target CI</span>
          </button>
        )}
        {canRunAi && (
          <button
            type="button"
            disabled={loading}
            onClick={onRunAi}
            className="ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold"
          >
            <GitPullRequest className="w-3.5 h-3.5" />
            <span>{loading ? 'Evaluating...' : 'Synthesize eCAB Review'}</span>
          </button>
        )}
      </div>
    </div>

    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Predictive Score</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {assessment.riskScore} / 99
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">CSDM Blast Services</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {assessment.impactedServicesCount} ({assessment.blastRadiusCis} CIs)
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Overlapping Changes</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {assessment.overlappingChangesCount}
        </div>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
        <div className="text-[10px] text-[var(--color-text-secondary)]">Active Incident Collisions</div>
        <div className="mt-0.5 font-mono font-bold text-[var(--color-text-primary)]">
          {assessment.activeIncidentsOnChainCount}
        </div>
      </div>
    </div>

    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-xs space-y-1.5">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
        Deterministic Policy &amp; eCAB Gate Recommendation
      </div>
      <div className="font-semibold text-[var(--color-text-primary)]">{assessment.recommendedAction}</div>
      {assessment.regulatoryFlags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {assessment.regulatoryFlags.map((f) => (
            <span
              key={f}
              className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]"
            >
              {f}
            </span>
          ))}
        </div>
      )}
    </div>

    {aiResult && (
      <div className="pt-3 border-t border-[var(--color-border-default)] space-y-2.5 text-xs">
        <div className="font-bold text-[var(--color-action-primary)]">eCAB Risk Synthesis</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Verdict</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{aiResult.verdict}</p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Blast Analysis</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{aiResult.blastAnalysis}</p>
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
          <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Pre-Deployment Safeguards</div>
          <ul className="mt-1 list-disc pl-4 space-y-1 text-[var(--color-text-primary)]">
            {aiResult.mitigationSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>
        </div>
        <div className="text-[11px] text-[var(--color-text-secondary)]">{aiResult.humanOversightNote}</div>
      </div>
    )}
  </div>
);

export const ProblemDetailPanel: React.FC<{
  cluster: ProblemClusterSummary;
  aiResult?: AiProblemRcaResult;
  loading: boolean;
  canRunAi: boolean;
  onRunAi: () => void;
  onInspectCi: (ci: ConfigurationItem) => void;
}> = ({ cluster, aiResult, loading, canRunAi, onRunAi, onInspectCi }) => {
  const { problem, targetCi, linkedIncidents } = cluster;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-mono text-[var(--color-text-secondary)]">
            {problem.number} · {problem.knownError ? 'Known Error' : 'Problem Record'} · {problem.state || 'Open'}
          </div>
          <h3 className="mt-1 text-sm font-bold text-[var(--color-text-primary)]">
            {problem.shortDescription || 'No problem summary recorded'}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {targetCi && (
            <button
              type="button"
              onClick={() => onInspectCi(targetCi)}
              className="ui-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
            >
              <Network className="w-3.5 h-3.5" />
              <span>Inspect CI</span>
            </button>
          )}
          {canRunAi && (
            <button
              type="button"
              disabled={loading}
              onClick={onRunAi}
              className="ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{loading ? 'Synthesizing...' : 'Generate 5-Whys RCA'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-xs space-y-1">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
          Incident Cluster Correlation
        </div>
        <div className="text-[var(--color-text-primary)]">{cluster.clusterPatternNote}</div>
      </div>

      {linkedIncidents.length > 0 && (
        <div className="space-y-1.5 text-xs">
          <div className="text-[11px] font-semibold text-[var(--color-text-secondary)]">
            Correlated Incidents ({linkedIncidents.length})
          </div>
          <div className="divide-y divide-[var(--color-border-default)] border border-[var(--color-border-default)] rounded-lg overflow-hidden">
            {linkedIncidents.slice(0, 8).map((inc) => (
              <div key={inc.sysId} className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--color-bg-surface)]">
                <div className="min-w-0 truncate">
                  <span className="font-mono font-semibold mr-2">{inc.number}</span>
                  <span className="text-[var(--color-text-secondary)]">{inc.shortDescription}</span>
                </div>
                <span className="shrink-0 text-[10px] font-mono text-[var(--color-text-secondary)]">
                  {inc.priority || inc.state}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {aiResult && (
        <div className="pt-3 border-t border-[var(--color-border-default)] space-y-2.5 text-xs">
          <div className="font-bold text-[var(--color-action-primary)]">5-Whys Root Cause Synthesis</div>
          <ol className="list-decimal pl-4 space-y-1 text-[var(--color-text-primary)]">
            {aiResult.fiveWhys.map((why, i) => (
              <li key={i}>{why}</li>
            ))}
          </ol>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
              <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Preventive Change</div>
              <p className="mt-1 text-[var(--color-text-primary)]">{aiResult.preventiveChange}</p>
            </div>
            <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
              <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Telemetry Evidence</div>
              <p className="mt-1 text-[var(--color-text-primary)]">{aiResult.telemetryEvidence}</p>
            </div>
          </div>
          <div className="text-[11px] text-[var(--color-text-secondary)]">{aiResult.humanOversightNote}</div>
        </div>
      )}
    </div>
  );
};
