import React, { useState, useMemo } from 'react';
import {
  MaturityDimension,
  MaturityStage,
  ConfigurationItem,
  CiRelationship,
  HealthIssueItem,
  DeDuplicationTask,
  DataManagerPolicy,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import { MATURITY_BLUEPRINT } from '../../data/cmdbGovernanceData';
import { CustomerTableExceptionRecord } from '../../types/enterprise';
import { computeCsdmKpis } from '../../services/csdmKpis';
import {
  CheckCircle2,
  Compass,
  ShieldCheck,
  TrendingUp,
  Layers,
  FileText,
  Award,
} from 'lucide-react';

interface CsdmMaturityDashboardProps {
  cis: ConfigurationItem[];
  relationships?: CiRelationship[];
  healthIssues?: HealthIssueItem[];
  dedupTasks?: DeDuplicationTask[];
  dataPolicies?: DataManagerPolicy[];
  pdiConfig?: PdiConfig;
  operationalData?: PdiOperationalData;
  tableExceptions?: CustomerTableExceptionRecord[];
  onNavigateToVisualizer: () => void;
  onNavigateToIre: () => void;
}

export const CsdmMaturityDashboard: React.FC<CsdmMaturityDashboardProps> = ({
  cis,
  relationships = [],
  healthIssues = [],
  dedupTasks = [],
  dataPolicies = [],
  pdiConfig,
  operationalData,
  tableExceptions = [],
  onNavigateToVisualizer,
  onNavigateToIre,
}) => {
  const [selectedStage, setSelectedStage] = useState<MaturityStage>('crawl');
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({});

  const kpis = useMemo(
    () =>
      computeCsdmKpis({
        cis,
        relationships,
        healthIssues,
        dedupTasks,
        pdiConfig,
        operationalData,
        tableExceptions,
      }),
    [cis, relationships, healthIssues, dedupTasks, pdiConfig, operationalData, tableExceptions],
  );

  // Deterministically evaluate CSDM 5.0 stages from live PDI records
  const stages: MaturityDimension[] = useMemo(() => {
    const total = cis.length;
    const hasCis = total > 0;
    const connectedIds = new Set<string>();
    for (const r of relationships) {
      connectedIds.add(r.sourceId);
      connectedIds.add(r.targetId);
    }

    const ciMap = new Map<string, ConfigurationItem>(cis.map((c) => [c.id, c]));

    const foundationWithFields = cis.filter(
      (c) => Boolean(c.owner) || Boolean(c.supportGroup) || Boolean(c.costCenter),
    ).length;
    const discoveredInfraCount = cis.filter(
      (c) => c.domain === 'operate' || Boolean(c.discoverySource),
    ).length;
    const openDedupCount = dedupTasks.filter((t) => t.state === 'open').length;
    const withLocationCount = cis.filter((c) => Boolean(c.region)).length;

    const techServicesCount = cis.filter(
      (c) => c.category === 'technical_service' || c.category === 'technical_service_offering',
    ).length;
    const appServicesCount = cis.filter((c) => c.category === 'application_service').length;
    const envClassifiedCount = cis.filter((c) => c.environment !== 'unspecified').length;
    const orphanCount = cis.filter((c) => !connectedIds.has(c.id)).length;

    const bizAppsCount = cis.filter((c) => c.category === 'business_application').length;
    const bizAppLinkedToService = relationships.some((r) => {
      const s = ciMap.get(r.sourceId);
      const t = ciMap.get(r.targetId);
      return (
        (s?.domain === 'design' && (t?.domain === 'manage_technical_services' || t?.domain === 'sell_consume')) ||
        (t?.domain === 'design' && (s?.domain === 'manage_technical_services' || s?.domain === 'sell_consume'))
      );
    });
    const bizServicesCount = cis.filter(
      (c) => c.category === 'business_service' || c.category === 'business_service_offering',
    ).length;

    const incidents = operationalData?.incidents ?? [];
    const alerts = operationalData?.alerts ?? [];
    const discoveryRuns = operationalData?.discoveryStatuses ?? [];
    const assets = operationalData?.assets ?? [];
    const swInstalls = operationalData?.softwareInstalls ?? [];

    const activePoliciesCount = dataPolicies.filter((p) => p.active).length;
    const staleCount = cis.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) > 90).length;
    const linkedIncidentCount = incidents.filter((i) => Boolean(i.cmdbCiId)).length;

    const autoCheck: Record<string, boolean> = {
      'cr-1': hasCis && foundationWithFields / total >= 0.5,
      'cr-2': discoveredInfraCount > 0,
      'cr-3': hasCis && openDedupCount === 0,
      'cr-4': hasCis && withLocationCount > 0,
      'wk-1': techServicesCount > 0,
      'wk-2': appServicesCount > 0,
      'wk-3': hasCis && envClassifiedCount / total >= 0.5,
      'wk-4': hasCis && relationships.length > 0 && orphanCount / total < 0.25,
      'rn-1': bizAppsCount > 0,
      'rn-2': bizAppLinkedToService,
      'rn-3': bizServicesCount > 0,
      'rn-4': incidents.length > 0 && linkedIncidentCount > 0,
      'fl-1': activePoliciesCount > 0,
      'fl-2': hasCis && staleCount === 0,
      'fl-3': alerts.length > 0 || discoveryRuns.length > 0,
      'fl-4': assets.length > 0 || swInstalls.length > 0,
    };

    const stageKpis: Record<MaturityStage, MaturityDimension['kpis']> = {
      crawl: [
        {
          label: 'Owned / Supported CIs',
          value: hasCis ? `${foundationWithFields} / ${total}` : '0',
          trend: 'stable',
        },
        {
          label: 'Open Duplicate Tasks',
          value: `${openDedupCount}`,
          trend: openDedupCount === 0 ? 'up' : 'down',
        },
        {
          label: 'Completeness (Raw / Adj)',
          value: hasCis
            ? kpis.exemptedTablesCount > 0
              ? `${kpis.completenessPercent}% / ${kpis.completenessAdjustedPercent}%`
              : `${kpis.completenessPercent}%`
            : '0%',
          trend: 'stable',
        },
      ],
      walk: [
        {
          label: 'Technical & App Services',
          value: `${techServicesCount + appServicesCount}`,
          trend: 'stable',
        },
        {
          label: 'Mapped cmdb_rel_ci Edges',
          value: `${relationships.length}`,
          trend: 'stable',
        },
        {
          label: 'Orphan CIs',
          value: `${orphanCount}`,
          trend: orphanCount === 0 ? 'up' : 'down',
        },
      ],
      run: [
        {
          label: 'Business Applications (Design)',
          value: `${bizAppsCount}`,
          trend: 'stable',
        },
        {
          label: 'Business Services (Sell/Consume)',
          value: `${bizServicesCount}`,
          trend: 'stable',
        },
        {
          label: 'Incidents Linked to CI',
          value: `${linkedIncidentCount} / ${incidents.length}`,
          trend: 'stable',
        },
      ],
      fly: [
        {
          label: 'Active Data Manager Policies',
          value: `${activePoliciesCount}`,
          trend: 'stable',
        },
        {
          label: 'Stale CIs (>90 Days)',
          value: `${staleCount}`,
          trend: staleCount === 0 ? 'up' : 'down',
        },
        {
          label: 'HAM / SAM / ITOM Records',
          value: `${assets.length + swInstalls.length + alerts.length}`,
          trend: 'stable',
        },
      ],
    };

    return MATURITY_BLUEPRINT.map((bp) => {
      const objectives = bp.objectives.map((obj) => ({
        ...obj,
        completed: manualOverrides[obj.id] ?? autoCheck[obj.id] ?? false,
      }));
      const completedCount = objectives.filter((o) => o.completed).length;
      const progressPercent =
        objectives.length > 0 ? Math.round((completedCount / objectives.length) * 100) : 0;

      return {
        ...bp,
        objectives,
        progressPercent,
        status: progressPercent === 100 ? 'completed' : progressPercent > 0 ? 'in_progress' : 'planned',
        kpis: stageKpis[bp.stage],
      };
    });
  }, [cis, relationships, dedupTasks, dataPolicies, operationalData, kpis.completenessPercent, manualOverrides]);

  const toggleObjective = (objectiveId: string, currentVal: boolean) => {
    setManualOverrides((prev) => ({
      ...prev,
      [objectiveId]: !currentVal,
    }));
  };

  const activeStageData = stages.find((s) => s.stage === selectedStage) || stages[0];

  const overallMaturity =
    stages.length > 0
      ? Math.round(stages.reduce((acc, s) => acc + s.progressPercent, 0) / stages.length)
      : 0;

  const currentStageLabel =
    overallMaturity >= 85
      ? 'Stage 4: Fly'
      : overallMaturity >= 60
        ? 'Stage 3: Run'
        : overallMaturity >= 30
          ? 'Stage 2: Walk'
          : 'Stage 1: Crawl';

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs">
      <div className="ui-page-container">
      {/* Top Banner: Strategy & Framework Overview */}
      <div className="ui-surface rounded-2xl p-6 relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 mb-2">
              <span className="p-1.5 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)] border border-[var(--color-border-strong)]">
                <Compass className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-link)] font-bold">
                ServiceNow {kpis.activeCsdmVersion === 'csdm4' ? 'CSDM 4.0' : 'CSDM 5.0'} Implementation Roadmap
              </span>
            </div>
            <h1 className="text-xl font-bold text-[var(--color-text-primary)] mb-2">
              CMDB Strategic Maturity Assessment
            </h1>
            <p className="text-[var(--color-text-secondary)] text-xs leading-relaxed">
              Evaluated deterministically from your connected ServiceNow PDI across{' '}
              <strong className="text-[var(--color-text-primary)]">Crawl</strong>,{' '}
              <strong className="text-[var(--color-text-primary)]">Walk</strong>,{' '}
              <strong className="text-[var(--color-text-primary)]">Run</strong> and{' '}
              <strong className="text-[var(--color-text-primary)]">Fly</strong> stages using live CMDB records,
              relationships, ITSM/ITOM links, Data Manager policies and HAM/SAM alignment.
            </p>
          </div>

          {/* Overall Maturity Dial Card */}
          <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-strong)] rounded-2xl p-4 flex items-center gap-4 w-full md:w-auto md:min-w-[220px]">
            <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
              <svg className="w-full h-full transform -rotate-90">
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-[var(--color-border-default)]"
                  fill="transparent"
                />
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-[var(--color-action-primary)]"
                  strokeDasharray={163.3}
                  strokeDashoffset={163.3 - (163.3 * overallMaturity) / 100}
                  strokeLinecap="round"
                  fill="transparent"
                />
              </svg>
              <span className="absolute font-mono font-bold text-base text-[var(--color-text-primary)] tabular-nums">
                {overallMaturity}%
              </span>
            </div>
            <div>
              <div className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono">
                Computed Score
              </div>
              <div className="text-sm font-bold text-[var(--color-text-primary)]">{currentStageLabel}</div>
              <div className="text-[10px] text-[var(--color-link)] flex items-center gap-1 mt-0.5 font-mono font-semibold">
                <TrendingUp className="w-3 h-3" />
                <span>{kpis.scopeLabel}</span>
              </div>
              <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5 font-mono">
                Tables: {kpis.tableReachabilityRawPercent ?? '—'}% Raw / {kpis.tableReachabilityAdjustedPercent ?? '—'}% Adj ({kpis.exemptedTablesCount} exempt)
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Crawl, Walk, Run, Fly Horizontal Stepper */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stages.map((st) => {
          const isSelected = selectedStage === st.stage;
          return (
            <button
              key={st.stage}
              type="button"
              onClick={() => setSelectedStage(st.stage)}
              className={`ui-interactive text-left p-4 rounded-2xl relative overflow-hidden flex flex-col justify-between ${
                isSelected
                  ? '!border-[var(--color-action-primary)] ring-2 ring-[var(--color-focus-ring)]/40 bg-[var(--color-bg-surface-raised)]'
                  : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded font-bold border ${
                      st.status === 'completed'
                        ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-border-strong)]'
                        : st.status === 'in_progress'
                          ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[#0a76db]/30'
                          : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border-[var(--color-border-default)]'
                    }`}
                  >
                    {st.stage.toUpperCase()}
                  </span>
                  <span className="text-xs font-mono font-bold text-[var(--color-text-primary)] tabular-nums">
                    {st.progressPercent}%
                  </span>
                </div>

                <div className="font-bold text-[var(--color-text-primary)] text-xs mb-1 line-clamp-1">
                  {st.title.split(':')[1] || st.title}
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)] line-clamp-2 leading-relaxed">
                  {st.subtitle}
                </div>
              </div>

              <div className="mt-4 w-full bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] h-2 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    st.status === 'completed'
                      ? 'bg-[var(--color-action-primary)]'
                      : st.status === 'in_progress'
                        ? 'bg-[#0a76db] dark:bg-[#6fb5f7]'
                        : 'bg-[var(--color-text-disabled)]'
                  }`}
                  style={{ width: `${st.progressPercent}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Stage Deep-Dive Details */}
      <div className="ui-surface rounded-2xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-border-default)]">
          <div>
            <div className="text-xs font-mono text-[var(--color-link)] font-bold uppercase tracking-wider mb-1">
              {activeStageData.stage.toUpperCase()} STAGE ASSESSMENT
            </div>
            <h2 className="text-base font-bold text-[var(--color-text-primary)]">{activeStageData.title}</h2>
            <p className="text-[var(--color-text-secondary)] text-xs mt-1">{activeStageData.subtitle}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateToVisualizer}
              className="ui-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Inspect in Topology Map</span>
            </button>
            <button
              type="button"
              onClick={onNavigateToIre}
              className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              <span>IRE &amp; Governance</span>
            </button>
          </div>
        </div>

        {/* Live PDI KPIs Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
          {activeStageData.kpis.map((kpi, idx) => (
            <div
              key={idx}
              className="p-3.5 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
            >
              <div className="text-[11px] text-[var(--color-text-secondary)]">{kpi.label}</div>
              <div className="text-lg font-bold font-mono text-[var(--color-text-primary)] mt-0.5">
                {kpi.value}
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Objectives Checklist */}
          <div className="space-y-3">
            <div className="text-xs font-bold text-[var(--color-text-primary)] flex items-center justify-between">
              <span>Live CSDM 5.0 Verification Gates:</span>
              <span className="text-[11px] text-[var(--color-text-secondary)] font-mono font-normal">
                Auto-evaluated from PDI
              </span>
            </div>

            <div className="space-y-2">
              {activeStageData.objectives.map((obj) => (
                <button
                  key={obj.id}
                  type="button"
                  onClick={() => toggleObjective(obj.id, obj.completed)}
                  className={`ui-interactive w-full text-left p-3 rounded-xl flex items-start gap-3 ${
                    obj.completed
                      ? 'bg-[var(--color-bg-subtle)]'
                      : '!border-[var(--color-warning-text)]/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={obj.completed}
                    readOnly
                    className="mt-0.5 accent-[var(--color-action-primary)] cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                      <span
                        className={`text-xs font-semibold ${
                          obj.completed
                            ? 'text-[var(--color-text-secondary)] line-through'
                            : 'text-[var(--color-text-primary)]'
                        }`}
                      >
                        {obj.title}
                      </span>
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
                        {obj.category}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--color-text-secondary)]">{obj.description}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Right: Outcomes & Reference Schema */}
          <div className="space-y-4">
            <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <Award className="w-4 h-4 text-[var(--color-warning-text)]" />
                <span>CSDM 5.0 Operational Outcomes</span>
              </div>
              <ul className="space-y-2">
                {activeStageData.keyBenefits.map((benefit, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-[11px] text-[var(--color-text-primary)]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0 mt-0.5" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-4 space-y-2">
              <div className="text-xs font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#0a76db] dark:text-[#6fb5f7]" />
                <span>ServiceNow Table Alignment</span>
              </div>
              <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
                Scores above are calculated from synced records in{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_ci_service_business</code>,{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_ci_business_app</code>,{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_ci_service_discovered</code>,{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_rel_ci</code>,{' '}
                <code className="text-[var(--color-link)] font-semibold">incident</code> and{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_data_management_policy</code>.
              </p>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
