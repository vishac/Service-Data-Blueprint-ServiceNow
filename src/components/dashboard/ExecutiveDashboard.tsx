import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Database,
  Gavel,
  ShieldAlert,
} from 'lucide-react';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../../types/csdm';
import type { ProjectRecord, ProjectValueCaseRecord } from '../../types/enterprise';
import { fetchProjectValueCase } from '../../services/enterpriseApi';
import {
  DrillTarget,
  ExecutiveOutcome,
  OutcomeStatus,
  computeExecutiveSummary,
} from '../../services/executiveInsights';
import { computeAssurance } from '../../services/assurance';
import { computeCsdmOutcomeIndex } from '../../services/operationsRisk';
import { WriteModeNote } from '../assurance/AssuranceViews';
import { OperationalTrendChart } from './OperationalTrendChart';
import { ExecutiveBriefPanel } from './ExecutiveBriefPanel';

interface ExecutiveDashboardProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig: PdiConfig;
  projects: Pick<ProjectRecord, 'id' | 'name'>[];
  activeProjectId: string | null;
  onDrill: (target: DrillTarget) => void;
  onInspectCi: (ci: ConfigurationItem) => void;
}

const STATUS_STYLE: Record<OutcomeStatus, { label: string; cls: string; icon: React.ReactNode }> = {
  act: {
    label: 'Act now',
    cls: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
    icon: <ShieldAlert className="w-3.5 h-3.5" />,
  },
  watch: {
    label: 'Watch',
    cls: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
  },
  ok: {
    label: 'On track',
    cls: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]',
    icon: <CheckCircle2 className="w-3.5 h-3.5" />,
  },
  unknown: {
    label: 'Cannot answer yet',
    cls: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)]',
    icon: <CircleHelp className="w-3.5 h-3.5" />,
  },
};

