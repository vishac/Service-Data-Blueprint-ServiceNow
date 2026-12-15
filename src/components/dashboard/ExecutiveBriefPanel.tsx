import React, { useState } from 'react';
import { AlertCircle, Sparkles } from 'lucide-react';
import type { ExecutiveSummary } from '../../services/executiveInsights';
import type { AssuranceResult } from '../../services/assurance';
import { requestAiExecutiveBrief, type AiExecutiveBriefResult } from '../../services/operationsApi';

interface ExecutiveBriefPanelProps {
  projectName?: string;
  summary: ExecutiveSummary;
  assurance: AssuranceResult;
  csdmOutcomeIndex: number | null;
}

export const ExecutiveBriefPanel: React.FC<ExecutiveBriefPanelProps> = ({
  projectName,
  summary,
  assurance,
  csdmOutcomeIndex,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brief, setBrief] = useState<AiExecutiveBriefResult | null>(null);

  const hasLiveData = summary.trust.totalCis > 0;

  const handleGenerate = async () => {
    if (!hasLiveData) return;
    setLoading(true);
    setError(null);
    const res = await requestAiExecutiveBrief({
      projectName: projectName || 'Workspace Scope',
      summary,
      assurance,
    });
    setLoading(false);
    if (!res.success || !res.data) {
      setError(res.message || 'Unable to synthesize executive brief.');
      return;
    }
    setBrief(res.data);
  };

  return (
    <section className="ui-surface rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold text-[var(--color-text-primary)]">
              Board &amp; CIO Executive Brief
            </h2>
            {csdmOutcomeIndex !== null && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-primary)]">
                Outcome Index {csdmOutcomeIndex}/100
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            {hasLiveData
              ? 'Synthesize verified ServiceNow assurance scores, value protection and regulatory priorities into a board summary.'
              : 'Connect a ServiceNow instance and complete a scan to enable executive brief synthesis.'}
          </p>
        </div>

        <button
          type="button"
          disabled={!hasLiveData || loading}
          onClick={handleGenerate}
          className="ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{loading ? 'Synthesizing...' : 'Generate Executive Brief'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-2.5 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] flex items-start gap-2 text-[11px]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {brief && (
        <div className="pt-3 border-t border-[var(--color-border-default)] grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Executive Signal</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{brief.headline}</p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Value &amp; Cost Focus</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{brief.valueProtectionFocus}</p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Regulatory Priority</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{brief.topRegulatoryAction}</p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)]">
            <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Governance Action</div>
            <p className="mt-1 text-[var(--color-text-primary)] leading-relaxed">{brief.governancePriority}</p>
          </div>
        </div>
      )}
    </section>
  );
};
