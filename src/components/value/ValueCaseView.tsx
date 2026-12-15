import React, { useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  Calculator,
  Eraser,
  ClipboardCopy,
  Database,
  BookOpen,
  CheckCircle2,
} from 'lucide-react';
import { WorkspaceSectionView } from '../../types/enterprise';
import {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import { computeCmdbMetrics } from '../../services/cmdbMetrics';
import { ProjectSummary, fetchProjectValueCase, saveProjectValueCase } from '../../services/enterpriseApi';
import { AutosaveStatus, useAutosave } from '../ui/Autosave';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import type { SafeServiceNowInstance } from '../../services/platformApi';

/**
 * Value & ROI workspace.
 *
 * Rule for this page: no figure is invented. Every money or time value is
 * computed strictly from inputs the user enters.
 * Live CMDB posture is only shown when a ServiceNow instance is connected.
 */

type Currency = 'EUR' | 'GBP' | 'INR';
const CURRENCY_SYMBOL: Record<Currency, string> = { EUR: '€', GBP: '£', INR: '₹' };

interface ValueInputs {
  currency: Currency;
  blendedRate: number; // cost per hour
  // Driver 1: CMDB data remediation labour
  remediationHoursPerMonth: number;
  remediationAutomationPct: number;
  // Driver 2: incident triage time lost to wrong or missing CI data
  incidentsPerMonth: number;
  incidentsWithCiIssuePct: number;
  minutesLostPerAffectedIncident: number;
  triageImprovementPct: number;
  // Driver 3: CSDM 4 to 5 semantic mapping effort (one-time)
  migrationMappingHours: number;
  migrationAutomationPct: number;
  // Costs
  oneTimeCost: number;
  annualRunCost: number;
}

const ZERO_INPUTS: ValueInputs = {
  currency: 'EUR',
  blendedRate: 0,
  remediationHoursPerMonth: 0,
  remediationAutomationPct: 0,
  incidentsPerMonth: 0,
  incidentsWithCiIssuePct: 0,
  minutesLostPerAffectedIncident: 0,
  triageImprovementPct: 0,
  migrationMappingHours: 0,
  migrationAutomationPct: 0,
  oneTimeCost: 0,
  annualRunCost: 0,
};


export interface ValueResults {
  remediationAnnual: number;
  triageAnnual: number;
  migrationOneTime: number;
  recurringAnnual: number;
  yearOneBenefit: number;
  threeYearBenefit: number;
  threeYearCost: number;
  threeYearNet: number;
  threeYearRoiPct: number | null;
  paybackMonths: number | null; // null = not reached
}

/** Pure calculation, exported for tests. */
export function computeValueCase(v: ValueInputs): ValueResults {
  const pct = (n: number) => Math.min(Math.max(n, 0), 100) / 100;
  const remediationAnnual = v.remediationHoursPerMonth * 12 * v.blendedRate * pct(v.remediationAutomationPct);
  const triageAnnual =
    v.incidentsPerMonth *
    12 *
    pct(v.incidentsWithCiIssuePct) *
    (v.minutesLostPerAffectedIncident / 60) *
    v.blendedRate *
    pct(v.triageImprovementPct);
  const migrationOneTime = v.migrationMappingHours * v.blendedRate * pct(v.migrationAutomationPct);
  const recurringAnnual = remediationAnnual + triageAnnual;
  const yearOneBenefit = recurringAnnual + migrationOneTime;
  const threeYearBenefit = recurringAnnual * 3 + migrationOneTime;
  const threeYearCost = v.oneTimeCost + v.annualRunCost * 3;
  const threeYearNet = threeYearBenefit - threeYearCost;
  const threeYearRoiPct = threeYearCost > 0 ? (threeYearNet / threeYearCost) * 100 : null;

  // Payback: one-time migration saving offsets the up-front cost first,
  // then monthly (recurring benefit - run cost) pays back the remainder.
  const monthlyNet = (recurringAnnual - v.annualRunCost) / 12;
  const remaining = v.oneTimeCost - migrationOneTime;
  let paybackMonths: number | null;
  if (remaining <= 0) paybackMonths = 0;
  else if (monthlyNet <= 0) paybackMonths = null;
  else paybackMonths = remaining / monthlyNet;

  return {
    remediationAnnual,
    triageAnnual,
    migrationOneTime,
    recurringAnnual,
    yearOneBenefit,
    threeYearBenefit,
    threeYearCost,
    threeYearNet,
    threeYearRoiPct,
    paybackMonths,
  };
}


type NumField = keyof Omit<ValueInputs, 'currency'>;

/** True while the inputs cannot be changed (no project, still loading, or a view-only role). */
const ReadOnlyContext = React.createContext(false);

/** Declared at module level so inputs keep focus while typing. */
const NumberInput: React.FC<{
  label: string;
  unit: string;
  help?: string;
  max?: number;
  field: NumField;
  inputs: ValueInputs;
  onSet: (field: NumField, n: number) => void;
}> = ({ label, unit, help, max, field, inputs, onSet }) => {
  const id = React.useId();
  const readOnly = React.useContext(ReadOnlyContext);
  const value = inputs[field];
  const onChange = (n: number) => onSet(field, max !== undefined ? Math.min(n, max) : n);
  return (
    <div>
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
        {label}
        <span className="font-normal text-[10px] text-[var(--color-text-secondary)]">{unit}</span>
      </label>
      <input
        id={id}
        type="number"
        min={0}
        max={max}
        step="any"
        value={Number.isFinite(value) && value !== 0 ? value : ''}
        placeholder="0"
        disabled={readOnly}
        onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
        className="ui-input mt-1 w-full rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
      />
      {help && <span className="block mt-1 text-[11px] text-[var(--color-text-secondary)] leading-snug">{help}</span>}
    </div>
  );
};

interface ValueCaseViewProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  dedupTasks: DeDuplicationTask[];
  healthIssues: HealthIssueItem[];
  pdiConfig: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  canConfigureServiceNow?: boolean;
  connectingPdi?: boolean;
  operationalData: PdiOperationalData;
  onNavigateWorkspace: (view: WorkspaceSectionView) => void;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
  /** Projects the user can see; the value case is saved per project. */
  projects?: ProjectSummary[];
  /** The project open in the workspace, chosen first when present. */
  activeProjectId?: string | null;
  /** Whether the user's role may change the inputs (the server checks this too). */
  canEdit?: boolean;
}

