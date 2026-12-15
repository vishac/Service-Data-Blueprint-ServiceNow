import React, { useState, useEffect } from 'react';
import {
  X,
  ShieldAlert,
  AlertTriangle,
  Users,
  Layers,
  CheckCircle,
  Crosshair,
  Server,
  ArrowDownRight,
  Bell,
  GitPullRequest,
  Flame,
  MapPin,
  BookOpen,
  AlertOctagon,
} from 'lucide-react';
import { ConfigurationItem, BlastRadiusAnalysis } from '../../types/csdm';
import { fetchBlastRadius } from '../../services/api';

interface BlastRadiusModalProps {
  initialCi: ConfigurationItem | null;
  cis: ConfigurationItem[];
  projectId?: string | null;
  onClose: () => void;
  onIsolateCi: (ciId: string) => void;
  onSelectCi: (ci: ConfigurationItem) => void;
}

export const BlastRadiusModal: React.FC<BlastRadiusModalProps> = ({
  initialCi,
  cis,
  projectId,
  onClose,
  onIsolateCi,
  onSelectCi,
}) => {
  const [selectedCiId, setSelectedCiId] = useState<string>(
    initialCi?.id || cis[0]?.id || '',
  );
  const [analysis, setAnalysis] = useState<BlastRadiusAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cis.length === 0) return;
    if (!selectedCiId || !cis.some((c) => c.id === selectedCiId)) {
      const nextId = initialCi?.id && cis.some((c) => c.id === initialCi.id)
        ? initialCi.id
        : cis[0].id;
      setSelectedCiId(nextId);
    }
  }, [cis, selectedCiId, initialCi]);

  useEffect(() => {
    if (!selectedCiId) {
      setAnalysis(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    fetchBlastRadius(selectedCiId, projectId)
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setAnalysis(null);
          setErrorMsg('No blast radius record found for the selected Configuration Item.');
        } else {
          setAnalysis(data);
        }
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.error(err);
        setAnalysis(null);
        setErrorMsg(err?.message || 'Failed to calculate dependency blast radius.');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCiId, projectId]);

  const targetCi = cis.find((c) => c.id === selectedCiId);
  const usersAffected = analysis?.upstreamImpact?.totalUsersAffected;
  const businessServices = analysis?.upstreamImpact?.businessServices ?? [];
  const applicationServices = analysis?.upstreamImpact?.applicationServices ?? [];
  const downstreamDeps = analysis?.downstreamDependencies ?? [];
  const activeIncidents = analysis?.activeIncidents ?? [];
  const openAlerts = analysis?.openAlerts ?? [];
  const scheduledChanges = analysis?.scheduledChanges ?? [];
  const openProblems = analysis?.openProblems ?? [];
  const knowledgeArticles = analysis?.knowledgeArticles ?? [];
  const impactedLocations = analysis?.impactedLocations ?? [];
  const subscriberBreakdown = analysis?.subscriberBreakdown;
  const recommendedActions = analysis?.recommendedActions ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="blast-radius-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="ui-surface rounded-2xl w-full max-w-4xl max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] flex flex-col overflow-hidden text-xs">
        {/* Modal Header */}
        <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between bg-[var(--color-bg-surface-raised)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-[var(--color-danger-bg)] border border-red-500/40 text-[var(--color-danger-text)] shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="blast-radius-modal-title"
                className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2 flex-wrap"
              >
                Major Incident &amp; CI Blast Radius Analyzer
                <span className="text-[10px] font-mono bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-red-500/30 px-2 py-0.5 rounded">
                  CSDM 5.0 Dependency Graph
                </span>
              </h2>
              <p className="text-[var(--color-text-secondary)] text-[11px]">
                Deterministic upstream service impact, downstream dependencies and correlated ITSM/ITOM records.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Blast Radius Analyzer"
            className="ui-btn-secondary p-1.5 rounded-lg shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* CI Selector Bar */}
        <div className="p-3 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] flex flex-wrap items-center gap-3">
          <label className="text-[var(--color-text-primary)] font-medium whitespace-nowrap">
            Root Configuration Item:
          </label>
          <select
            value={selectedCiId}
            onChange={(e) => setSelectedCiId(e.target.value)}
            disabled={cis.length === 0}
            className="ui-input rounded-lg px-3 py-1.5 text-xs flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]"
          >
            {cis.length === 0 ? (
              <option value="">No Configuration Items loaded</option>
            ) : (
              cis.map((c) => (
                <option key={c.id} value={c.id}>
                  Tier {c.tier} • {c.name} ({c.ciClass || c.category.replace(/_/g, ' ')})
                </option>
              ))
            )}
          </select>

          {targetCi && (
            <button
              type="button"
              onClick={() => {
                onIsolateCi(targetCi.id);
                onClose();
              }}
              className="ui-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Isolate in Topology</span>
            </button>
          )}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="py-16 text-center text-[var(--color-text-secondary)]">
              Calculating CSDM dependency cascade graph...
            </div>
          ) : errorMsg ? (
            <div className="p-4 rounded-xl bg-[var(--color-warning-bg)] border border-amber-500/40 text-[var(--color-warning-text)]">
              {errorMsg}
            </div>
          ) : analysis ? (
            <>
              {/* Top Impact KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                <div className="ui-surface p-3 rounded-xl">
                  <div className="text-[10px] text-[var(--color-text-secondary)] flex items-center gap-1">
                    <Server className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Total CIs in Scope</span>
                  </div>
                  <div className="text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
                    {(analysis.affectedCisCount ?? 1).toLocaleString()} CIs
                  </div>
                  <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                    {businessServices.length} Biz Svcs • {downstreamDeps.length} Downstream
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl">
                  <div className="text-[10px] text-[var(--color-text-secondary)] flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                    <span>Cascade Depth</span>
                  </div>
                  <div className="text-lg font-bold text-[var(--color-text-primary)] mt-1">
                    {analysis.maxCascadeDepth ?? 0} Hops
                  </div>
                  <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                    Criticality: {String(analysis.criticality || 'unspecified').replace(/_/g, ' ')}
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl">
                  <div className="text-[10px] text-[var(--color-text-secondary)] flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                    <span>ITSM / ITOM Exposure</span>
                  </div>
                  <div className="text-lg font-bold text-[var(--color-danger-text)] mt-1">
                    {activeIncidents.length} Inc / {openAlerts.length} Alert
                  </div>
                  <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                    {scheduledChanges.length} open changes
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl">
                  <div className="text-[10px] text-[var(--color-text-secondary)] flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                    <span>Impacted Users &amp; Locations</span>
                  </div>
                  <div className="text-lg font-bold text-[var(--color-text-primary)] mt-1">
                    {typeof usersAffected === 'number'
                      ? usersAffected.toLocaleString()
                      : 'Not Recorded'}
                  </div>
                  <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                    {impactedLocations.length} locations • {knowledgeArticles.length} KB • {openProblems.length} prb
                  </div>
                </div>
              </div>

              {/* Impacted Locations & Subscriber Breakdown */}
              {(impactedLocations.length > 0 || (subscriberBreakdown && subscriberBreakdown.totalSubscribers > 0)) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="ui-surface rounded-xl p-3.5 space-y-2">
                    <div className="font-semibold text-[var(--color-text-primary)] flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                        Impacted Locations ({impactedLocations.length})
                      </span>
                    </div>
                    {impactedLocations.length === 0 ? (
                      <div className="text-[11px] text-[var(--color-text-secondary)] italic">
                        No cmn_location records linked to CIs or subscribers in blast scope.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-32 overflow-y-auto">
                        {impactedLocations.map((loc) => (
                          <div
                            key={loc.id}
                            className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] flex items-center justify-between text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[var(--color-text-primary)] truncate">
                                {loc.name}
                              </div>
                              <div className="text-[10px] text-[var(--color-text-secondary)]">
                                {[loc.city, loc.country].filter(Boolean).join(', ') || 'Location Record'}
                              </div>
                            </div>
                            <span className="font-mono text-[10px] text-[var(--color-link)] shrink-0">
                              {loc.ciCount} CIs • {loc.subscriberCount} subs
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ui-surface rounded-xl p-3.5 space-y-2">
                    <div className="font-semibold text-[var(--color-text-primary)] flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                        Subscriber Breakdown ({subscriberBreakdown?.totalSubscribers ?? 0} links)
                      </span>
                    </div>
                    {!subscriberBreakdown || subscriberBreakdown.totalSubscribers === 0 ? (
                      <div className="text-[11px] text-[var(--color-text-secondary)] italic">
                        No service_subscribe_location / service_subscribe_department records linked in PDI.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="space-y-1">
                          <div className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)]">
                            By Department
                          </div>
                          {subscriberBreakdown.byDepartment.slice(0, 4).map((d) => (
                            <div key={d.name} className="flex justify-between font-mono">
                              <span className="truncate pr-1 text-[var(--color-text-primary)]">{d.name}</span>
                              <span className="text-[var(--color-link)] font-bold">{d.count}</span>
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1">
                          <div className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)]">
                            By Location
                          </div>
                          {subscriberBreakdown.byLocation.slice(0, 4).map((l) => (
                            <div key={l.name} className="flex justify-between font-mono">
                              <span className="truncate pr-1 text-[var(--color-text-primary)]">{l.name}</span>
                              <span className="text-[var(--color-action-primary)] font-bold">{l.count}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Knowledge Articles & Open Problems */}
              {(knowledgeArticles.length > 0 || openProblems.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {knowledgeArticles.length > 0 && (
                    <div className="ui-surface rounded-xl p-3.5 space-y-2">
                      <div className="font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                        <span>Linked Knowledge Articles ({knowledgeArticles.length})</span>
                      </div>
                      <div className="space-y-1.5 max-h-32 overflow-y-auto">
                        {knowledgeArticles.map((kb) => (
                          <div
                            key={kb.sysId || kb.number}
                            className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
                          >
                            <div className="font-mono text-[10px] text-[var(--color-link)] font-bold">
                              {kb.number} • {kb.workflowState} {kb.cmdbCiName ? `• ${kb.cmdbCiName}` : ''}
                            </div>
                            <div className="text-[11px] text-[var(--color-text-primary)] truncate">
                              {kb.shortDescription}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {openProblems.length > 0 && (
                    <div className="ui-surface rounded-xl p-3.5 space-y-2">
                      <div className="font-semibold text-[var(--color-warning-text)] flex items-center gap-1.5">
                        <AlertOctagon className="w-3.5 h-3.5" />
                        <span>Open Problems ({openProblems.length})</span>
                      </div>
                      <div className="space-y-1.5 max-h-32 overflow-y-auto">
                        {openProblems.map((prb) => (
                          <div
                            key={prb.sysId || prb.number}
                            className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
                          >
                            <div className="font-mono text-[10px] text-[var(--color-warning-text)] font-bold">
                              {prb.number} • {prb.state} {prb.knownError ? '• Known Error' : ''}
                            </div>
                            <div className="text-[11px] text-[var(--color-text-primary)] truncate">
                              {prb.shortDescription}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Active Incidents & Open Alerts */}
              {(activeIncidents.length > 0 || openAlerts.length > 0 || scheduledChanges.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeIncidents.length > 0 && (
                    <div className="bg-[var(--color-danger-bg)] border border-red-500/40 rounded-xl p-3.5 space-y-2">
                      <div className="font-semibold text-[var(--color-danger-text)] flex items-center gap-1.5">
                        <Flame className="w-3.5 h-3.5" />
                        Correlated Active Incidents ({activeIncidents.length})
                      </div>
                      <div className="space-y-1.5">
                        {activeIncidents.map((inc) => (
                          <div
                            key={inc.sysId || inc.number}
                            className="p-2 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-[var(--color-danger-text)] font-semibold">
                                {inc.number} • {inc.priority}
                                {inc.isMajorIncident ? ' • MAJOR' : ''}
                              </div>
                              <div className="text-[var(--color-text-primary)] truncate">
                                {inc.shortDescription}
                              </div>
                            </div>
                            <span className="text-[10px] text-[var(--color-text-secondary)] font-mono shrink-0">
                              {inc.state}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(openAlerts.length > 0 || scheduledChanges.length > 0) && (
                    <div className="ui-surface rounded-xl p-3.5 space-y-2">
                      <div className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5" />
                        ITOM Alerts ({openAlerts.length}) &amp; Changes ({scheduledChanges.length})
                      </div>
                      <div className="space-y-1.5">
                        {openAlerts.map((al) => (
                          <div
                            key={al.sysId || al.number}
                            className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]"
                          >
                            <div className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
                              {al.number} • {al.severity}
                            </div>
                            <div className="text-[var(--color-text-primary)] truncate">{al.description}</div>
                          </div>
                        ))}
                        {scheduledChanges.map((ch) => (
                          <div
                            key={ch.sysId || ch.number}
                            className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-[#0a76db] dark:text-[#6fb5f7] font-semibold flex items-center gap-1">
                                <GitPullRequest className="w-3 h-3" />
                                {ch.number} ({ch.type})
                              </div>
                              <div className="text-[var(--color-text-primary)] truncate">
                                {ch.shortDescription}
                              </div>
                            </div>
                            <span className="text-[10px] text-[var(--color-text-secondary)] font-mono shrink-0">
                              {ch.state}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Impacted Business Services (Tier 1) */}
              <div className="ui-surface rounded-xl p-4">
                <div className="text-xs font-semibold text-[var(--color-text-primary)] mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#0a76db] dark:text-[#6fb5f7]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Tier 1: Upstream Business Services Impacted
                  </span>
                  <span className="text-[10px] text-[var(--color-text-secondary)] font-mono tabular-nums">
                    {businessServices.length} upstream services
                  </span>
                </div>

                {businessServices.length === 0 ? (
                  <div className="text-[var(--color-text-secondary)] italic p-2 bg-[var(--color-bg-subtle)] rounded-lg border border-[var(--color-border-default)]">
                    No upstream Business Services linked in cmdb_rel_ci for this CI.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {businessServices.map((bs) => (
                      <button
                        type="button"
                        key={bs.id}
                        onClick={() => {
                          onSelectCi(bs);
                          onClose();
                        }}
                        className="ui-interactive w-full text-left p-2.5 rounded-lg !border-red-500/40 flex items-center justify-between cursor-pointer"
                      >
                        <div>
                          <div className="font-semibold text-[var(--color-text-primary)] text-xs">
                            {bs.name}
                          </div>
                          <div className="text-[10px] text-[var(--color-text-secondary)]">
                            Owner: {bs.owner || 'Unassigned'} • Support: {bs.supportGroup || 'Unassigned'}
                          </div>
                        </div>
                        <span className="bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] px-2 py-0.5 rounded font-mono text-[10px] uppercase font-semibold">
                          Upstream Risk
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Upstream App Services + Downstream Dependencies */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="ui-surface rounded-xl p-4">
                  <div className="text-xs font-semibold text-[var(--color-text-primary)] mb-2.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#0a76db] dark:text-[#6fb5f7]">
                      <Layers className="w-3.5 h-3.5" />
                      Upstream App / Tech Services
                    </span>
                    <span className="text-[10px] text-[var(--color-text-secondary)] font-mono tabular-nums">
                      {applicationServices.length}
                    </span>
                  </div>

                  {applicationServices.length === 0 ? (
                    <div className="text-[var(--color-text-secondary)] italic text-[11px]">
                      No upstream application or technical services found.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {applicationServices.map((as) => (
                        <button
                          type="button"
                          key={as.id}
                          onClick={() => {
                            onSelectCi(as);
                            onClose();
                          }}
                          className="ui-interactive w-full text-left p-2 rounded-lg flex items-center justify-between cursor-pointer"
                        >
                          <div className="truncate pr-2">
                            <div className="font-medium text-[var(--color-text-primary)] text-[11px] truncate">
                              {as.name}
                            </div>
                            <div className="text-[10px] text-[var(--color-text-secondary)] capitalize">
                              {as.environment} • {as.ciClass || as.category}
                            </div>
                          </div>
                          <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 font-semibold shrink-0">
                            IMPACTED
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="ui-surface rounded-xl p-4">
                  <div className="text-xs font-semibold text-[var(--color-text-primary)] mb-2.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[var(--color-action-primary)]">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      Downstream Infrastructure Deps
                    </span>
                    <span className="text-[10px] text-[var(--color-text-secondary)] font-mono tabular-nums">
                      {downstreamDeps.length}
                    </span>
                  </div>

                  {downstreamDeps.length === 0 ? (
                    <div className="text-[var(--color-text-secondary)] italic text-[11px]">
                      No downstream infrastructure dependencies recorded.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {downstreamDeps.map((dep) => (
                        <button
                          type="button"
                          key={dep.id}
                          onClick={() => {
                            onSelectCi(dep);
                            onClose();
                          }}
                          className="ui-interactive w-full text-left p-2 rounded-lg flex items-center justify-between cursor-pointer"
                        >
                          <div className="truncate pr-2">
                            <div className="font-medium text-[var(--color-text-primary)] text-[11px] truncate">
                              {dep.name}
                            </div>
                            <div className="text-[10px] text-[var(--color-text-secondary)]">
                              Tier {dep.tier} • {dep.ciClass || dep.category}
                            </div>
                          </div>
                          <span className="text-[10px] font-mono text-[var(--color-text-secondary)] uppercase shrink-0">
                            {dep.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Deterministic ITIL / CSDM Recommended Actions */}
              <div className="ui-surface rounded-xl p-4">
                <div className="text-xs font-semibold mb-2.5 flex items-center gap-1.5 text-[var(--color-action-primary)]">
                  <CheckCircle className="w-3.5 h-3.5" />
                  ITIL &amp; CSDM Action Plan
                </div>

                {recommendedActions.length === 0 ? (
                  <div className="text-[var(--color-text-secondary)] italic text-[11px]">
                    No active incident, change, or governance remediation flags on this dependency path.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {recommendedActions.map((action, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[11px] text-[var(--color-text-primary)]"
                      >
                        <span className="w-4 h-4 rounded-full bg-[var(--color-info-bg)] text-[var(--color-info-text)] flex items-center justify-center text-[10px] font-mono font-bold shrink-0">
                          {i + 1}
                        </span>
                        <span>{action}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