export const ExecutiveDashboard: React.FC<ExecutiveDashboardProps> = ({
  cis,
  relationships,
  operationalData,
  pdiConfig,
  projects,
  activeProjectId,
  onDrill,
  onInspectCi,
}) => {
  const [costProjectId, setCostProjectId] = useState<string>(activeProjectId || projects[0]?.id || '');
  const [valueCase, setValueCase] = useState<ProjectValueCaseRecord | null>(null);
  const [openOutcome, setOpenOutcome] = useState<string | null>(null);

  useEffect(() => {
    if (activeProjectId) setCostProjectId(activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    let cancelled = false;
    setValueCase(null);
    if (!costProjectId) return;
    fetchProjectValueCase(costProjectId)
      .then((r) => {
        if (!cancelled) setValueCase(r.data ?? null);
      })
      .catch(() => {
        if (!cancelled) setValueCase(null);
      });
    return () => {
      cancelled = true;
    };
  }, [costProjectId]);

  const costProject = projects.find((p) => p.id === costProjectId);
  const summary = useMemo(
    () =>
      computeExecutiveSummary({
        cis,
        relationships,
        operationalData,
        pdiConfig,
        valueCase,
        valueCaseProjectName: costProject?.name,
      }),
    [cis, relationships, operationalData, pdiConfig, valueCase, costProject?.name],
  );
  const assurance = useMemo(
    () => computeAssurance({ cis, relationships, operationalData, pdiConfig }),
    [cis, relationships, operationalData, pdiConfig],
  );
  const csdmOutcomeIndex = useMemo(
    () => computeCsdmOutcomeIndex(cis, relationships),
    [cis, relationships],
  );
  const ciById = useMemo(() => new Map(cis.map((c) => [c.id, c])), [cis]);
  const pctText = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);
  const pillars: { label: string; value: number | null; sub: string; drill: DrillTarget }[] = [
    {
      label: 'AI agents can act safely',
      value: assurance.scores.agentOverall,
      sub: assurance.gates.map((g) => `${g.label.replace(' agents', '')}: ${g.percent === null ? '—' : `${g.passing}/${g.assessed}`}`).join(' · '),
      drill: 'agent',
    },
    {
      label: 'DORA evidence complete',
      value: assurance.scores.dora,
      sub: assurance.regulatoryScope === 'none' ? 'Scope not set: no criticality on any service' : `${assurance.population.criticalServices} critical function(s) in scope`,
      drill: 'regulatory',
    },
    {
      label: 'NIS2 asset mapping',
      value: assurance.scores.nis2,
      sub: `${assurance.infraMappedUp.mapped} of ${assurance.infraMappedUp.total} infrastructure CIs support a mapped service`,
      drill: 'regulatory',
    },
    {
      label: 'Fix items with no one accountable',
      value: null,
      sub: `${assurance.fixes.filter((f) => !f.accountable).length} of ${assurance.fixes.length} fix items have no owner or support group in the CMDB`,
      drill: 'fixes',
    },
  ];
  const trustBad = summary.trust.level !== 'usable';

  return (
    <div className="space-y-5" data-testid="executive-dashboard">
      {/* Verdict */}
      <section className="ui-surface rounded-xl p-5 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
          Executive summary
        </div>
        <p className="text-base sm:text-lg font-bold text-[var(--color-text-primary)] leading-snug">{summary.verdict}</p>
        <p className="text-[11px] text-[var(--color-text-secondary)]">
          Six business questions, each answered only from the connected ServiceNow data or from inputs you entered. When the data
          cannot answer a question, it says so instead of showing a number.
        </p>
      </section>

      <ExecutiveBriefPanel
        projectName={costProject?.name}
        summary={summary}
        assurance={assurance}
        csdmOutcomeIndex={csdmOutcomeIndex}
      />

      {/* Assurance at a glance: the product's four answers */}
      <section className="ui-surface rounded-xl p-5 space-y-3" aria-labelledby="assurance-glance">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 id="assurance-glance" className="text-sm font-bold">
            Assurance at a glance
          </h2>
          <button
            type="button"
            onClick={() => onDrill('benchmarks')}
            className="text-[11px] font-semibold text-[var(--color-link)] flex items-center gap-1"
          >
            Overall {pctText(assurance.scores.overall)} · trend and benchmark <ArrowRight className="w-3 h-3" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {pillars.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => onDrill(p.drill)}
              className="text-left p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] hover:border-[var(--color-action-primary)] transition"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">{p.label}</div>
              <div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">
                {p.drill === 'fixes' ? assurance.fixes.filter((f) => !f.accountable).length : pctText(p.value)}
              </div>
              <div className="text-[10px] text-[var(--color-text-secondary)] leading-snug">{p.sub}</div>
            </button>
          ))}
        </div>
        <p className="text-[10px] text-[var(--color-text-secondary)]">
          Each score is saved after every scan, so the trend is real, not reconstructed.
        </p>
        <WriteModeNote />
      </section>

      {/* Data trust */}
      <section
        role={trustBad ? 'alert' : undefined}
        className={`rounded-xl px-4 py-3 border flex items-start gap-3 ${
          trustBad
            ? 'bg-[var(--color-warning-bg)] border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)]'
            : 'bg-[var(--color-success-bg)] border-[var(--color-success-text)]/30 text-[var(--color-success-text)]'
        }`}
      >
        <Database className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1 text-[11px]">
          <div className="font-semibold text-xs">
            {summary.trust.totalCis === 0
              ? summary.trust.message
              : `Can these figures be trusted? ${summary.trust.message}`}
          </div>
          <div className="opacity-90">
            {summary.trust.totalCis === 0 ? (
              '0 CIs in scope — no live scan data loaded.'
            ) : (
              <>
                {summary.trust.totalCis} CIs in scope
                {summary.trust.demoLikePercent !== null &&
                  ` · ${summary.trust.demoLikeCis} (${summary.trust.demoLikePercent}%) have demo or test style names (name check only)`}
                {summary.trust.sampled.map((s) => ` · ${s.label}: ${s.loaded} of ${s.total} loaded`)}
              </>
            )}
          </div>
        </div>
      </section>

      {/* Decisions */}
      {summary.decisions.length > 0 && (
        <section className="ui-surface rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Gavel className="w-4 h-4 text-[var(--color-action-primary)]" /> Decisions needed from leadership
          </h2>
          <ol className="space-y-2">
            {summary.decisions.map((d, i) => (
              <li
                key={d.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-[var(--color-text-primary)]">
                    {i + 1}. {d.decision}
                  </div>
                  <div className="text-[11px] text-[var(--color-text-secondary)]">
                    {d.why} <span className="font-semibold">Owner: {d.owner}.</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDrill(d.drill)}
                  className="ui-btn-secondary shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                >
                  Evidence <ArrowRight className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Outcomes */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {summary.outcomes.map((o) => (
          <OutcomeCard
            key={o.id}
            outcome={o}
            open={openOutcome === o.id}
            onToggle={() => setOpenOutcome(openOutcome === o.id ? null : o.id)}
            onDrill={() => onDrill(o.drill)}
            onInspect={(id) => {
              const ci = ciById.get(id);
              if (ci) onInspectCi(ci);
            }}
            extra={
              o.id === 'cost' ? (
                <label className="flex items-center gap-2 text-[11px] text-[var(--color-text-secondary)]">
                  Cost inputs from
                  <select
                    aria-label="Project whose Value & ROI inputs are used"
                    value={costProjectId}
                    onChange={(e) => setCostProjectId(e.target.value)}
                    className="ui-input rounded px-2 py-1 text-[11px] min-w-0 flex-1"
                  >
                    {projects.length === 0 && <option value="">No projects</option>}
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : o.id === 'trend' ? (
                <OperationalTrendChart data={summary.trend} />
              ) : null
            }
          />
        ))}
      </section>

      {/* Compact population summary (full methodology lives in Unified KPIs & Learning Area) */}
      <section className="ui-surface rounded-xl px-4 py-3 text-[11px] text-[var(--color-text-secondary)] flex flex-wrap items-center justify-between gap-2">
        <span>
          Scope: {summary.counts.services} business service(s), {summary.counts.appsAndServices} services &amp; applications,{' '}
          {summary.counts.criticalServices} critical.
        </span>
        <button
          type="button"
          onClick={() => onDrill('operator')}
          className="text-[var(--color-link)] font-semibold hover:underline"
        >
          Open Operator detail →
        </button>
      </section>
    </div>
  );
};

const OutcomeCard: React.FC<{
  outcome: ExecutiveOutcome;
  open: boolean;
  onToggle: () => void;
  onDrill: () => void;
  onInspect: (ciId: string) => void;
  extra?: React.ReactNode;
}> = ({ outcome: o, open, onToggle, onDrill, onInspect, extra }) => {
  const st = STATUS_STYLE[o.status];
  return (
    <article className="ui-surface rounded-xl p-4 flex flex-col gap-3" aria-labelledby={`q-${o.id}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 id={`q-${o.id}`} className="text-xs font-semibold text-[var(--color-text-primary)] leading-snug">
          {o.question}
        </h3>
        <span className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}`}>
          {st.icon}
          {st.label}
        </span>
      </div>
      <div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{o.figure ?? '—'}</div>
      <p className="text-[11px] text-[var(--color-text-primary)] leading-relaxed">{o.answer}</p>
      {o.assumption && (
        <p className="text-[10px] px-2 py-1 rounded bg-[var(--color-info-bg)] text-[var(--color-info-text)]">
          <strong>Assumption:</strong> {o.assumption}
        </p>
      )}
      {extra}
      <div className="mt-auto pt-2 border-t border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
        {o.evidence.length > 0 ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="text-[11px] font-semibold text-[var(--color-link)] flex items-center gap-1"
          >
            {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            {open ? 'Hide' : 'Show'} the {o.evidence.length === 25 ? 'first 25' : o.evidence.length} record(s)
          </button>
        ) : (
          <span className="text-[10px] text-[var(--color-text-secondary)]">Source: {o.source}</span>
        )}
        <button type="button" onClick={onDrill} className="text-[11px] font-semibold text-[var(--color-link)] flex items-center gap-1">
          {o.drillLabel} <ArrowRight className="w-3 h-3" />
        </button>
      </div>
      {open && (
        <ul className="space-y-1 max-h-56 overflow-y-auto">
          {o.evidence.map((e, i) => (
            <li key={`${e.ciId ?? e.name}-${i}`} className="text-[11px] flex items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="font-semibold text-[var(--color-text-primary)]">{e.name}</span>
                <span className="text-[var(--color-text-secondary)]"> · {e.detail}</span>
              </span>
              {e.ciId && (
                <button
                  type="button"
                  onClick={() => onInspect(e.ciId!)}
                  className="shrink-0 text-[10px] font-semibold text-[var(--color-link)] hover:underline"
                >
                  Inspect
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
};