export const ValueCaseView: React.FC<ValueCaseViewProps> = ({
  cis,
  relationships,
  dedupTasks,
  healthIssues,
  pdiConfig,
  activeInstance = null,
  canConfigureServiceNow = false,
  connectingPdi = false,
  operationalData,
  onNavigateWorkspace,
  onTestOrConnect,
  onOpenAdminServiceNow,
  projects = [],
  activeProjectId = null,
  canEdit = false,
}) => {
  const visibleProjects = projects.filter((p) => p.status !== 'archived' || p.id === activeProjectId);
  const [projectId, setProjectId] = useState<string>(
    () => (activeProjectId && projects.some((p) => p.id === activeProjectId) ? activeProjectId : visibleProjects[0]?.id) || '',
  );
  const [inputs, setInputs] = useState<ValueInputs>(ZERO_INPUTS);
  // Set once the project's saved inputs are on screen; autosave compares later edits with them.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedMeta, setSavedMeta] = useState<{ updatedAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!projectId && visibleProjects[0]) setProjectId(visibleProjects[0].id);
  }, [projectId, visibleProjects]);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoadedKey(null);
    setLoadError(null);
    fetchProjectValueCase(projectId)
      .then((r) => {
        if (cancelled) return;
        if (r.data) {
          const loaded = { ...ZERO_INPUTS, ...(r.data.inputs as ValueInputs) };
          const rawCur = (r.data.inputs as { currency?: string })?.currency;
          loaded.currency = rawCur === 'GBP' || rawCur === 'INR' ? rawCur : 'EUR';
          setInputs(loaded);
        } else {
          setInputs(ZERO_INPUTS);
        }
        setSavedMeta(r.data ? { updatedAt: r.data.updatedAt } : null);
        setLoadedKey(`${projectId}:${Date.now()}`);
      })
      .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const valueSave = useAutosave(inputs as unknown as Record<string, unknown>, {
    recordId: projectId || null,
    resetKey: loadedKey || 'not-loaded',
    enabled: Boolean(projectId && loadedKey && canEdit),
    update: async (id, patch) => {
      const r = await saveProjectValueCase(id, patch as Partial<ValueInputs>);
      setSavedMeta({ updatedAt: r.data.updatedAt });
      return r;
    },
  });
  const readOnly = !projectId || !loadedKey || !canEdit;

  const r = useMemo(() => computeValueCase(inputs), [inputs]);
  const sym = CURRENCY_SYMBOL[inputs.currency];
  const money = (n: number) =>
    `${n < 0 ? '−' : ''}${sym}${Math.abs(Math.round(n)).toLocaleString()}`;

  const live = useMemo(() => {
    if (!pdiConfig.connected || cis.length === 0) return null;
    return computeCmdbMetrics(cis, relationships, dedupTasks, healthIssues, pdiConfig, operationalData);
  }, [cis, relationships, dedupTasks, healthIssues, pdiConfig, operationalData]);

  const set = <K extends keyof ValueInputs>(key: K, value: ValueInputs[K]) =>
    setInputs((prev) => ({ ...prev, [key]: value }));

  const copySummary = async () => {
    const lines = [
      'CMDB / CSDM value case (computed strictly from entered user inputs)',
      `Blended cost per hour: ${money(inputs.blendedRate)}`,
      `Remediation: ${inputs.remediationHoursPerMonth} h/month x ${inputs.remediationAutomationPct}% automated = ${money(r.remediationAnnual)}/year`,
      `Incident triage: ${inputs.incidentsPerMonth}/month x ${inputs.incidentsWithCiIssuePct}% with CI issues x ${inputs.minutesLostPerAffectedIncident} min x ${inputs.triageImprovementPct}% improvement = ${money(r.triageAnnual)}/year`,
      `CSDM 4->5 mapping: ${inputs.migrationMappingHours} h x ${inputs.migrationAutomationPct}% automated = ${money(r.migrationOneTime)} one-time`,
      `Costs: ${money(inputs.oneTimeCost)} one-time + ${money(inputs.annualRunCost)}/year`,
      `3-year net: ${money(r.threeYearNet)}; 3-year ROI: ${r.threeYearRoiPct === null ? 'n/a' : r.threeYearRoiPct.toFixed(0) + '%'}; payback: ${
        r.paybackMonths === null ? 'not reached' : r.paybackMonths.toFixed(1) + ' months'
      }`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const bars = [
    { label: 'Remediation labour (annual)', value: r.remediationAnnual },
    { label: 'Incident triage (annual)', value: r.triageAnnual },
    { label: 'CSDM 4→5 mapping (one-time)', value: r.migrationOneTime },
  ];
  const maxBar = Math.max(1, ...bars.map((b) => b.value));

  const hasCase = r.yearOneBenefit > 0 || r.threeYearCost > 0;
  const kpis = [
    { label: 'Recurring annual benefit', value: money(r.recurringAnnual), sub: 'Remediation + triage' },
    { label: '3-year net value', value: money(r.threeYearNet), sub: `Benefit ${money(r.threeYearBenefit)} − cost ${money(r.threeYearCost)}` },
    {
      label: '3-year ROI',
      value: r.threeYearRoiPct === null ? '—' : `${r.threeYearRoiPct.toFixed(0)}%`,
      sub: 'Net ÷ 3-year cost',
    },
    hasCase
      ? {
          label: 'Payback',
          value: r.paybackMonths === null ? 'Not reached' : `${r.paybackMonths.toFixed(1)} mo`,
          sub: r.paybackMonths === null ? 'Run cost ≥ recurring benefit' : 'From go-live',
        }
      : { label: 'Payback', value: '—', sub: 'Enter benefits and costs' },
  ];

  return (
    <ReadOnlyContext.Provider value={readOnly}>
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1320px]">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-[var(--color-border-default)]">
          <div>
            <p className="text-xs font-semibold text-[var(--color-link)] flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" /> Value &amp; ROI
            </p>
            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mt-1">CMDB &amp; CSDM value case</h1>
            <p className="text-sm text-[var(--color-text-secondary)] mt-1 max-w-2xl">
              Your numbers in, a defensible business case out. Every figure is calculated from the inputs on this page.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copySummary}
              className="ui-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy summary'}
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => setInputs({ ...ZERO_INPUTS, currency: inputs.currency })}
              className="ui-btn-secondary px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Eraser className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>

        <div className="ui-surface rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center gap-3 text-xs">
          <label className="flex items-center gap-2 font-semibold">
            Project
            <select
              aria-label="Project for this value case"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="ui-input rounded-lg px-2 py-1 text-xs w-full sm:w-auto sm:min-w-[240px] max-w-full"
            >
              {visibleProjects.length === 0 && <option value="">No projects</option>}
              {visibleProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code}) · {p.customerName}
                </option>
              ))}
            </select>
          </label>
          <div className="flex-1 text-[var(--color-text-secondary)]">
            {!projectId
              ? 'Create or open a project to save a value case. Inputs here are not kept.'
              : loadError
                ? <span className="text-[var(--color-danger-text)]">Could not load this project's value case: {loadError}</span>
                : !loadedKey
                  ? 'Loading…'
                  : !canEdit
                    ? 'View only: your role cannot change the value case.'
                    : savedMeta
                      ? `Saved to the database for this project. Last change ${new Date(savedMeta.updatedAt).toLocaleString()}.`
                      : 'Nothing saved for this project yet. Changes save automatically.'}
          </div>
          {projectId && loadedKey && canEdit && <AutosaveStatus status={valueSave} />}
        </div>

        {/* Outcome KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {kpis.map((k) => (
            <div key={k.label} className="ui-surface rounded-xl p-5">
              <div className="text-xs font-semibold text-[var(--color-text-secondary)]">{k.label}</div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-2">{k.value}</div>
              <div className="text-[11px] text-[var(--color-text-secondary)] mt-1">{k.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
          {/* Inputs */}
          <div className="xl:col-span-3 ui-surface rounded-xl p-5 space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[var(--color-action-primary)]" /> Inputs
              </h2>
              <label className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
                Currency
                <select
                  value={inputs.currency}
                  disabled={readOnly}
                  onChange={(e) => set('currency', e.target.value as Currency)}
                  className="ui-input rounded-lg px-2 py-1 text-xs"
                >
                  {(Object.keys(CURRENCY_SYMBOL) as Currency[]).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <NumberInput inputs={inputs} onSet={set}
              label="Blended cost per hour"
              field="blendedRate"
              unit={`${sym} / hour`}
              help="Fully loaded internal or partner rate for CMDB, ITSM and platform staff."
            />

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-link)] mb-2">
                1 · CMDB data remediation
              </legend>
              <div className="grid sm:grid-cols-2 gap-4">
                <NumberInput inputs={inputs} onSet={set}
                  label="Manual remediation effort"
                  field="remediationHoursPerMonth"
                  unit="hours / month"
                  help="Duplicates, IRE errors, reclassification, ownership chasing."
                />
                <NumberInput inputs={inputs} onSet={set}
                  label="Share automated or assisted"
                  field="remediationAutomationPct"
                  unit="%"
                  max={100}
                  help="Your assumption. Dedup tasks cannot be auto-fixed, so keep this conservative."
                />
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-link)] mb-2">
                2 · Incident triage
              </legend>
              <div className="grid sm:grid-cols-2 gap-4">
                <NumberInput inputs={inputs} onSet={set} label="Incidents" field="incidentsPerMonth" unit="per month" help="From your ITSM reporting." />
                <NumberInput inputs={inputs} onSet={set}
                  label="Incidents slowed by wrong or missing CI"
                  field="incidentsWithCiIssuePct"
                  unit="%"
                  max={100}
                  help="Measure by sampling resolved incidents."
                />
                <NumberInput inputs={inputs} onSet={set}
                  label="Time lost per affected incident"
                  field="minutesLostPerAffectedIncident"
                  unit="minutes"
                />
                <NumberInput inputs={inputs} onSet={set} label="Expected improvement" field="triageImprovementPct" unit="%" max={100} />
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-link)] mb-2">
                3 · CSDM 4→5 semantic mapping (one-time)
              </legend>
              <div className="grid sm:grid-cols-2 gap-4">
                <NumberInput inputs={inputs} onSet={set}
                  label="Manual mapping estimate"
                  field="migrationMappingHours"
                  unit="hours"
                  help="Relabelling services, life cycle mapping, config impact review."
                />
                <NumberInput inputs={inputs} onSet={set} label="Share automated or assisted" field="migrationAutomationPct" unit="%" max={100} />
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-link)] mb-2">
                Costs
              </legend>
              <div className="grid sm:grid-cols-2 gap-4">
                <NumberInput inputs={inputs} onSet={set} label="One-time implementation" field="oneTimeCost" unit={sym} />
                <NumberInput inputs={inputs} onSet={set} label="Annual run cost" field="annualRunCost" unit={`${sym} / year`} help="Licences, hosting, support." />
              </div>
            </fieldset>
          </div>

          {/* Breakdown and formulas */}
          <div className="xl:col-span-2 space-y-6">
            <div className="ui-surface rounded-xl p-5">
              <h2 className="text-sm font-bold">Where the value comes from</h2>
              <div className="mt-4 space-y-3">
                {bars.map((b) => (
                  <div key={b.label}>
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--color-text-secondary)]">{b.label}</span>
                      <span className="font-mono tabular-nums font-semibold">{money(b.value)}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--color-action-primary)] transition-all"
                        style={{ width: `${(b.value / maxBar) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <details className="mt-5 text-[11px] text-[var(--color-text-secondary)]">
                <summary className="cursor-pointer font-semibold text-[var(--color-link)]">Show formulas</summary>
                <ul className="mt-2 space-y-1.5 font-mono leading-relaxed">
                  <li>Remediation = hours/month × 12 × rate × automated %</li>
                  <li>Triage = incidents/month × 12 × affected % × minutes ÷ 60 × rate × improvement %</li>
                  <li>Mapping = hours × rate × automated % (counted once, year 1)</li>
                  <li>3-yr net = 3 × recurring + mapping − one-time − 3 × run</li>
                  <li>Payback = (one-time − mapping) ÷ ((recurring − run) ÷ 12)</li>
                </ul>
              </details>
            </div>

            <div className="ui-surface rounded-xl p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Database className="w-4 h-4 text-[var(--color-action-primary)]" /> Live CMDB posture
                </h2>
                {live && <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">{live.scopeLabel}</span>}
              </div>
              {live ? (
                <div className="grid grid-cols-2 gap-3 mt-4">
                  {[
                    ['CIs in scope', live.totalCis.toLocaleString()],
                    ['Completeness', `${live.completenessPercent}%`],
                    ['Relationship coverage', `${live.relationshipCoveragePercent}%`],
                    ['Open de-dup tasks', live.openDedupCount.toLocaleString()],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-lg border border-[var(--color-border-default)] p-3">
                      <div className="text-[11px] text-[var(--color-text-secondary)]">{l}</div>
                      <div className="text-lg font-bold font-mono tabular-nums">{v}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-[var(--color-border-strong)] p-4 text-xs text-[var(--color-text-secondary)] space-y-3">
                  <p>No ServiceNow instance is connected, so no live figures are shown here.</p>
                  <ServiceNowConnectionBadge
                    pdiConfig={pdiConfig}
                    activeInstance={activeInstance}
                    canConfigure={canConfigureServiceNow}
                    busy={connectingPdi}
                    onTestConnection={onTestOrConnect}
                    onConnect={onTestOrConnect}
                    onOpenAdminServiceNow={onOpenAdminServiceNow}
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Concise link to Learning Area (detailed AI value & ServiceNow Brazil guidance lives in Training Center) */}
        <div className="ui-surface rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[var(--color-text-secondary)]">
            Detailed ServiceNow Brazil Otto vs. custom AI value benchmarks and licensing guidance live in the Learning Area.
          </div>
          <button
            type="button"
            onClick={() => onNavigateWorkspace('training')}
            className="ui-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" /> Open Learning Area
          </button>
        </div>
      </div>
    </div>
    </ReadOnlyContext.Provider>
  );
};
