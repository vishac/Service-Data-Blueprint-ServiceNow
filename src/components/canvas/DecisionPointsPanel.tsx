import React, { useState, useMemo } from 'react';
import { ConfigurationItem, CiRelationship } from '../../types/csdm';
import {
  ShieldAlert,
  ShieldCheck,
  Server,
  RotateCcw,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  AlertTriangle,
} from 'lucide-react';

interface DecisionPointsPanelProps {
  businessApp: ConfigurationItem;
  supportingCis: ConfigurationItem[];
  relationships?: CiRelationship[];
  selectedCi: ConfigurationItem | null;
  onSelectCi: (ci: ConfigurationItem) => void;
  simulatedOutageId: string | null;
  onSimulateOutage: (ciId: string | null) => void;
}

interface DerivedDecisionRisk {
  id: string;
  ciId: string;
  title: string;
  severity: 'critical' | 'high' | 'medium';
  target: string;
  description: string;
  recommendedAction: string;
  score: number;
}

export const DecisionPointsPanel: React.FC<DecisionPointsPanelProps> = ({
  businessApp,
  supportingCis,
  relationships = [],
  selectedCi,
  onSelectCi,
  simulatedOutageId,
  onSimulateOutage,
}) => {
  const [activeTab, setActiveTab] = useState<'decision_points' | 'resource_visibility' | 'what_if'>(
    'decision_points',
  );
  const [isExpanded, setIsExpanded] = useState(true);
  const [acknowledgedRisks, setAcknowledgedRisks] = useState<Set<string>>(new Set());

  const scopeCis = useMemo(
    () => [businessApp, ...supportingCis],
    [businessApp, supportingCis],
  );

  const risks = useMemo<DerivedDecisionRisk[]>(() => {
    const out: DerivedDecisionRisk[] = [];
    const upstreamCount = new Map<string, number>();
    for (const rel of relationships) {
      upstreamCount.set(rel.targetId, (upstreamCount.get(rel.targetId) || 0) + 1);
    }

    const highFanIn = scopeCis
      .map((ci) => ({ ci, count: upstreamCount.get(ci.id) || 0 }))
      .filter((x) => x.count >= 3)
      .sort((a, b) => b.count - a.count);

    if (highFanIn.length > 0) {
      const top = highFanIn[0];
      out.push({
        id: `risk-fanin-${top.ci.id}`,
        ciId: top.ci.id,
        title: 'High-Dependency Concentration CI',
        severity: top.count >= 5 ? 'critical' : 'high',
        target: `${top.ci.name} (${top.ci.ciClass || top.ci.category})`,
        description: `${top.count} upstream CIs depend directly on ${top.ci.name} in cmdb_rel_ci.`,
        recommendedAction:
          'Verify cluster redundancy or failover pairing for this shared dependency.',
        score: Math.min(95, 55 + top.count * 6),
      });
    }

    const missingOwnership = scopeCis.filter((c) => !c.owner || !c.supportGroup);
    if (missingOwnership.length > 0) {
      out.push({
        id: `risk-ownership-${businessApp.id}`,
        ciId: missingOwnership[0].id,
        title: 'Incomplete CI Ownership / Support Group',
        severity: 'high',
        target: `${missingOwnership.length} of ${scopeCis.length} CIs in scope`,
        description: `${missingOwnership.length} CI(s) lack owned_by or support_group in ServiceNow, preventing automated incident assignment.`,
        recommendedAction:
          'Populate owned_by and support_group via CMDB Data Manager certification.',
        score: Math.min(90, Math.round((missingOwnership.length / Math.max(1, scopeCis.length)) * 100)),
      });
    }

    const staleCis = scopeCis.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) > 90);
    const undiscCis = scopeCis.filter((c) => !c.discoverySource);
    if (staleCis.length > 0) {
      out.push({
        id: `risk-stale-${businessApp.id}`,
        ciId: staleCis[0].id,
        title: 'Stale Configuration Items (> 90 Days)',
        severity: 'medium',
        target: `${staleCis.length} stale CI(s)`,
        description: `${staleCis.length} CI(s) in this dependency scope have not been updated in ServiceNow within 90 days.`,
        recommendedAction: 'Trigger Discovery / Service Graph Connector refresh on affected CI classes.',
        score: Math.min(85, 45 + staleCis.length * 5),
      });
    } else if (undiscCis.length > 0) {
      out.push({
        id: `risk-disc-${businessApp.id}`,
        ciId: undiscCis[0].id,
        title: 'Missing Discovery Source Attribution',
        severity: 'medium',
        target: `${undiscCis.length} of ${scopeCis.length} CIs`,
        description: `${undiscCis.length} CI(s) have an empty discovery_source field, reducing IRE reconciliation traceability.`,
        recommendedAction: 'Associate records with an authoritative ServiceNow Discovery or Service Graph source.',
        score: 60,
      });
    }

    return out;
  }, [scopeCis, relationships, businessApp.id]);

  const simulatedImpact = useMemo(() => {
    if (!simulatedOutageId) return null;
    const target = scopeCis.find((c) => c.id === simulatedOutageId);
    if (!target) return null;

    const impacted = new Set<string>();
    const queue = [target.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const rel of relationships) {
        if (rel.targetId === curr && rel.sourceId !== target.id && !impacted.has(rel.sourceId)) {
          impacted.add(rel.sourceId);
          queue.push(rel.sourceId);
        }
      }
    }
    const impactedCis = scopeCis.filter((c) => impacted.has(c.id));
    const impactedServices = impactedCis.filter((c) => c.tier <= 3);
    return { target, impactedCis, impactedServices };
  }, [simulatedOutageId, scopeCis, relationships]);

  const topCandidateCis = useMemo(() => {
    const deg = new Map<string, number>();
    for (const r of relationships) {
      deg.set(r.targetId, (deg.get(r.targetId) || 0) + 1);
    }
    return [...scopeCis]
      .sort((a, b) => (deg.get(b.id) || 0) - (deg.get(a.id) || 0))
      .slice(0, 6);
  }, [scopeCis, relationships]);

  const ownershipCompletePct = useMemo(() => {
    if (scopeCis.length === 0) return 0;
    const complete = scopeCis.filter((c) => Boolean(c.owner && c.discoverySource)).length;
    return Math.round((complete / scopeCis.length) * 100);
  }, [scopeCis]);

  const activeRiskCount = risks.filter((r) => !acknowledgedRisks.has(r.id)).length;

  return (
    <div className="ui-surface w-full rounded-2xl overflow-hidden">
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface-raised)]">
        <div className="flex items-center gap-3">
          <div className="p-1.5 rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-amber-500/30">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-xs md:text-sm font-semibold text-[var(--color-text-primary)] tracking-tight">
                CMDB Decision Points &amp; Resource Visibility
              </h4>
              <span className="text-[10px] font-mono font-bold bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-amber-500/35 px-2 py-0.2 rounded-full tabular-nums">
                {activeRiskCount} Findings
              </span>
            </div>
            <p className="text-[11px] text-[var(--color-text-secondary)]">
              Live dependency, ownership and discovery analysis for {businessApp.name}
            </p>
          </div>
        </div>

        {/* Tab Switcher & Collapse Toggle */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-1 text-xs font-medium gap-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('decision_points');
                setIsExpanded(true);
              }}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                activeTab === 'decision_points'
                  ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-amber-500/40 font-semibold'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              Decision Points ({activeRiskCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('what_if');
                setIsExpanded(true);
              }}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                activeTab === 'what_if'
                  ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-red-500/40 font-semibold'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              What-If Blast {simulatedOutageId && '●'}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('resource_visibility');
                setIsExpanded(true);
              }}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                activeTab === 'resource_visibility'
                  ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-border-strong)] font-semibold'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              Resource Visibility ({supportingCis.length} CIs)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
            title={isExpanded ? 'Collapse Panel' : 'Expand Panel'}
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Panel Content */}
      {isExpanded && (
        <div className="p-4 bg-[var(--color-bg-canvas)]">
          {/* TAB 1: DECISION POINTS */}
          {activeTab === 'decision_points' && (
            <div>
              {risks.length === 0 ? (
                <div className="p-4 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 text-[var(--color-success-text)] text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    No high-risk CMDB dependency or governance gaps detected in {businessApp.name}&apos;s current scope.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {risks.map((risk) => {
                    const isAck = acknowledgedRisks.has(risk.id);
                    return (
                      <div
                        key={risk.id}
                        className={`ui-surface p-3.5 rounded-xl flex flex-col justify-between ${
                          isAck
                            ? '!border-[var(--color-action-primary)]/50 opacity-85'
                            : risk.severity === 'critical'
                              ? '!border-red-500/50'
                              : '!border-amber-500/50'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="flex items-center gap-1.5">
                              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span className="font-semibold text-[var(--color-text-primary)] text-xs leading-snug">
                                {risk.title}
                              </span>
                            </div>
                            <span
                              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase shrink-0 tabular-nums ${
                                isAck
                                  ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                                  : risk.severity === 'critical'
                                    ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                    : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                              }`}
                            >
                              {isAck ? 'Reviewed' : `Risk: ${risk.score}/100`}
                            </span>
                          </div>

                          <div className="text-[11px] font-mono text-[var(--color-text-secondary)] mb-2">
                            Target: <strong className="text-[var(--color-text-primary)]">{risk.target}</strong>
                          </div>

                          <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed mb-3">
                            {risk.description}
                          </p>
                        </div>

                        <div className="pt-2.5 border-t border-[var(--color-border-default)] space-y-2">
                          <p className="text-[11px] text-[#0a76db] dark:text-[#6fb5f7] font-mono bg-[var(--color-bg-subtle)] p-2 rounded border border-[var(--color-border-default)]">
                            {risk.recommendedAction}
                          </p>

                          {!isAck ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAcknowledgedRisks((prev) => new Set([...prev, risk.id]))
                              }
                              className="ui-btn-primary w-full py-1.5 px-2.5 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Mark Action Reviewed</span>
                            </button>
                          ) : (
                            <div className="w-full py-1.5 px-2 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)] text-xs font-semibold flex items-center justify-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Reviewed</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: WHAT-IF BLAST RADIUS SIMULATION */}
          {activeTab === 'what_if' && (
            <div className="space-y-3">
              <div className="ui-surface p-3 rounded-xl flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h5 className="text-xs font-semibold text-[var(--color-text-primary)] mb-0.5">
                    Interactive What-If Failure Simulator
                  </h5>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Select any live CI in {businessApp.name}&apos;s graph to trace upstream{' '}
                    <code className="text-[#0a76db] dark:text-[#6fb5f7]">cmdb_rel_ci</code> impact.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {topCandidateCis.map((ci) => {
                    const active = simulatedOutageId === ci.id;
                    return (
                      <button
                        key={ci.id}
                        type="button"
                        onClick={() => onSimulateOutage(active ? null : ci.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                          active
                            ? 'bg-red-600 text-white shadow ring-2 ring-red-400'
                            : 'ui-btn-secondary'
                        }`}
                      >
                        <Server className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        <span className="truncate max-w-[140px]">{ci.name}</span>
                      </button>
                    );
                  })}

                  {simulatedOutageId && (
                    <button
                      type="button"
                      onClick={() => onSimulateOutage(null)}
                      className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              {simulatedImpact ? (
                <div className="p-3.5 bg-[var(--color-danger-bg)] border border-red-500/50 rounded-xl grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-mono text-[var(--color-danger-text)] font-bold block mb-1">
                      Simulated Failed CI
                    </span>
                    <span className="text-sm font-bold text-[var(--color-text-primary)]">
                      {simulatedImpact.target.name}
                    </span>
                    <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                      Class: {simulatedImpact.target.ciClass || simulatedImpact.target.category} • Criticality:{' '}
                      {simulatedImpact.target.criticality.replace(/_/g, ' ')}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-mono text-[var(--color-text-secondary)] block mb-1">
                      Upstream Impacted CIs (cmdb_rel_ci)
                    </span>
                    <span className="text-sm font-bold font-mono text-[var(--color-text-primary)] tabular-nums">
                      {simulatedImpact.impactedCis.length} CIs
                    </span>
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-0.5 font-medium">
                      Includes {simulatedImpact.impactedServices.length} Tier 1–3 Service / App CI(s)
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-mono text-[var(--color-text-secondary)] block mb-1">
                      Support Escalation
                    </span>
                    <span className="text-[11px] text-[#0a76db] dark:text-[#6fb5f7] font-semibold leading-tight block">
                      Support Group: {simulatedImpact.target.supportGroup || 'Unassigned in CMDB'}
                    </span>
                    <span className="text-[10px] text-[var(--color-text-secondary)] block mt-0.5">
                      Owner: {simulatedImpact.target.owner || 'Unassigned in CMDB'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="py-4 text-center text-xs text-[var(--color-text-secondary)] bg-[var(--color-bg-surface)] rounded-xl border border-[var(--color-border-default)] flex items-center justify-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-[var(--color-text-disabled)]" />
                  <span>Select a CI above to calculate real upstream dependency blast radius.</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: RESOURCE VISIBILITY MATRIX (Sticky Header + Pinned Left Column) */}
          {activeTab === 'resource_visibility' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)] pb-1 border-b border-[var(--color-border-default)]">
                <span>
                  Showing all <strong className="text-[var(--color-text-primary)]">{supportingCis.length}</strong>{' '}
                  supporting infrastructure CIs for {businessApp.name}
                </span>
                <span className="font-mono text-[11px] text-[#0a76db] dark:text-[#6fb5f7] font-semibold tabular-nums">
                  Owner &amp; Discovery Attestation: {ownershipCompletePct}%
                </span>
              </div>

              <div className="ui-surface ui-table-scroll max-h-60 rounded-xl">
                <table className="ui-table text-left text-xs text-[var(--color-text-primary)]">
                  <thead className="text-[10px] font-mono uppercase tracking-wider">
                    <tr>
                      <th className="is-pinned-left">CI Name</th>
                      <th>Class</th>
                      <th>IP Address</th>
                      <th>Discovery Source</th>
                      <th>Owner</th>
                      <th>Environment</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono text-[11px]">
                    {supportingCis.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center text-[var(--color-text-secondary)] font-sans">
                          No supporting CIs linked to {businessApp.name} in cmdb_rel_ci.
                        </td>
                      </tr>
                    ) : (
                      supportingCis.map((ci) => {
                        const isSelected = selectedCi?.id === ci.id;
                        return (
                          <tr
                            key={ci.id}
                            onClick={() => onSelectCi(ci)}
                            className={`cursor-pointer transition ${
                              isSelected ? 'bg-[var(--color-info-bg)] font-semibold' : ''
                            }`}
                          >
                            <td className="is-pinned-left font-sans font-medium text-[var(--color-text-primary)]">
                              {ci.name}
                            </td>
                            <td className="text-[var(--color-text-secondary)] text-[10px]">
                              {ci.ciClass || ci.category}
                            </td>
                            <td className="text-[var(--color-text-secondary)]">
                              {ci.ipAddress || '-'}
                            </td>
                            <td className="text-[#0a76db] dark:text-[#6fb5f7]">
                              {ci.discoverySource || '-'}
                            </td>
                            <td className="text-[var(--color-text-primary)] font-sans">
                              {ci.owner || 'Unassigned'}
                            </td>
                            <td className="text-[var(--color-text-secondary)] uppercase">
                              {ci.environment}
                            </td>
                            <td>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold ${
                                  ci.status === 'critical'
                                    ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                    : ci.status === 'degraded'
                                      ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                                      : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                                }`}
                              >
                                {ci.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
