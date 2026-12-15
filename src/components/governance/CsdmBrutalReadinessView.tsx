import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  GitBranch,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
  ServiceNowDependencyScanResult,
} from '../../types/csdm';
import { CustomerTableExceptionRecord } from '../../types/enterprise';
import { analyzeCsdm4To5Migration } from '../../services/csdmMigrationAnalyzer';
import {
  scanServiceNowDependencies,
  fetchGovernanceReviewDecisionsApi,
  saveGovernanceReviewDecisionApi,
} from '../../services/api';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import type { SafeServiceNowInstance } from '../../services/platformApi';

interface CsdmBrutalReadinessViewProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  canConfigureServiceNow?: boolean;
  connectingPdi?: boolean;
  dedupTasks?: DeDuplicationTask[];
  healthIssues?: HealthIssueItem[];
  tableExceptions?: CustomerTableExceptionRecord[];
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

type ReadinessSubTab =
  | 'drift_glossary'
  | 'review_queue'
  | 'overlap_usecase'
  | 'dependency_scan'
  | 'completed_backlog';

type ReviewDecision = 'pending' | 'approved' | 'rejected';

export const CsdmBrutalReadinessView: React.FC<CsdmBrutalReadinessViewProps> = ({
  cis,
  relationships,
  operationalData = {
    incidents: [],
    changes: [],
    problems: [],
    alerts: [],
    discoveryStatuses: [],
    assets: [],
    softwareInstalls: [],
    licenses: [],
    relTypes: [],
    knowledgeArticles: [],
    locations: [],
    subscribers: [],
  },
  pdiConfig,
  activeInstance = null,
  canConfigureServiceNow = false,
  connectingPdi = false,
  dedupTasks = [],
  healthIssues = [],
  tableExceptions = [],
  onTestOrConnect,
  onOpenAdminServiceNow,
}) => {
  const [subTab, setSubTab] = useState<ReadinessSubTab>('drift_glossary');
  const [semanticDecisions, setSemanticDecisions] = useState<Record<string, ReviewDecision>>({});
  const [ownerDecisions, setOwnerDecisions] = useState<Record<string, ReviewDecision>>({});
  const [baDecisions, setBaDecisions] = useState<Record<string, ReviewDecision>>({});
  const [backlogFilter, setBacklogFilter] = useState<'all' | 'completed' | 'human_gate' | 'backlog'>('all');
  const [backlogSearch, setBacklogSearch] = useState('');

  useEffect(() => {
    fetchGovernanceReviewDecisionsApi().then((res) => {
      if (!res.success || !Array.isArray(res.decisions)) return;
      const sem: Record<string, ReviewDecision> = {};
      const own: Record<string, ReviewDecision> = {};
      const ba: Record<string, ReviewDecision> = {};
      for (const d of res.decisions) {
        if (d.queueType === 'semantic') sem[d.ciId] = d.decision;
        else if (d.queueType === 'ownership') own[d.ciId] = d.decision;
        else if (d.queueType === 'ba_rationalization') ba[d.ciId] = d.decision;
      }
      setSemanticDecisions(sem);
      setOwnerDecisions(own);
      setBaDecisions(ba);
    });
  }, []);

  const persistReviewDecision = async (params: {
    queueType: 'ownership' | 'semantic' | 'ba_rationalization';
    ciId: string;
    ciName: string;
    decision: 'approved' | 'rejected';
    proposedValue: string;
  }) => {
    if (params.queueType === 'ownership') {
      setOwnerDecisions((prev) => ({ ...prev, [params.ciId]: params.decision }));
    } else if (params.queueType === 'semantic') {
      setSemanticDecisions((prev) => ({ ...prev, [params.ciId]: params.decision }));
    } else {
      setBaDecisions((prev) => ({ ...prev, [params.ciId]: params.decision }));
    }
    try {
      await saveGovernanceReviewDecisionApi({
        itemKey: `${params.queueType}:${params.ciId}`,
        ...params,
      });
    } catch {
      // keep local state if persistence call fails
    }
  };

  const [scanningDeps, setScanningDeps] = useState(false);
  const [depScanResult, setDepScanResult] = useState<ServiceNowDependencyScanResult | null>(null);
  const [depScanError, setDepScanError] = useState<string | null>(null);

  const analysis = useMemo(
    () =>
      analyzeCsdm4To5Migration({
        cis,
        relationships,
        operationalData,
        pdiConfig,
        dedupTasks,
        healthIssues,
        tableExceptions,
      }),
    [cis, relationships, operationalData, pdiConfig, dedupTasks, healthIssues, tableExceptions],
  );

  const handleRunDependencyScan = async () => {
    setScanningDeps(true);
    setDepScanError(null);
    try {
      const res = await scanServiceNowDependencies();
      if (res.success && res.scan) {
        setDepScanResult(res.scan);
      } else {
        setDepScanError(res.message || 'Dependency scan could not be completed.');
      }
    } catch (err: any) {
      setDepScanError(err?.message || 'Network error probing ServiceNow dependency tables.');
    } finally {
      setScanningDeps(false);
    }
  };

  const completedCount = analysis.capabilityBacklogMatrix.filter((i) => i.status === 'completed').length;
  const humanGateCount = analysis.capabilityBacklogMatrix.filter((i) => i.status === 'human_gate').length;
  const backlogCount = analysis.capabilityBacklogMatrix.filter((i) => i.status === 'backlog').length;

  const filteredBacklog = useMemo(() => {
    const q = backlogSearch.trim().toLowerCase();
    return analysis.capabilityBacklogMatrix.filter((item) => {
      if (backlogFilter !== 'all' && item.status !== backlogFilter) return false;
      if (q) {
        return (
          item.topic.toLowerCase().includes(q) ||
          item.details.toLowerCase().includes(q) ||
          item.whereInApp.toLowerCase().includes(q) ||
          item.ownerOrBlocker.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [analysis.capabilityBacklogMatrix, backlogFilter, backlogSearch]);

  const approvedSemanticCount = Object.values(semanticDecisions).filter((v) => v === 'approved').length;
  const approvedOwnerCount = Object.values(ownerDecisions).filter((v) => v === 'approved').length;

  return (
    <div className="space-y-5 text-xs">
      {/* Summary Header & Metric Strip */}
      <div className="ui-surface rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--color-border-default)] pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--color-link)] font-semibold">
              <span>CSDM 4→5 Migration Workbench</span>
              <span aria-hidden="true">·</span>
              <span>Release: {analysis.releaseFamily}</span>
              <span aria-hidden="true">·</span>
              <span>Human-in-the-Loop Guardrails Active</span>
            </div>
            <h2 className="text-base font-bold text-[var(--color-text-primary)] mt-1">
              Paper-vs-Product Drift, Semantic Classifier, Ownership Inference &amp; Backlog Register
            </h2>
            <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
              Grounded strictly in live PDI records ({cis.length} CIs, {relationships.length} edges). AI and heuristics propose candidates with evidence; named humans approve every boundary, owner and PI 2.0 step.
            </p>
          </div>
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

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
          <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="text-[11px] text-[var(--color-text-secondary)]">PI 2.0 Lifecycle Guardrail</div>
            <div
              className={`text-sm font-bold font-mono mt-1 ${
                analysis.postXanaduLifecycleCutoff
                  ? 'text-[var(--color-danger-text)]'
                  : 'text-[var(--color-warning-text)]'
              }`}
            >
              {analysis.postXanaduLifecycleCutoff ? 'Post-Xanadu Sync Cutoff' : analysis.releaseFamily}
            </div>
            <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">
              {analysis.driftItems.filter((d) => d.severity !== 'info').length} active paper/product warnings
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="text-[11px] text-[var(--color-text-secondary)]">Semantic &amp; Owner Queue</div>
            <div className="text-sm font-bold font-mono text-[var(--color-text-primary)] mt-1">
              {analysis.semanticCandidates.length} Relabel · {analysis.ownershipCandidates.length} Unowned
            </div>
            <div className="text-[10px] text-[var(--color-link)] mt-1">
              {approvedSemanticCount + approvedOwnerCount} human-confirmed in session
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="text-[11px] text-[var(--color-text-secondary)]">Multi-Source Overlap Classes</div>
            <div className="text-sm font-bold font-mono text-[var(--color-text-primary)] mt-1">
              {analysis.multiSourceOverlaps.filter((m) => m.sources.length > 1).length} Classes
            </div>
            <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">
              {analysis.multiSourceOverlaps.reduce((acc, r) => acc + r.duplicateNameCollisions, 0)} cross-source collisions
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="text-[11px] text-[var(--color-text-secondary)]">Brutal Topics Coverage</div>
            <div className="text-sm font-bold font-mono text-[var(--color-action-primary)] mt-1">
              {completedCount + humanGateCount} Solved · {backlogCount} Backlog
            </div>
            <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">
              {completedCount} automated · {humanGateCount} human-gated
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Navigation Buttons */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-1.5">
        {(
          [
            { id: 'drift_glossary', label: 'Paper vs. Product Drift & Glossary', icon: <ShieldAlert className="w-3.5 h-3.5" /> },
            {
              id: 'review_queue',
              label: `Human Review Queue (${analysis.semanticCandidates.length + analysis.ownershipCandidates.length})`,
              icon: <UserCheck className="w-3.5 h-3.5" />,
            },
            { id: 'overlap_usecase', label: 'Source Overlap & Use-Case Telemetry', icon: <Layers className="w-3.5 h-3.5" /> },
            { id: 'dependency_scan', label: 'Script & Flow Dependency Scan', icon: <Code2 className="w-3.5 h-3.5" /> },
            {
              id: 'completed_backlog',
              label: `Completed vs. Backlog (${analysis.capabilityBacklogMatrix.length})`,
              icon: <GitBranch className="w-3.5 h-3.5" />,
            },
          ] as { id: ReadinessSubTab; label: string; icon: React.ReactNode }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              subTab === tab.id
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: PAPER VS PRODUCT DRIFT & GLOSSARY */}
      {subTab === 'drift_glossary' && (
        <div className="space-y-5">
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex items-center justify-between">
              <span className="font-bold text-xs text-[var(--color-text-primary)]">
                CSDM 4→5 Paper vs. Live Product Drift Register (B1–B4, B6, B8, B10, U1–U3, U10)
              </span>
              <span className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                Release Context: {analysis.releaseFamily}
              </span>
            </div>
            <div className="divide-y divide-[var(--color-border-default)]">
              {analysis.driftItems.map((item) => (
                <div key={item.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[var(--color-text-primary)]">
                      <span className="font-mono text-[11px] text-[var(--color-link)]">{item.topicRef}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.area}</span>
                    </div>
                    <span
                      className={`font-mono text-[10px] font-bold uppercase ${
                        item.severity === 'critical'
                          ? 'text-[var(--color-danger-text)]'
                          : item.severity === 'warning'
                            ? 'text-[var(--color-warning-text)]'
                            : 'text-[var(--color-success-text)]'
                      }`}
                    >
                      {item.severity === 'critical'
                        ? 'Critical Guardrail'
                        : item.severity === 'warning'
                          ? 'Drift Caution'
                          : 'Aligned'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                    <div>
                      <div className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)]">CSDM 4</div>
                      <div className="text-[var(--color-text-primary)] font-medium mt-0.5">{item.csdm4Label}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)]">CSDM 5 Paper</div>
                      <div className="text-[var(--color-link)] font-medium mt-0.5">{item.csdm5PaperLabel}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)]">Product Reality</div>
                      <div className="text-[var(--color-text-primary)] mt-0.5">{item.instanceReality}</div>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--color-text-secondary)] pt-1 border-t border-[var(--color-border-default)]">
                    Live Observation: {item.liveObservation}
                  </div>
                  <div className="text-[11px] text-[var(--color-success-text)] font-medium">
                    Guardrail: {item.guardrailAction}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)]">
              <span className="font-bold text-xs text-[var(--color-text-primary)]">
                Grounded CSDM 4 ↔ CSDM 5 Vocabulary &amp; Table Continuity Matrix (B11 / U12)
              </span>
            </div>
            <div className="ui-table-scroll">
              <table className="ui-table text-left text-[11px]">
                <thead>
                  <tr className="text-[10px] font-mono uppercase">
                    <th className="is-pinned-left">CSDM 4 Term</th>
                    <th>CSDM 5 Term</th>
                    <th>ServiceNow Table</th>
                    <th className="text-right">Live PDI Rows</th>
                    <th>Operational Guidance</th>
                  </tr>
                </thead>
                    <tbody className="tabular-nums">
                  {analysis.glossaryMappings.map((row) => (
                    <tr key={row.tableName + row.csdm4Term}>
                      <td className="is-pinned-left font-semibold text-[var(--color-text-primary)]">{row.csdm4Term}</td>
                      <td className="font-semibold text-[var(--color-link)]">{row.csdm5Term}</td>
                      <td className="font-mono text-[var(--color-text-secondary)]">{row.tableName}</td>
                      <td className="text-right font-mono font-bold">
                        {row.liveRowCount === null ? row.tableReachability.replace(/_/g, ' ') : row.liveRowCount.toLocaleString()}
                      </td>
                      <td className="text-[var(--color-text-secondary)]">{row.semanticNote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* B2: Life Cycle Stage/Status Mapping Simulator */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  B2 · Life Cycle Stage/Status Translator &amp; Sync Collision Simulator
                </span>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                  Evaluates live CIs against {analysis.lifeCycleSimulation.mappingRulesCount} ServiceNow{' '}
                  <code className="text-[var(--color-link)]">life_cycle_mapping</code> rules. Instance-wide:{' '}
                  {analysis.lifeCycleSimulation.populatedCount.toLocaleString()} populated ·{' '}
                  {analysis.lifeCycleSimulation.emptyCount.toLocaleString()} empty.
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                <span className="text-[var(--color-success-text)] font-bold">
                  {analysis.lifeCycleSimulation.readyToMapCount} ready to map
                </span>
                <span className="text-[var(--color-danger-text)] font-bold">
                  {analysis.lifeCycleSimulation.collisionRiskCount} collision risks
                </span>
              </div>
            </div>
            {analysis.lifeCycleSimulation.items.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                Sync PDI CIs to simulate Life Cycle Stage/Status mappings.
              </div>
            ) : (
              <div className="ui-table-scroll">
                <table className="ui-table text-left text-[11px]">
                  <thead>
                    <tr className="text-[10px] font-mono uppercase">
                      <th className="is-pinned-left">CI Name</th>
                      <th>Class</th>
                      <th>Legacy Status</th>
                      <th>Current Life Cycle</th>
                      <th>Simulated Life Cycle</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.lifeCycleSimulation.items.slice(0, 35).map((item) => (
                      <tr key={item.ciId}>
                        <td className="is-pinned-left font-semibold text-[var(--color-text-primary)]">{item.ciName}</td>
                        <td className="font-mono text-[var(--color-text-secondary)]">{item.ciClass}</td>
                        <td className="font-mono text-[var(--color-text-secondary)]">
                          {item.operationalStatus} / {item.installStatus}
                        </td>
                        <td className="font-mono text-[var(--color-text-primary)]">
                          {item.currentLifeCycleStage} · {item.currentLifeCycleStatus}
                        </td>
                        <td className="font-mono text-[var(--color-link)]">
                          {item.proposedLifeCycleStage} · {item.proposedLifeCycleStatus}
                        </td>
                        <td className="font-mono font-bold">
                          <span
                            className={
                              item.simulationState === 'collision_risk'
                                ? 'text-[var(--color-danger-text)]'
                                : item.simulationState === 'ready_to_map'
                                  ? 'text-[var(--color-success-text)]'
                                  : 'text-[var(--color-text-secondary)]'
                            }
                          >
                            {item.simulationState.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: HUMAN REVIEW QUEUE (SEMANTIC CLASSIFIER + OWNERSHIP INFERENCE) */}
      {subTab === 'review_queue' && (
        <div className="space-y-5">
          {/* Ownership Inference Queue (A5 / U4) */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  &ldquo;Who Touched It&rdquo; Inferred Ownership Queue ({analysis.ownershipCandidates.length} CIs Missing Owner/Group)
                </span>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                  Derived strictly from live Incidents, Changes, HAM Assets and 1-hop CMDB neighbors. Never auto-assigns owners without named human approval.
                </p>
              </div>
              <span className="font-mono text-[11px] text-[var(--color-link)]">
                {approvedOwnerCount} approved in review
              </span>
            </div>

            {analysis.ownershipCandidates.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                {cis.length === 0
                  ? 'No CIs synced yet. Connect and scan your ServiceNow PDI to infer candidate owners.'
                  : 'All synced CIs already carry both owned_by and support_group values.'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {analysis.ownershipCandidates.slice(0, 40).map((cand) => {
                  const decision = ownerDecisions[cand.ciId] || 'pending';
                  return (
                    <div
                      key={cand.ciId}
                      className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-[var(--color-text-primary)]">{cand.ciName}</span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                            {cand.ciClass} · {cand.confidence} Confidence
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--color-text-secondary)]">
                          Current: Owner={cand.currentOwner} · Support={cand.currentSupportGroup} → Proposed:{' '}
                          <span className="font-semibold text-[var(--color-link)]">{cand.suggestedOwnerOrGroup}</span>
                        </div>
                        <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                          Evidence: {cand.evidenceSources.join(' | ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {decision === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ownership',
                                  ciId: cand.ciId,
                                  ciName: cand.ciName,
                                  decision: 'approved',
                                  proposedValue: cand.suggestedOwnerOrGroup,
                                })
                              }
                              className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ownership',
                                  ciId: cand.ciId,
                                  ciName: cand.ciName,
                                  decision: 'rejected',
                                  proposedValue: cand.suggestedOwnerOrGroup,
                                })
                              }
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[var(--color-danger-text)] flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Reject</span>
                            </button>
                          </>
                        ) : (
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              decision === 'approved'
                                ? 'text-[var(--color-success-text)]'
                                : 'text-[var(--color-danger-text)]'
                            }`}
                          >
                            {decision === 'approved' ? 'Approved (Queued for Steward)' : 'Rejected'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* CSDM 4->5 Semantic Relabeling Classifier (B4, B5, B6) */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  CSDM 4→5 Semantic Relabeling Queue ({analysis.semanticCandidates.length} Services &amp; Business Apps)
                </span>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                  Separates Technology Management Services, Application Services (Event Impact safe), Support Teams and Digital Products with cited graph evidence.
                </p>
              </div>
              <span className="font-mono text-[11px] text-[var(--color-link)]">
                {approvedSemanticCount} confirmed in review
              </span>
            </div>

            {analysis.semanticCandidates.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                No Business Applications, Technical Services, or Application Services synced in current PDI scope.
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {analysis.semanticCandidates.map((cand) => {
                  const decision = semanticDecisions[cand.ciId] || 'pending';
                  return (
                    <div
                      key={cand.ciId}
                      className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-[var(--color-text-primary)]">{cand.ciName}</span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                            {cand.currentClass} · {cand.confidence} Confidence
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--color-link)] font-semibold">
                          Proposed CSDM 5 Role: {cand.proposedCsdm5Type}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                          Evidence: {cand.evidence.join(' · ')}
                        </div>
                        <div className="text-[10px] text-[var(--color-warning-text)]">{cand.guardrailNote}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {decision === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'semantic',
                                  ciId: cand.ciId,
                                  ciName: cand.ciName,
                                  decision: 'approved',
                                  proposedValue: cand.proposedCsdm5Type,
                                })
                              }
                              className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'semantic',
                                  ciId: cand.ciId,
                                  ciName: cand.ciName,
                                  decision: 'rejected',
                                  proposedValue: cand.proposedCsdm5Type,
                                })
                              }
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[var(--color-danger-text)] flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Reject</span>
                            </button>
                          </>
                        ) : (
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              decision === 'approved'
                                ? 'text-[var(--color-success-text)]'
                                : 'text-[var(--color-danger-text)]'
                            }`}
                          >
                            {decision === 'approved' ? 'Confirmed' : 'Rejected'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* A9: Business Application Rationalization Queue */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  A9 · Business Application Rationalization Queue ({analysis.baRationalizationCandidates.length} Candidates)
                </span>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                  Flags similar-name Business Application clusters and unlinked/unowned ghost apps in <code className="text-[var(--color-link)]">cmdb_ci_business_app</code>.
                </p>
              </div>
            </div>
            {analysis.baRationalizationCandidates.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                No Business Application duplicate clusters or ghost apps detected in synced scope.
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {analysis.baRationalizationCandidates.map((ba) => {
                  const decision = baDecisions[ba.id] || 'pending';
                  return (
                    <div key={ba.id} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-[var(--color-text-primary)]">{ba.primaryAppName}</span>
                          <span className="font-mono text-[10px] text-[var(--color-warning-text)] uppercase font-bold">
                            {ba.kind.replace(/_/g, ' ')}
                          </span>
                        </div>
                        {ba.relatedAppNames.length > 0 && (
                          <div className="text-[11px] text-[var(--color-link)]">
                            Related candidates: {ba.relatedAppNames.join(', ')}
                          </div>
                        )}
                        <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                          {ba.evidence.join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {decision === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ba_rationalization',
                                  ciId: ba.id,
                                  ciName: ba.primaryAppName,
                                  decision: 'approved',
                                  proposedValue: ba.kind,
                                })
                              }
                              className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              Flag for EA Review
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ba_rationalization',
                                  ciId: ba.id,
                                  ciName: ba.primaryAppName,
                                  decision: 'rejected',
                                  proposedValue: ba.kind,
                                })
                              }
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              Dismiss
                            </button>
                          </>
                        ) : (
                          <span className="font-mono text-[11px] font-bold text-[var(--color-success-text)]">
                            {decision === 'approved' ? 'Flagged (Persisted)' : 'Dismissed'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SOURCE OVERLAP & USE-CASE TELEMETRY */}
      {subTab === 'overlap_usecase' && (
        <div className="space-y-5">
          {/* A8 / A10 / B8 Live Instance Governance Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 tabular-nums">
            <div className="ui-surface rounded-2xl p-4 space-y-1.5">
              <div className="text-[11px] font-mono uppercase text-[var(--color-link)] font-bold">
                A8 · Manual &amp; Empty Sources
              </div>
              <div className="text-base font-bold font-mono text-[var(--color-text-primary)]">
                {analysis.manualSourceSummary.emptySourceCount.toLocaleString()} Empty ·{' '}
                {analysis.manualSourceSummary.manualEntryCount.toLocaleString()} Manual
              </div>
              <div className="text-[11px] text-[var(--color-text-secondary)]">
                Automated: {analysis.manualSourceSummary.automatedCount.toLocaleString()} /{' '}
                {analysis.manualSourceSummary.totalCisInInstance.toLocaleString()} CIs · Unknown:{' '}
                {analysis.manualSourceSummary.unknownSourceCount.toLocaleString()}
              </div>
            </div>

            <div className="ui-surface rounded-2xl p-4 space-y-1.5">
              <div className="text-[11px] font-mono uppercase text-[var(--color-link)] font-bold">
                A10 · Foundation Referential Audit
              </div>
              <div className="text-base font-bold font-mono text-[var(--color-text-primary)]">
                {analysis.foundationAudit.missingOwnerCount.toLocaleString()} Unowned ·{' '}
                {analysis.foundationAudit.emptySupportGroupsCount} Empty Groups
              </div>
              <div className="text-[11px] text-[var(--color-text-secondary)]">
                Inactive owners: {analysis.foundationAudit.inactiveOwnerCount} · Missing managed_by_group:{' '}
                {analysis.foundationAudit.missingManagedByGroupCount.toLocaleString()}
              </div>
            </div>

            <div className="ui-surface rounded-2xl p-4 space-y-1.5">
              <div className="text-[11px] font-mono uppercase text-[var(--color-link)] font-bold">
                B8 · Business Process Lineage
              </div>
              <div className="text-base font-bold font-mono text-[var(--color-text-primary)]">
                {analysis.businessProcessAudit.processCisCount} Processes ·{' '}
                {analysis.businessProcessAudit.m2mLinksCount} M2M Links
              </div>
              <div className="text-[11px] text-[var(--color-text-secondary)]">
                {analysis.businessProcessAudit.unlinkedProcesses.length} unlinked process CIs ·{' '}
                {analysis.businessProcessAudit.cisWithLegacyFieldCount} legacy field refs
              </div>
            </div>
          </div>

          {/* Multi-Source Precedence Ledger */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)]">
              <span className="font-bold text-xs text-[var(--color-text-primary)]">
                Per-Class Multi-Source Overlap &amp; Data Refresh Precedence Ledger (A4 / A7 / U6)
              </span>
            </div>
            {analysis.multiSourceOverlaps.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                No CIs synced yet. Connect and scan PDI to analyze discovery_source overlap per class.
              </div>
            ) : (
              <div className="ui-table-scroll">
                <table className="ui-table text-left text-[11px]">
                  <thead>
                    <tr className="text-[10px] font-mono uppercase">
                      <th className="is-pinned-left">CI Class</th>
                      <th className="text-right">CIs</th>
                      <th>Observed Discovery Sources</th>
                      <th className="text-right">Name Collisions</th>
                      <th className="text-right">Stale (&gt;90d)</th>
                      <th>Recommended Reconciliation Action</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {analysis.multiSourceOverlaps.map((row) => (
                      <tr key={row.ciClass}>
                        <td className="is-pinned-left font-mono font-bold text-[var(--color-link)]">{row.ciClass}</td>
                        <td className="text-right font-mono font-bold">{row.totalCis}</td>
                        <td className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                          {row.sources.map((s) => `${s.source} (${s.count})`).join(' · ')}
                        </td>
                        <td
                          className={`text-right font-mono font-bold ${
                            row.duplicateNameCollisions > 0
                              ? 'text-[var(--color-danger-text)]'
                              : 'text-[var(--color-text-secondary)]'
                          }`}
                        >
                          {row.duplicateNameCollisions}
                        </td>
                        <td
                          className={`text-right font-mono font-bold ${
                            row.staleCount > 0 ? 'text-[var(--color-warning-text)]' : 'text-[var(--color-text-secondary)]'
                          }`}
                        >
                          {row.staleCount}
                        </td>
                        <td className="text-[var(--color-text-primary)]">{row.recommendedPrecedenceAction}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Use-Case Telemetry Alignment (A12 / U11) */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)]">
              <span className="font-bold text-xs text-[var(--color-text-primary)]">
                Use-Case Operational Touch Telemetry (A12 / U11 — What ITSM, Alerts &amp; KB Actually Touch)
              </span>
            </div>
            {analysis.useCaseTelemetry.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                No CIs synced yet.
              </div>
            ) : (
              <div className="ui-table-scroll">
                <table className="ui-table text-left text-[11px]">
                  <thead>
                    <tr className="text-[10px] font-mono uppercase">
                      <th className="is-pinned-left">CI Class</th>
                      <th className="text-right">CIs</th>
                      <th className="text-right">Owner+Group</th>
                      <th className="text-right">Incidents</th>
                      <th className="text-right">Changes</th>
                      <th className="text-right">Problems</th>
                      <th className="text-right">Alerts</th>
                      <th className="text-right">KB Runbooks</th>
                      <th className="text-right">Touch %</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums font-mono">
                    {analysis.useCaseTelemetry.map((row) => (
                      <tr key={row.ciClass}>
                        <td className="is-pinned-left font-bold text-[var(--color-link)]">{row.ciClass}</td>
                        <td className="text-right">{row.totalCis}</td>
                        <td className="text-right">{row.withOwnerAndGroup}</td>
                        <td className="text-right">{row.incidentsTouching}</td>
                        <td className="text-right">{row.changesTouching}</td>
                        <td className="text-right">{row.problemsTouching}</td>
                        <td className="text-right">{row.alertsTouching}</td>
                        <td className="text-right">{row.kbRunbooksTouching}</td>
                        <td className="text-right font-bold">{row.useCaseCoveragePct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* A9: Business Application Rationalization Queue */}
          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  A9 · Business Application Rationalization Queue ({analysis.baRationalizationCandidates.length} Candidates)
                </span>
                <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                  Flags similar-name Business Application clusters and unlinked/unowned ghost apps in <code className="text-[var(--color-link)]">cmdb_ci_business_app</code>.
                </p>
              </div>
            </div>
            {analysis.baRationalizationCandidates.length === 0 ? (
              <div className="p-6 text-center text-[var(--color-text-secondary)]">
                No Business Application duplicate clusters or ghost apps detected in synced scope.
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {analysis.baRationalizationCandidates.map((ba) => {
                  const decision = baDecisions[ba.id] || 'pending';
                  return (
                    <div key={ba.id} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-[var(--color-text-primary)]">{ba.primaryAppName}</span>
                          <span className="font-mono text-[10px] text-[var(--color-warning-text)] uppercase font-bold">
                            {ba.kind.replace(/_/g, ' ')}
                          </span>
                        </div>
                        {ba.relatedAppNames.length > 0 && (
                          <div className="text-[11px] text-[var(--color-link)]">
                            Related candidates: {ba.relatedAppNames.join(', ')}
                          </div>
                        )}
                        <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                          {ba.evidence.join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {decision === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ba_rationalization',
                                  ciId: ba.id,
                                  ciName: ba.primaryAppName,
                                  decision: 'approved',
                                  proposedValue: ba.kind,
                                })
                              }
                              className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              Flag for EA Review
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                persistReviewDecision({
                                  queueType: 'ba_rationalization',
                                  ciId: ba.id,
                                  ciName: ba.primaryAppName,
                                  decision: 'rejected',
                                  proposedValue: ba.kind,
                                })
                              }
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              Dismiss
                            </button>
                          </>
                        ) : (
                          <span className="font-mono text-[11px] font-bold text-[var(--color-success-text)]">
                            {decision === 'approved' ? 'Flagged (Persisted)' : 'Dismissed'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SERVICENOW SCRIPT, FLOW & REPORT DEPENDENCY SCANNER (B3 / B7) */}
      {subTab === 'dependency_scan' && (
        <div className="ui-surface rounded-2xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--color-border-default)] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                Read-Only ServiceNow Config &amp; Script Dependency Scanner (B3 / B7)
              </h3>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Probes active Business Rules, Script Includes, Flow Designer Flows, Reports and Life Cycle Stage tables for references to Consumes::Consumed by, install_status, operational_status, cmdb_ci_service_technical and business_process.
              </p>
            </div>
            <button
              type="button"
              disabled={scanningDeps}
              onClick={handleRunDependencyScan}
              className="ui-btn-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {scanningDeps ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Probing PDI...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Read-Only Dependency Scan</span>
                </>
              )}
            </button>
          </div>

          {depScanError && (
            <div className="p-3 rounded-xl bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] text-xs font-medium">
              {depScanError}
            </div>
          )}

          {!depScanResult ? (
            <div className="p-6 text-center text-[var(--color-text-secondary)] space-y-1.5">
              <Code2 className="w-6 h-6 mx-auto text-[var(--color-link)]" />
              <div className="font-semibold text-[var(--color-text-primary)]">
                Ready to scan live ServiceNow configuration artifacts
              </div>
              <div>
                Zero modifications are made; if ServiceNow returns HTTP 403 ACL restriction on system script tables, the restriction is reported transparently without fabricating results.
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[11px]">
                <div className="font-bold text-[var(--color-text-primary)]">{depScanResult.summaryNote}</div>
                <div className="font-mono text-[10px] text-[var(--color-text-secondary)] mt-0.5">
                  Scanned at {depScanResult.scannedAt} · Mode: {depScanResult.mode}
                </div>
              </div>

              {depScanResult.tablesProbed.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
                  {depScanResult.tablesProbed.map((tbl) => (
                    <div
                      key={tbl.tableName}
                      className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1"
                    >
                      <div className="font-mono font-bold text-[var(--color-link)]">{tbl.tableName}</div>
                      <div className="text-[11px] font-semibold text-[var(--color-text-primary)]">{tbl.label}</div>
                      <div
                        className={`font-mono text-[10px] font-bold ${
                          tbl.status === 'scanned'
                            ? 'text-[var(--color-success-text)]'
                            : tbl.status === 'acl_restricted'
                              ? 'text-[var(--color-warning-text)]'
                              : 'text-[var(--color-danger-text)]'
                        }`}
                      >
                        {tbl.status === 'scanned'
                          ? `${tbl.matchedCount} matched artifacts`
                          : `${tbl.status.replace(/_/g, ' ')} (${tbl.httpStatus || 'err'})`}
                      </div>
                      {tbl.errorMessage && (
                        <div className="text-[10px] text-[var(--color-text-secondary)]">{tbl.errorMessage}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {depScanResult.lifeCycleTablesCheck.length > 0 && (
                <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-[var(--color-text-secondary)]">
                  <span>Life Cycle Tables:</span>
                  {depScanResult.lifeCycleTablesCheck.map((lc) => (
                    <span key={lc.tableName}>
                      <strong className="text-[var(--color-text-primary)]">{lc.tableName}</strong>: {lc.status} ({lc.recordCount} rows)
                    </span>
                  ))}
                </div>
              )}

              {depScanResult.hits.length > 0 && (
                <div className="ui-table-scroll border border-[var(--color-border-default)] rounded-xl">
                  <table className="ui-table text-left text-[11px]">
                    <thead>
                      <tr className="text-[10px] font-mono uppercase">
                        <th className="is-pinned-left">Artifact Name</th>
                        <th>Source Table</th>
                        <th>Matched Term</th>
                        <th>Target Table / API</th>
                        <th>Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {depScanResult.hits.map((hit) => (
                        <tr key={`${hit.sourceTable}-${hit.sysId}`}>
                          <td className="is-pinned-left font-bold text-[var(--color-text-primary)]">{hit.name}</td>
                          <td className="font-mono text-[var(--color-link)]">{hit.sourceTable}</td>
                          <td className="font-mono text-[var(--color-warning-text)]">{hit.matchedTerm}</td>
                          <td className="font-mono text-[var(--color-text-secondary)]">{hit.tableOrTarget || '—'}</td>
                          <td className="font-mono text-[var(--color-text-secondary)]">{hit.updatedOn || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: COMPLETED VS BACKLOG REGISTER */}
      {subTab === 'completed_backlog' && (
        <div className="ui-surface rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${analysis.capabilityBacklogMatrix.length})` },
                  { id: 'completed', label: `Completed (${completedCount})` },
                  { id: 'human_gate', label: `Human Gate (${humanGateCount})` },
                  { id: 'backlog', label: `Backlog (${backlogCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setBacklogFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition ${
                    backlogFilter === f.id
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                      : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={backlogSearch}
                onChange={(e) => setBacklogSearch(e.target.value)}
                placeholder="Filter brutal topics..."
                className="ui-input w-full rounded-lg pl-8 pr-3 py-1.5 text-[11px]"
              />
            </div>
          </div>

          <div className="divide-y divide-[var(--color-border-default)]">
            {filteredBacklog.map((item) => (
              <div key={item.id} className="p-4 flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono text-[var(--color-text-secondary)]">{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-bold text-[var(--color-text-primary)] text-xs">{item.topic}</span>
                  </div>
                  <p className="text-[11px] text-[var(--color-text-primary)]">{item.details}</p>
                  <div className="text-[11px] font-mono text-[var(--color-link)]">
                    App Location: {item.whereInApp}
                  </div>
                  <div className="text-[11px] text-[var(--color-text-secondary)]">
                    Boundary / Next Action: {item.ownerOrBlocker}
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 ${
                    item.status === 'completed'
                      ? 'text-[var(--color-success-text)]'
                      : item.status === 'human_gate'
                        ? 'text-[var(--color-warning-text)]'
                        : 'text-[var(--color-danger-text)]'
                  }`}
                >
                  {item.status === 'completed' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : item.status === 'human_gate' ? (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {item.status === 'completed'
                      ? 'Completed'
                      : item.status === 'human_gate'
                        ? 'Human Gate'
                        : 'Backlog'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
