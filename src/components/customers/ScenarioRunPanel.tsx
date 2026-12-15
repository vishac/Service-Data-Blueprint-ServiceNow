import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Play, ShieldAlert, X } from 'lucide-react';
import type {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import type { CustomerScenarioRecord } from '../../types/enterprise';
import {
  KIND_NEEDS_TARGET,
  SCENARIO_KIND_LABELS,
  ScenarioRunResult,
  inferScenarioKind,
  runScenario,
  targetCandidates,
} from '../../services/scenarioRunner';

export interface ScenarioRunData {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig?: PdiConfig;
  dedupTasks?: DeDuplicationTask[];
}

const VERDICT: Record<ScenarioRunResult['verdict'], { label: string; cls: string; icon: React.ReactNode }> = {
  act: { label: 'Action needed', cls: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]', icon: <ShieldAlert className="w-3.5 h-3.5" /> },
  watch: { label: 'Watch', cls: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  ok: { label: 'No issue found', cls: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
  needs_target: { label: 'Choose a target', cls: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]', icon: <CircleHelp className="w-3.5 h-3.5" /> },
  not_runnable: { label: 'Not runnable', cls: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)]', icon: <CircleHelp className="w-3.5 h-3.5" /> },
};

/** Badge shown on every scenario card: what kind of analysis a run would do. */
export const ScenarioKindBadge: React.FC<{ scenario: CustomerScenarioRecord }> = ({ scenario }) => {
  const kind = inferScenarioKind(scenario);
  return (
    <span
      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
        kind === 'not_runnable'
          ? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)]'
          : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
      }`}
      title="Worked out from the scenario title"
    >
      {kind === 'not_runnable' ? 'Description only' : `Runnable: ${SCENARIO_KIND_LABELS[kind]}`}
    </span>
  );
};

export const ScenarioRunPanel: React.FC<{
  scenario: CustomerScenarioRecord;
  data: ScenarioRunData;
  onClose: () => void;
  onInspectCi?: (ci: ConfigurationItem) => void;
}> = ({ scenario, data, onClose, onInspectCi }) => {
  const kind = inferScenarioKind(scenario);
  const [targetOverride, setTargetOverride] = useState<string | undefined>(undefined);
  const result = useMemo(
    () => runScenario({ scenario, ...data, targetOverride }),
    // The run is recomputed when the data or the chosen target changes.
    [scenario, data, targetOverride],
  );
  const candidates = useMemo(() => targetCandidates(data.cis, data.pdiConfig), [data.cis, data.pdiConfig]);
  const ciById = useMemo(() => new Map(data.cis.map((c) => [c.id, c])), [data.cis]);
  const v = VERDICT[result.verdict];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Run result for ${scenario.scenarioCode}`}
    >
      <div className="ui-surface rounded-xl w-full max-w-3xl max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto p-5 space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-mono text-[11px] text-[var(--color-link)] font-bold">{scenario.scenarioCode}</div>
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">{scenario.title}</h2>
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              Analysis: {SCENARIO_KIND_LABELS[kind]} · Read-only, computed in your browser from the loaded data · Not saved
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close run result" className="p-1 rounded hover:bg-[var(--color-bg-hover)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {kind !== 'not_runnable' && (
          <label className="flex flex-col sm:flex-row sm:items-center gap-2 text-[11px]">
            <span className="font-semibold text-[var(--color-text-primary)] shrink-0">Run against</span>
            <select
              aria-label="Target service for this run"
              value={targetOverride ?? ''}
              onChange={(e) => setTargetOverride(e.target.value || undefined)}
              className="ui-input rounded-lg px-2 py-1.5 flex-1 min-w-0"
            >
              <option value="">Scenario's primary service: {scenario.primaryServiceName || '(none)'}</option>
              {!KIND_NEEDS_TARGET[kind] && <option value="scope">Whole CMDB in scope</option>}
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  Tier {c.tier} · {c.name} ({c.ciClass || c.category})
                </option>
              ))}
            </select>
          </label>
        )}

        <section className="space-y-2">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${v.cls}`}>
            {v.icon} {v.label}
          </span>
          <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">{result.headline}</p>
          {result.target && (
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              Target: <strong className="text-[var(--color-text-primary)]">{result.target.name}</strong>
              {result.target.matchedBy === 'name' && ' (matched by the scenario primary service name)'}
            </div>
          )}
        </section>

        {result.metrics.length > 0 && (
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {result.metrics.map((m) => (
              <div key={m.label} className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">{m.label}</div>
                <div className="text-sm font-bold font-mono text-[var(--color-text-primary)]">{m.value}</div>
              </div>
            ))}
          </section>
        )}

        {result.actions.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs font-bold text-[var(--color-text-primary)]">Recommended action</h3>
            <ul className="list-disc pl-5 space-y-1 text-[11px] text-[var(--color-text-primary)]">
              {result.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
        )}

        {result.evidence.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs font-bold text-[var(--color-text-primary)]">Evidence ({result.evidence.length})</h3>
            <ul className="space-y-1">
              {result.evidence.map((e, i) => (
                <li key={`${e.ref}-${i}`} className="flex items-start justify-between gap-2 text-[11px]">
                  <span className="min-w-0">
                    <span className="font-mono text-[10px] text-[var(--color-link)] mr-1.5">{e.ref}</span>
                    {e.text}
                  </span>
                  {e.ciId && onInspectCi && ciById.get(e.ciId) && (
                    <button
                      type="button"
                      onClick={() => onInspectCi(ciById.get(e.ciId!)!)}
                      className="shrink-0 text-[10px] font-semibold text-[var(--color-link)] hover:underline"
                    >
                      Inspect
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {result.limits.length > 0 && (
          <section className="p-3 rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] space-y-1 text-[11px]">
            <div className="font-semibold">Limits of this result</div>
            {result.limits.map((l) => (
              <div key={l}>{l}</div>
            ))}
          </section>
        )}

        <div className="text-[10px] text-[var(--color-text-secondary)]">Ran at {new Date(result.ranAt).toLocaleString()}.</div>
      </div>
    </div>
  );
};

export const RunScenarioButton: React.FC<{ onClick: () => void; runnable: boolean }> = ({ onClick, runnable }) => (
  <button
    type="button"
    onClick={onClick}
    className={`${runnable ? 'ui-btn-primary' : 'ui-btn-secondary'} flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold`}
  >
    <Play className="w-3 h-3" /> {runnable ? 'Run' : 'Why not runnable'}
  </button>
);
