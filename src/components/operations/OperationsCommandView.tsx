import React, { useMemo, useState } from 'react';
import { AlertCircle, Database, Flame, GitPullRequest, Wrench } from 'lucide-react';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../../types/csdm';
import {
  clusterProblemIncidents,
  computeCsdmOutcomeIndex,
  computeOperationsBlastRadius,
  evaluateServiceNowChangeRisk,
  summarizeOperationalQueues,
} from '../../services/operationsRisk';
import {
  requestAiChangeRisk,
  requestAiIncidentTriage,
  requestAiProblemRca,
  type AiChangeRiskResult,
  type AiProblemRcaResult,
  type AiTriageResult,
} from '../../services/operationsApi';
import {
  ChangeDetailPanel,
  IncidentDetailPanel,
  ProblemDetailPanel,
} from './OperationsDetailPanels';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import type { SafeServiceNowInstance } from '../../services/platformApi';

type OpsTab = 'incidents' | 'changes' | 'problems';

interface OperationsCommandViewProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData: PdiOperationalData;
  pdiConfig: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  canConfigureServiceNow?: boolean;
  connectingPdi?: boolean;
  projectLabel?: string | null;
  canRunAi: boolean;
  onInspectCi: (ci: ConfigurationItem) => void;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

export const OperationsCommandView: React.FC<OperationsCommandViewProps> = ({
  cis,
  relationships,
  operationalData,
  pdiConfig,
  activeInstance = null,
  canConfigureServiceNow = false,
  connectingPdi = false,
  projectLabel,
  canRunAi,
  onInspectCi,
  onTestOrConnect,
  onOpenAdminServiceNow,
}) => {
  const [activeTab, setActiveTab] = useState<OpsTab>('incidents');
  const [selectedIncId, setSelectedIncId] = useState<string>('');
  const [selectedChgId, setSelectedChgId] = useState<string>('');
  const [selectedPrbId, setSelectedPrbId] = useState<string>('');
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [triageCache, setTriageCache] = useState<Record<string, AiTriageResult>>({});
  const [changeCache, setChangeCache] = useState<Record<string, AiChangeRiskResult>>({});
  const [rcaCache, setRcaCache] = useState<Record<string, AiProblemRcaResult>>({});

  const incidents = operationalData.incidents ?? [];
  const changes = operationalData.changes ?? [];
  const problems = operationalData.problems ?? [];

  const summary = useMemo(() => summarizeOperationalQueues(operationalData), [operationalData]);
  const csdmOutcomeIndex = useMemo(() => computeCsdmOutcomeIndex(cis, relationships), [cis, relationships]);

  const changeAssessments = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateServiceNowChangeRisk>>();
    for (const chg of changes) {
      map.set(chg.sysId, evaluateServiceNowChangeRisk(chg, cis, relationships, changes, incidents));
    }
    return map;
  }, [changes, cis, relationships, incidents]);

  const sortedChanges = useMemo(
    () =>
      [...changes].sort(
        (a, b) =>
          (changeAssessments.get(b.sysId)?.riskScore ?? 0) -
          (changeAssessments.get(a.sysId)?.riskScore ?? 0),
      ),
    [changes, changeAssessments],
  );

  const problemClusters = useMemo(
    () => clusterProblemIncidents(problems, incidents, cis, relationships),
    [problems, incidents, cis, relationships],
  );

  const activeIncident = incidents.find((i) => i.sysId === selectedIncId) ?? incidents[0] ?? null;
  const activeChange = sortedChanges.find((c) => c.sysId === selectedChgId) ?? sortedChanges[0] ?? null;
  const activeCluster =
    problemClusters.find((c) => c.problem.sysId === selectedPrbId) ?? problemClusters[0] ?? null;

  const activeIncidentBlast = useMemo(
    () =>
      activeIncident
        ? computeOperationsBlastRadius(cis, relationships, {
            ciId: activeIncident.cmdbCiId,
            ciName: activeIncident.cmdbCiName,
            serviceId: activeIncident.businessServiceId,
            serviceName: activeIncident.businessServiceName,
          })
        : null,
    [activeIncident, cis, relationships],
  );

  const handleRunTriage = async () => {
    if (!activeIncident || !activeIncidentBlast) return;
    setLoadingId(activeIncident.sysId);
    setErrorMsg(null);
    const res = await requestAiIncidentTriage({
      incident: activeIncident,
      blastSummary: {
        mapped: activeIncidentBlast.mapped,
        rootCiName: activeIncidentBlast.rootCi?.name || null,
        impactedCisCount: activeIncidentBlast.impactedCis.length,
        impactedServiceNames: activeIncidentBlast.impactedServices.map((s) => s.name),
        regulatoryFlags: activeIncidentBlast.regulatoryFlags,
      },
      projectContext: projectLabel,
    });
    setLoadingId(null);
    if (!res.success || !res.data) {
      setErrorMsg(res.message || 'Unable to generate incident triage brief.');
      return;
    }
    setTriageCache((prev) => ({ ...prev, [activeIncident.sysId]: res.data! }));
  };

  const handleRunChangeRisk = async () => {
    if (!activeChange) return;
    const assessment = changeAssessments.get(activeChange.sysId);
    if (!assessment) return;
    setLoadingId(activeChange.sysId);
    setErrorMsg(null);
    const res = await requestAiChangeRisk({
      change: activeChange,
      assessment,
      projectContext: projectLabel,
    });
    setLoadingId(null);
    if (!res.success || !res.data) {
      setErrorMsg(res.message || 'Unable to synthesize eCAB risk review.');
      return;
    }
    setChangeCache((prev) => ({ ...prev, [activeChange.sysId]: res.data! }));
  };

  const handleRunProblemRca = async () => {
    if (!activeCluster) return;
    setLoadingId(activeCluster.problem.sysId);
    setErrorMsg(null);
    const res = await requestAiProblemRca({
      problem: activeCluster.problem,
      cluster: {
        openIncidentsCount: activeCluster.openIncidentsCount,
        p1p2Count: activeCluster.p1p2Count,
        clusterPatternNote: activeCluster.clusterPatternNote,
        linkedIncidents: activeCluster.linkedIncidents.slice(0, 10),
      },
      projectContext: projectLabel,
    });
    setLoadingId(null);
    if (!res.success || !res.data) {
      setErrorMsg(res.message || 'Unable to generate 5-Whys RCA.');
      return;
    }
    setRcaCache((prev) => ({ ...prev, [activeCluster.problem.sysId]: res.data! }));
  };

  const hasAnyOpsData = incidents.length > 0 || changes.length > 0 || problems.length > 0;

  return (
    <div className="ui-page-scroll text-xs select-text bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-6xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">ITSM Operations &amp; Predictive Change Risk</h1>
            <p className="text-[11px] text-[var(--color-text-secondary)]">
              Live incident blast-radius correlation, deterministic eCAB change risk scoring and problem cluster analysis
              {projectLabel ? ` · ${projectLabel}` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)]">
              Outcome Index: {csdmOutcomeIndex === null ? '—' : `${csdmOutcomeIndex}/100`}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)]">
              {pdiConfig.connected ? 'Live Telemetry' : 'No Instance Connected'}
            </span>
          </div>
        </header>

        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="ui-surface rounded-xl p-3.5">
            <div className="text-[10px] font-semibold uppercase text-[var(--color-text-secondary)]">Open Incidents</div>
            <div className="mt-1 text-xl font-bold font-mono">{summary.openIncidents}</div>
            <div className="text-[10px] text-[var(--color-text-secondary)]">
              {summary.majorIncidents} P1/Major · {summary.incidentsTotal} loaded
            </div>
          </div>
          <div className="ui-surface rounded-xl p-3.5">
            <div className="text-[10px] font-semibold uppercase text-[var(--color-text-secondary)]">Open Changes</div>
            <div className="mt-1 text-xl font-bold font-mono">{summary.openChanges}</div>
            <div className="text-[10px] text-[var(--color-text-secondary)]">
              {summary.highRiskChanges} high risk · {summary.changesTotal} loaded
            </div>
          </div>
          <div className="ui-surface rounded-xl p-3.5">
            <div className="text-[10px] font-semibold uppercase text-[var(--color-text-secondary)]">Problem Queue</div>
            <div className="mt-1 text-xl font-bold font-mono">{summary.openProblems}</div>
            <div className="text-[10px] text-[var(--color-text-secondary)]">{summary.problemsTotal} loaded</div>
          </div>
          <div className="ui-surface rounded-xl p-3.5">
            <div className="text-[10px] font-semibold uppercase text-[var(--color-text-secondary)]">CMDB Graph Scope</div>
            <div className="mt-1 text-xl font-bold font-mono">{cis.length.toLocaleString()}</div>
            <div className="text-[10px] text-[var(--color-text-secondary)]">
              {relationships.length.toLocaleString()} dependencies
            </div>
          </div>
        </section>

        {!hasAnyOpsData ? (
          <section className="ui-surface rounded-xl p-6 text-center space-y-3">
            <Database className="w-7 h-7 mx-auto text-[var(--color-text-secondary)]" />
            <div className="text-sm font-bold">No Live ITSM Records Loaded</div>
            <p className="text-xs text-[var(--color-text-secondary)] max-w-lg mx-auto">
              Connect and scan a ServiceNow instance to load live Incident, Change Request and Problem telemetry for
              blast-radius correlation and predictive eCAB scoring.
            </p>
            <div className="flex justify-center">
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
          </section>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Operations workbenches"
              className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
            >
              {[
                { id: 'incidents' as const, label: `Major Incidents (${incidents.length})`, icon: <Flame className="w-3.5 h-3.5" /> },
                { id: 'changes' as const, label: `Change Risk & eCAB (${changes.length})`, icon: <GitPullRequest className="w-3.5 h-3.5" /> },
                { id: 'problems' as const, label: `Problem Clusters (${problems.length})`, icon: <Wrench className="w-3.5 h-3.5" /> },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === t.id}
                  onClick={() => {
                    setActiveTab(t.id);
                    setErrorMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    activeTab === t.id
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {errorMsg && (
              <div role="alert" className="p-3 rounded-xl bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] flex items-start gap-2 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <section className="lg:col-span-5 ui-surface rounded-xl divide-y divide-[var(--color-border-default)] overflow-hidden">
                {activeTab === 'incidents' &&
                  (incidents.length === 0 ? (
                    <div className="p-4 text-xs text-[var(--color-text-secondary)]">No incident records in scope.</div>
                  ) : (
                    incidents.map((inc) => (
                      <button
                        key={inc.sysId}
                        type="button"
                        onClick={() => setSelectedIncId(inc.sysId)}
                        className={`w-full text-left p-3.5 transition ${
                          activeIncident?.sysId === inc.sysId ? 'bg-[var(--color-bg-subtle)]' : 'hover:bg-[var(--color-bg-subtle)]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="font-bold">{inc.number}</span>
                          <span className="text-[var(--color-text-secondary)]">{inc.priority || inc.state}</span>
                        </div>
                        <div className="mt-1 text-xs font-semibold line-clamp-2">{inc.shortDescription}</div>
                        <div className="mt-1 text-[10px] text-[var(--color-text-secondary)] truncate">
                          {inc.cmdbCiName || inc.businessServiceName || 'No CI linked'}
                        </div>
                      </button>
                    ))
                  ))}

                {activeTab === 'changes' &&
                  (sortedChanges.length === 0 ? (
                    <div className="p-4 text-xs text-[var(--color-text-secondary)]">No change request records in scope.</div>
                  ) : (
                    sortedChanges.map((chg) => {
                      const assess = changeAssessments.get(chg.sysId);
                      return (
                        <button
                          key={chg.sysId}
                          type="button"
                          onClick={() => setSelectedChgId(chg.sysId)}
                          className={`w-full text-left p-3.5 transition ${
                            activeChange?.sysId === chg.sysId ? 'bg-[var(--color-bg-subtle)]' : 'hover:bg-[var(--color-bg-subtle)]/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="font-bold">{chg.number}</span>
                            {assess && (
                              <span className="font-semibold">
                                {assess.riskTier} ({assess.riskScore}/99)
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs font-semibold line-clamp-2">{chg.shortDescription}</div>
                          <div className="mt-1 text-[10px] text-[var(--color-text-secondary)] truncate">
                            {chg.type || 'Normal'} · {chg.cmdbCiName || 'Unmapped CI'}
                          </div>
                        </button>
                      );
                    })
                  ))}

                {activeTab === 'problems' &&
                  (problemClusters.length === 0 ? (
                    <div className="p-4 text-xs text-[var(--color-text-secondary)]">No problem records in scope.</div>
                  ) : (
                    problemClusters.map((cl) => (
                      <button
                        key={cl.problem.sysId}
                        type="button"
                        onClick={() => setSelectedPrbId(cl.problem.sysId)}
                        className={`w-full text-left p-3.5 transition ${
                          activeCluster?.problem.sysId === cl.problem.sysId ? 'bg-[var(--color-bg-subtle)]' : 'hover:bg-[var(--color-bg-subtle)]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="font-bold">{cl.problem.number}</span>
                          <span className="text-[var(--color-text-secondary)]">
                            {cl.linkedIncidents.length} linked
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-semibold line-clamp-2">{cl.problem.shortDescription}</div>
                      </button>
                    ))
                  ))}
              </section>

              <section className="lg:col-span-7 ui-surface rounded-xl p-5">
                {activeTab === 'incidents' && activeIncident && activeIncidentBlast && (
                  <IncidentDetailPanel
                    incident={activeIncident}
                    blast={activeIncidentBlast}
                    aiResult={triageCache[activeIncident.sysId]}
                    loading={loadingId === activeIncident.sysId}
                    canRunAi={canRunAi}
                    onRunAi={handleRunTriage}
                    onInspectCi={onInspectCi}
                  />
                )}
                {activeTab === 'changes' && activeChange && changeAssessments.get(activeChange.sysId) && (
                  <ChangeDetailPanel
                    change={activeChange}
                    assessment={changeAssessments.get(activeChange.sysId)!}
                    aiResult={changeCache[activeChange.sysId]}
                    loading={loadingId === activeChange.sysId}
                    canRunAi={canRunAi}
                    onRunAi={handleRunChangeRisk}
                    onInspectCi={onInspectCi}
                  />
                )}
                {activeTab === 'problems' && activeCluster && (
                  <ProblemDetailPanel
                    cluster={activeCluster}
                    aiResult={rcaCache[activeCluster.problem.sysId]}
                    loading={loadingId === activeCluster.problem.sysId}
                    canRunAi={canRunAi}
                    onRunAi={handleRunProblemRca}
                    onInspectCi={onInspectCi}
                  />
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
