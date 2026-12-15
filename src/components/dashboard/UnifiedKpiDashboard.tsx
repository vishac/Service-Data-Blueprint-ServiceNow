import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  BookOpen,
  Calculator,
  Camera,
  CheckCircle2,
  Code2,
  Cpu,
  GitBranch,
  Layers,
  MessageSquareMore,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Workflow,
  Zap,
} from 'lucide-react';
import type { CustomerRecord, EnterpriseUser, ProjectRecord } from '../../types/enterprise';
import { ROLE_LABELS, ROLE_PERMISSIONS_MATRIX } from '../../types/enterprise';
import type {
  AiDebateSessionRecord,
  AiHumanDecisionRecord,
  DiscoveredSchemaRegistryRecord,
  GapFindingRecord,
  KpiTrendPoint,
  PolicyEnforcementLogRecord,
  RemediationWorkflowRecord,
  ScanRunRecord,
  SchemaTelemetryProfileRecord,
} from '../../types/platform';
import type { UnifiedKpiDashboardResult, UnifiedKpiMetric, UnifiedKpiTier } from '../../services/kpiCatalog';
import {
  createRemediationWorkflowFromGap,
  decideRemediationWorkflow,
  enforceInstancePolicies,
  fetchGapFindings,
  fetchInstancePolicyLogs,
  fetchInstanceSchemaRegistry,
  fetchKpiTrends,
  fetchMultiAgentDebates,
  fetchRemediationWorkflows,
  fetchUnifiedKpiDashboard,
  recordHumanDebateDecisionApi,
  runMultiAgentDebateApi,
  scanRegisteredInstance,
  snapshotCurrentKpis,
  testRegisteredInstance,
  type SafeServiceNowInstance,
  type UnifiedKpiApiResponse,
} from '../../services/platformApi';
import { INITIAL_PDI_CONFIG } from '../../data/cmdbGovernanceData';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';

interface UnifiedKpiDashboardProps {
  currentUser: EnterpriseUser;
  customers: CustomerRecord[];
  projects: ProjectRecord[];
  activeProjectId: string | null;
  onOpenTraining?: (sectionId?: string) => void;
  onOpenAdminServiceNow?: () => void;
  onDataChanged?: () => Promise<void> | void;
}

type SubTab = 'kpis' | 'trends' | 'instances' | 'workflows' | 'debate';

const TIER_FILTERS: Array<'ALL' | UnifiedKpiTier> = ['ALL', 'Strategic', 'Tactical', 'Operational', 'Regulatory', 'AI_Signal'];

const STATUS_BADGE: Record<UnifiedKpiMetric['status'], string> = {
  ok: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]',
  watch: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  act: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
  unknown: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)]',
};

export const UnifiedKpiDashboard: React.FC<UnifiedKpiDashboardProps> = ({
  currentUser,
  customers,
  projects,
  activeProjectId,
  onOpenTraining,
  onOpenAdminServiceNow,
  onDataChanged,
}) => {
  const perms = ROLE_PERMISSIONS_MATRIX[currentUser.role];
  const [subTab, setSubTab] = useState<SubTab>('kpis');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [tierFilter, setTierFilter] = useState<'ALL' | UnifiedKpiTier>('ALL');
  const [kindFilter, setKindFilter] = useState<'all' | 'actual' | 'ai_estimated'>('all');
  const [regFilter, setRegFilter] = useState<'ALL' | 'DORA' | 'NIS2' | 'GDPR' | 'EU_AI_ACT'>('ALL');
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const [dashboard, setDashboard] = useState<UnifiedKpiDashboardResult | null>(null);
  const [schemaSummary, setSchemaSummary] = useState<UnifiedKpiApiResponse['schemaSummary'] | null>(null);
  const [policySummary, setPolicySummary] = useState<UnifiedKpiApiResponse['policySummary'] | null>(null);
  const [instances, setInstances] = useState<SafeServiceNowInstance[]>([]);
  const [recentRuns, setRecentRuns] = useState<ScanRunRecord[]>([]);
  const [trends, setTrends] = useState<KpiTrendPoint[]>([]);
  const [gaps, setGaps] = useState<GapFindingRecord[]>([]);
  const [workflows, setWorkflows] = useState<RemediationWorkflowRecord[]>([]);
  const [debates, setDebates] = useState<AiDebateSessionRecord[]>([]);
  const [humanDecisions, setHumanDecisions] = useState<AiHumanDecisionRecord[]>([]);

  const [loading, setLoading] = useState(false);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingInstanceId, setTestingInstanceId] = useState<string | null>(null);
  const [instanceTestResults, setInstanceTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; releaseFamily?: string; totalCis?: number; policyActionsCount?: number; message?: string }>
  >({});

  // Per-instance Schema Registry + Policy Enforcement Inspector
  const [inspectedInstanceId, setInspectedInstanceId] = useState<string | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [enforcingPolicies, setEnforcingPolicies] = useState(false);
  const [discoveredTables, setDiscoveredTables] = useState<DiscoveredSchemaRegistryRecord[]>([]);
  const [telemetryProfiles, setTelemetryProfiles] = useState<SchemaTelemetryProfileRecord[]>([]);
  const [policyLogs, setPolicyLogs] = useState<PolicyEnforcementLogRecord[]>([]);

  // Multi-agent debate topic + oversight rationale
  const [debateTopic, setDebateTopic] = useState('CSDM 4→5→6+ (Brazil) & CMDB Remediation Priority');
  const [decisionNote, setDecisionNote] = useState('');

  const activeProject = useMemo(
    () => (activeProjectId ? projects.find((p) => p.id === activeProjectId) || null : null),
    [activeProjectId, projects],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dashRes, trendRes, gapRes, wfRes, debRes] = await Promise.all([
        fetchUnifiedKpiDashboard({
          projectId: activeProjectId,
          customerId: activeProjectId ? undefined : selectedCustomerId || undefined,
          instanceId: selectedInstanceId || undefined,
        }),
        fetchKpiTrends({
          granularity,
          projectId: activeProjectId,
          customerId: activeProjectId ? undefined : selectedCustomerId || undefined,
          instanceId: selectedInstanceId || undefined,
        }),
        fetchGapFindings({
          projectId: activeProjectId,
          customerId: activeProjectId ? undefined : selectedCustomerId || undefined,
        }),
        fetchRemediationWorkflows(activeProjectId),
        fetchMultiAgentDebates(activeProjectId),
      ]);
      setDashboard(dashRes.dashboard);
      setSchemaSummary(dashRes.schemaSummary || null);
      setPolicySummary(dashRes.policySummary || null);
      setInstances(dashRes.instances || []);
      setRecentRuns(dashRes.recentScanRuns || []);
      setTrends(trendRes.points || []);
      setGaps(gapRes.data || []);
      setWorkflows(wfRes.data || []);
      setDebates(debRes.sessions || []);
      setHumanDecisions(debRes.humanDecisions || []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load unified KPI dashboard.');
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, selectedCustomerId, selectedInstanceId, granularity]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredKpis = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.kpis.filter((k) => {
      if (tierFilter !== 'ALL' && k.tier !== tierFilter) return false;
      if (kindFilter !== 'all' && k.kind !== kindFilter) return false;
      if (regFilter !== 'ALL' && !k.regulatoryTags.includes(regFilter)) return false;
      return true;
    });
  }, [dashboard, tierFilter, kindFilter, regFilter]);

  const handleSnapshotNow = async () => {
    setBusyMsg('Saving KPI & gap snapshot...');
    setErrorMsg(null);
    try {
      const res = await snapshotCurrentKpis({
        projectId: activeProjectId,
        customerId: activeProject?.customerId || selectedCustomerId || undefined,
        instanceId: selectedInstanceId || undefined,
      });
      setBusyMsg(`Snapshot saved (${res.gapsCreated} gap findings logged).`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save KPI snapshot.');
      setBusyMsg(null);
    }
  };

  const handleScanInstance = async (id: string) => {
    setBusyMsg('Mining CMDB, CSDM, Service Mapping, SGC, Users & ITSM...');
    setErrorMsg(null);
    try {
      const res = await scanRegisteredInstance(id);
      setBusyMsg(`Mined instance cleanly: ${res.gapsCreated} gaps logged to PostgreSQL/store.`);
      await loadAll();
      await onDataChanged?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Instance mining failed.');
      setBusyMsg(null);
    }
  };

  const handleTestInstance = async (id: string) => {
    setTestingInstanceId(id);
    setErrorMsg(null);
    try {
      const res = await testRegisteredInstance(id, activeProjectId);
      setInstanceTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: true,
          latencyMs: res.latencyMs,
          releaseFamily: res.releaseFamily,
          totalCis: res.totalCis,
          policyActionsCount: res.policyActionsCount,
        },
      }));
      await loadAll();
      await onDataChanged?.();
    } catch (err: any) {
      setInstanceTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          latencyMs: 0,
          message: err?.message || 'Connection test failed.',
        },
      }));
    } finally {
      setTestingInstanceId(null);
    }
  };

  const handleInspectInstanceGovernance = async (instanceId: string) => {
    setInspectedInstanceId(instanceId);
    setSchemaLoading(true);
    setErrorMsg(null);
    try {
      const [schemaRes, policyRes] = await Promise.all([
        fetchInstanceSchemaRegistry(instanceId),
        fetchInstancePolicyLogs(instanceId),
      ]);
      setDiscoveredTables(schemaRes.tables || []);
      setTelemetryProfiles(schemaRes.profiles || []);
      setPolicyLogs(policyRes.logs || []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load instance schema registry and policy logs.');
    } finally {
      setSchemaLoading(false);
    }
  };

  const handleEnforceInstancePolicies = async (instanceId: string) => {
    setEnforcingPolicies(true);
    setErrorMsg(null);
    try {
      const res = await enforceInstancePolicies(instanceId);
      setPolicyLogs((prev) => [...(res.logs || []), ...prev]);
      setBusyMsg(`Policy enforcement check completed (${res.logs?.length || 0} policies evaluated).`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to run ServiceNow policy enforcement.');
    } finally {
      setEnforcingPolicies(false);
    }
  };

  const handleCreateWorkflow = async (gap: GapFindingRecord, targetSystem: 'in_app_sdlc' | 'servicenow_script') => {
    setBusyMsg(`Generating workflow for ${gap.gapCode}...`);
    setErrorMsg(null);
    try {
      await createRemediationWorkflowFromGap({
        gapId: gap.id,
        projectId: activeProjectId || projects.find((p) => p.customerId === gap.customerId)?.id || null,
        targetSystem,
      });
      setBusyMsg(`Workflow created for ${gap.gapCode} (awaiting human approval).`);
      await loadAll();
      await onDataChanged?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create workflow.');
      setBusyMsg(null);
    }
  };

  const handleRunDebate = async () => {
    setBusyMsg('Spinning 5 specialist agents + Managing Partner Synthesizer...');
    setErrorMsg(null);
    try {
      await runMultiAgentDebateApi({
        projectId: activeProjectId,
        customerId: activeProject?.customerId || selectedCustomerId || undefined,
        instanceId: selectedInstanceId || null,
        topic: debateTopic,
      });
      setBusyMsg('3-round Big-4 debate completed and logged.');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Multi-agent debate failed.');
      setBusyMsg(null);
    }
  };

  const handleDebateDecision = async (debateId: string, decision: 'approved' | 'rejected' | 'modified') => {
    const rationale = decisionNote.trim() || `Confirmed by ${currentUser.fullName} (${ROLE_LABELS[currentUser.role]})`;
    setBusyMsg(`Recording EU AI Act oversight decision (${decision})...`);
    try {
      await recordHumanDebateDecisionApi(debateId, { decision, rationale });
      setDecisionNote('');
      setBusyMsg(`Oversight decision (${decision}) saved.`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to record human decision.');
      setBusyMsg(null);
    }
  };

  const latestDebate = debates[0] || null;
  const corr = dashboard?.miningCorrelations;

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs select-text">
      <div className="ui-page-container space-y-4">
        {/* Header Bar */}
        <section className="ui-surface rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--color-link)] font-semibold">
              <span>{activeProject ? `Project KPIs · ${activeProject.code}` : 'Overall Consolidated KPI Dashboard'}</span>
              <span>·</span>
              <span>RBAC: {ROLE_LABELS[currentUser.role]}</span>
              <span>·</span>
              <span>
                Release:{' '}
                {dashboard?.releaseFamily && dashboard.releaseFamily !== 'Unknown'
                  ? dashboard.releaseFamily
                  : 'Not scanned'}
              </span>
            </div>
            <h1 className="text-base font-bold mt-1 flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[var(--color-action-primary)]" />
              Unified CMDB / CSDM KPIs, Formulas &amp; Multi-Agent Governance
            </h1>
            <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
              Actual KPIs use deterministic formulas; AI signals are confidence-tagged and human-gated.{' '}
              {onOpenTraining && (
                <button
                  type="button"
                  onClick={() => onOpenTraining()}
                  className="text-[var(--color-link)] underline underline-offset-2 font-semibold"
                >
                  Open Learning Area →
                </button>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!activeProjectId && customers.length > 0 && (
              <select
                aria-label="Filter by customer"
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="ui-input rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="">All Authorized Customers</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            {instances.length > 0 && (
              <select
                aria-label="Filter by ServiceNow instance"
                value={selectedInstanceId}
                onChange={(e) => setSelectedInstanceId(e.target.value)}
                className="ui-input rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="">All Instances ({instances.length})</option>
                {instances
                  .filter((inst, idx, arr) => arr.findIndex((x) => x.id === inst.id) === idx)
                  .map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name} ({inst.releaseFamily})
                    </option>
                  ))}
              </select>
            )}
            {perms.canManageCmdbAndPdi && (
              <button
                type="button"
                onClick={handleSnapshotNow}
                className="ui-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
              >
                <Camera className="w-3.5 h-3.5" /> Record KPI Snapshot
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </section>

        {busyMsg && (
          <div className="rounded-lg px-3 py-2 text-xs bg-[var(--color-info-bg)] text-[var(--color-info-text)] flex items-center justify-between">
            <span>{busyMsg}</span>
            <button type="button" onClick={() => setBusyMsg(null)} className="underline font-semibold">
              Dismiss
            </button>
          </div>
        )}
        {errorMsg && (
          <div role="alert" className="rounded-lg px-3 py-2 text-xs bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
            {errorMsg}
          </div>
        )}

        {/* Sub-navigation Tabs */}
        <div role="tablist" className="flex flex-wrap gap-1.5">
          {[
            { id: 'kpis', label: `KPIs & Formulas (${filteredKpis.length})`, icon: <Calculator className="w-3.5 h-3.5" /> },
            { id: 'trends', label: `Trends (${granularity})`, icon: <TrendingUp className="w-3.5 h-3.5" /> },
            { id: 'instances', label: `Multi-Instance (${instances.length})`, icon: <Server className="w-3.5 h-3.5" /> },
            { id: 'workflows', label: `Gap Workflows (${gaps.length}/${workflows.length})`, icon: <Workflow className="w-3.5 h-3.5" /> },
            { id: 'debate', label: `Big-4 Agent Debate (${debates.length})`, icon: <MessageSquareMore className="w-3.5 h-3.5" /> },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id as SubTab)}
              className={`px-3 py-2 rounded-lg font-semibold flex items-center gap-1.5 ${
                subTab === t.id
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                  : 'ui-surface text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: UNIFIED KPI & FORMULA DASHBOARD */}
        {subTab === 'kpis' && dashboard && (
          <div className="space-y-4">
            {/* Governance, Schema Registry & Policy Enforcement Strip */}
            <section className="ui-surface rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--color-success-text)]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>PII Tokenization: usr_&lt;16hex&gt; Active</span>
                </span>
                <span>
                  Schema Registry:{' '}
                  <strong>{schemaSummary?.totalDiscoveredTables ?? 0}</strong> tables (
                  <strong>{schemaSummary?.customTableCount ?? 0}</strong> u_* custom ·{' '}
                  <strong>{schemaSummary?.foundationTableCount ?? 0}</strong> foundation ·{' '}
                  <strong>{schemaSummary?.piiFieldsProtected ?? 0}</strong> PII fields redacted)
                </span>
                <span>
                  Policies Auto-Enabled:{' '}
                  <strong>{policySummary?.enabledOnConnect ?? 0}</strong>/{policySummary?.total ?? 0} checked
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('instances')}
                className="text-[var(--color-link)] hover:underline font-semibold font-sans"
              >
                Inspect Instances &amp; Schema Registry →
              </button>
            </section>

            {/* Joint Mining Summary Strip */}
            {corr && (
              <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
                {[
                  ['MTTR Delta (Linked)', corr.mttrDeltaHours !== null ? `${corr.mttrDeltaHours}h` : 'n/a', 'CI-linked vs unlinked'],
                  ['Change Collisions', String(corr.changeCollisionCount), 'Open changes on impacted CIs'],
                  ['Ghost / Unowned CIs', String(corr.ghostOwnerCiCount), `${corr.inactiveOwnerCount} inactive owners`],
                  ['SGC Flip-Flop Classes', String(corr.sgcFlipFlopClassCount), 'Multi-source collisions'],
                  ['Service Maps -> Infra', `${corr.serviceMapMappedServices}/${corr.serviceMapTotalServices}`, 'End-to-end mapped'],
                  ['Brazil Native AI', `${dashboard.brazilAssessment.nativeCoverageCount}/${dashboard.brazilAssessment.capabilities.length}`, 'Active Otto / SICT modules'],
                ].map(([label, val, sub]) => (
                  <div key={label} className="ui-surface rounded-xl p-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">{label}</div>
                    <div className="text-lg font-bold font-mono mt-0.5 tabular-nums">{val}</div>
                    <div className="text-[10px] text-[var(--color-text-secondary)]">{sub}</div>
                  </div>
                ))}
              </section>
            )}

            {/* KPI Filters */}
            <section className="ui-surface rounded-xl p-3 flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1">
                {TIER_FILTERS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTierFilter(tf)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                      tierFilter === tf
                        ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                        : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]'
                    }`}
                  >
                    {tf.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <select
                aria-label="Filter by calculation kind"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as any)}
                className="ui-input rounded-lg px-2 py-1 text-[11px]"
              >
                <option value="all">Actual + AI Signals</option>
                <option value="actual">Actual Only (Deterministic)</option>
                <option value="ai_estimated">AI Signals Only (Human-Gated)</option>
              </select>
              <select
                aria-label="Filter by regulation"
                value={regFilter}
                onChange={(e) => setRegFilter(e.target.value as any)}
                className="ui-input rounded-lg px-2 py-1 text-[11px]"
              >
                <option value="ALL">All Regulations</option>
                <option value="DORA">DORA</option>
                <option value="NIS2">NIS2</option>
                <option value="GDPR">GDPR</option>
                <option value="EU_AI_ACT">EU AI Act</option>
              </select>
            </section>

            {/* KPI Formula Cards */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredKpis.map((k) => (
                <article key={k.id} className="ui-surface rounded-xl p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                        <span className="font-bold text-[var(--color-link)]">{k.id}</span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)]">{k.tier}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-semibold ${
                            k.kind === 'actual'
                              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                              : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                          }`}
                        >
                          {k.kind === 'actual' ? 'ACTUAL' : `AI SIGNAL (${k.confidence})`}
                        </span>
                        {k.regulatoryTags.map((tag) => (
                          <span key={tag} className="px-1.5 py-0.5 rounded border border-[var(--color-border-default)]">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <h2 className="text-sm font-bold mt-1">{k.name}</h2>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xl font-bold font-mono tabular-nums">
                        {k.value === null ? '—' : `${k.value}${k.unit === '%' ? '%' : k.unit === 'hours' ? 'h' : ''}`}
                      </div>
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${STATUS_BADGE[k.status]}`}>
                        {k.status}
                      </span>
                    </div>
                  </div>

                  {/* Formula & Live Numerator/Denominator */}
                  <div className="rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] p-2.5 space-y-1">
                    <div className="text-[10px] font-semibold text-[var(--color-text-secondary)]">Formula</div>
                    <code className="block text-[11px] font-mono text-[var(--color-text-primary)] break-words">{k.formula}</code>
                    <div className="text-[10px] text-[var(--color-text-secondary)] pt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                      <span>{k.numeratorLabel}: {k.numerator ?? '—'}</span>
                      <span>{k.denominatorLabel}: {k.denominator ?? '—'}</span>
                      <span>Tables: {k.sourceTables.join(', ')}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-text-secondary)]">
                    <span>{k.provenanceNote}</span>
                    <span className="text-[10px] font-mono text-[var(--color-link)]">
                      Brazil Native: {k.serviceNowBrazilEquivalent}
                    </span>
                  </div>
                </article>
              ))}
            </section>

            {/* Brazil Embedded AI Capabilities Matrix */}
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[var(--color-action-primary)]" />
                  ServiceNow Brazil Native AI (Otto &amp; SICT) vs. Our Assurance Layer
                </h2>
                <span className="text-[11px] font-mono text-[var(--color-text-secondary)]">
                  Release: {dashboard.brazilAssessment.profile.family}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {dashboard.brazilAssessment.capabilities.map((cap) => (
                  <div key={cap.id} className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono font-semibold text-[var(--color-link)]">{cap.brand}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] font-mono">
                        {cap.instanceEvidenceStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs font-bold">{cap.name}</div>
                    <p className="text-[11px] text-[var(--color-text-secondary)]">{cap.evidenceNote}</p>
                    <p className="text-[10px] text-[var(--color-text-primary)] pt-1 border-t border-[var(--color-border-default)]">
                      <strong>Our Gap Fill:</strong> {cap.ourDifferentiatedValue}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: DAILY / WEEKLY / MONTHLY TRENDS */}
        {subTab === 'trends' && (
          <section className="ui-surface rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">KPI Trend History (Azure PostgreSQL Rollups)</h2>
                <p className="text-[11px] text-[var(--color-text-secondary)]">
                  Aggregated via <code>kpi_trends_daily</code>, <code>kpi_trends_weekly</code> and <code>kpi_trends_monthly</code>.
                </p>
              </div>
              <div className="flex gap-1.5">
                {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGranularity(g)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                      granularity === g
                        ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                        : 'ui-btn-secondary'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            {trends.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--color-border-strong)] p-6 text-center text-[var(--color-text-secondary)]">
                No KPI snapshots recorded for this scope yet. Click <strong>Record KPI Snapshot</strong> above or scan a registered ServiceNow instance.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="text-left border-b border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
                      <th className="py-2 pr-3">Period ({granularity})</th>
                      <th className="py-2 pr-3">KPI ID</th>
                      <th className="py-2 pr-3">Avg Score</th>
                      <th className="py-2 pr-3">Min / Max</th>
                      <th className="py-2 pr-3">Samples</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trends.slice(0, 60).map((pt) => (
                      <tr key={`${pt.periodStart}-${pt.kpiId}`} className="border-b border-[var(--color-border-default)]/50 font-mono">
                        <td className="py-1.5 pr-3">{pt.periodStart}</td>
                        <td className="py-1.5 pr-3 font-semibold text-[var(--color-link)]">{pt.kpiId}</td>
                        <td className="py-1.5 pr-3 font-bold">{pt.avgScore ?? '—'}</td>
                        <td className="py-1.5 pr-3 text-[var(--color-text-secondary)]">
                          {pt.minScore ?? '—'} / {pt.maxScore ?? '—'}
                        </td>
                        <td className="py-1.5 pr-3">{pt.sampleCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: MULTI-INSTANCE STATUS & INDEPENDENT MINING */}
        {subTab === 'instances' && (
          <div className="space-y-4">
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold">Configured ServiceNow Instances</h2>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Test active connections or connect disconnected instances configured by your System Administrator.
                  </p>
                </div>
                {perms.canConfigureServiceNowInstances && onOpenAdminServiceNow && (
                  <button
                    type="button"
                    onClick={onOpenAdminServiceNow}
                    className="ui-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
                  >
                    Manage in Admin › ServiceNow
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {instances
                  .filter((inst, idx, arr) => arr.findIndex((x) => x.id === inst.id) === idx)
                  .map((inst) => {
                  const testRes = instanceTestResults[inst.id];
                  const isTesting = testingInstanceId === inst.id;
                  return (
                    <div key={inst.id} className="rounded-xl border border-[var(--color-border-default)] p-3.5 flex flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-bold text-sm">{inst.name}</span>
                          <div className="flex items-center gap-1.5">
                            <ServiceNowConnectionBadge
                              pdiConfig={INITIAL_PDI_CONFIG}
                              activeInstance={inst}
                              compact
                              showHost={false}
                              busy={isTesting}
                              onTestConnection={() => void handleTestInstance(inst.id)}
                              onConnect={() => void handleTestInstance(inst.id)}
                            />
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--color-bg-subtle)]">
                              {inst.environmentType.toUpperCase()} · {inst.releaseFamily}
                            </span>
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-[var(--color-link)] mt-1">{inst.instanceHost}</div>
                        <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">
                          GDPR PII Minimization: {inst.gdprPiiMinimization ? 'ON (SHA-256 user hash)' : 'OFF'} · Last scan: {inst.lastScannedAt || 'Never'}
                        </div>
                        {testRes && (
                          <div
                            className={`mt-1.5 text-[10px] font-mono px-2 py-1 rounded ${
                              testRes.ok
                                ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                                : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                            }`}
                          >
                            {testRes.ok
                              ? `Reachable in ${testRes.latencyMs}ms · ${testRes.releaseFamily || 'Unknown'} · ${(testRes.totalCis ?? 0).toLocaleString()} CIs`
                              : testRes.message}
                          </div>
                        )}
                        {!testRes && inst.lastError && inst.status === 'error' && (
                          <div className="mt-1.5 text-[10px] font-mono px-2 py-1 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] truncate">
                            {inst.lastError}
                          </div>
                        )}
                      </div>
                      {perms.canManageCmdbAndPdi && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--color-border-default)]">
                          <button
                            type="button"
                            onClick={() => void handleScanInstance(inst.id)}
                            disabled={!inst.hasStoredCredentials}
                            className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                          >
                            <Play className="w-3 h-3" /> Mine Now
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleInspectInstanceGovernance(inst.id)}
                            className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3 h-3" /> Schema &amp; Policies
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {instances.length === 0 && (
                  <div className="md:col-span-2 rounded-lg border border-dashed border-[var(--color-border-strong)] p-5 text-center text-[var(--color-text-secondary)]">
                    No standalone instances registered yet. System Administrators can configure customer ServiceNow instances in Admin › ServiceNow Setup.
                  </div>
                )}
              </div>

              {recentRuns.length > 0 && (
                <div className="pt-3 border-t border-[var(--color-border-default)]">
                  <h3 className="text-xs font-bold mb-2">Recent Scan Provenance (SHA-256 Evidence Digests)</h3>
                  <div className="space-y-1.5 font-mono text-[10px]">
                    {recentRuns.slice(0, 5).map((r) => (
                      <div key={r.id} className="flex flex-wrap justify-between gap-2 p-2 rounded bg-[var(--color-bg-subtle)]">
                        <span>{r.completedAt} · {r.releaseFamily} · {r.miningSummary.totalCis} CIs / {r.miningSummary.incidentsMined} Inc / {r.miningSummary.changesMined} Chg / {r.miningSummary.problemsMined} Prob</span>
                        <span className="text-[var(--color-text-secondary)]">SHA256: {r.evidenceDigestSha256.slice(0, 16)}…</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {inspectedInstanceId && (
                <div className="pt-4 border-t border-[var(--color-border-default)] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                        <span>
                          Dynamic Schema Registry &amp; Policy Enforcement —{' '}
                          {instances.find((i) => i.id === inspectedInstanceId)?.name || inspectedInstanceId}
                        </span>
                      </h3>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">
                        Discovered CMDB, Foundation and Custom (u_*) tables with JSONB field fill rates plus ServiceNow policy activation audit logs.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {perms.canManageCmdbAndPdi && (
                        <button
                          type="button"
                          disabled={enforcingPolicies}
                          onClick={() => void handleEnforceInstancePolicies(inspectedInstanceId)}
                          className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                        >
                          {enforcingPolicies ? 'Evaluating Policies...' : 'Re-run Policy Check'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setInspectedInstanceId(null)}
                        className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {schemaLoading ? (
                    <div className="py-4 text-[11px] text-[var(--color-text-secondary)]">
                      Loading schema registry and policy logs...
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-xl border border-[var(--color-border-default)] p-3 space-y-2">
                        <div className="text-[11px] font-bold">
                          Discovered Tables &amp; Custom Fields ({discoveredTables.length})
                        </div>
                        {discoveredTables.length === 0 ? (
                          <p className="text-[11px] text-[var(--color-text-secondary)]">
                            No discovered schema entries recorded yet. Click Mine Now to register CMDB, Foundation and custom u_* tables.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-64 overflow-y-auto">
                            {discoveredTables.slice(0, 30).map((tbl) => {
                              const prof = telemetryProfiles.find((p) => p.tableName === tbl.tableName);
                              const topRates = prof
                                ? Object.entries(prof.fieldFillRates || {})
                                    .slice(0, 4)
                                    .map(([f, r]) => `${f}:${r}%`)
                                    .join(' · ')
                                : null;
                              return (
                                <div
                                  key={tbl.id}
                                  className="rounded-lg bg-[var(--color-bg-subtle)] p-2 text-[11px] space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2 font-mono">
                                    <span className="font-bold text-[var(--color-link)]">{tbl.tableName}</span>
                                    <span className="text-[10px] text-[var(--color-text-secondary)] uppercase">
                                      {tbl.category} · {tbl.customFieldCount} custom · {tbl.piiFieldCount} PII redacted
                                    </span>
                                  </div>
                                  {prof && (
                                    <div className="text-[10px] font-mono text-[var(--color-text-secondary)] tabular-nums">
                                      Rows: {prof.totalRowsInInstance.toLocaleString()} · Completeness: {prof.completenessPct}%
                                      {topRates ? ` · ${topRates}` : ''}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-[var(--color-border-default)] p-3 space-y-2">
                        <div className="text-[11px] font-bold">
                          Policy Auto-Enablement Log ({policyLogs.length})
                        </div>
                        {policyLogs.length === 0 ? (
                          <p className="text-[11px] text-[var(--color-text-secondary)]">
                            No policy enforcement entries recorded yet. Test connection or click Re-run Policy Check.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-64 overflow-y-auto">
                            {policyLogs.slice(0, 30).map((log) => (
                              <div
                                key={log.id}
                                className="rounded-lg bg-[var(--color-bg-subtle)] p-2 text-[11px] space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2 font-mono">
                                  <span className="font-semibold text-[var(--color-text-primary)] truncate">
                                    {log.policyName}
                                  </span>
                                  <span
                                    className={`text-[10px] font-bold uppercase ${
                                      log.action === 'enabled_on_connect' || log.action === 'already_active'
                                        ? 'text-[var(--color-success-text)]'
                                        : 'text-[var(--color-warning-text)]'
                                    }`}
                                  >
                                    {log.action.replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[var(--color-text-secondary)]">
                                  {log.policyTable} · {log.reason}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: GAP FINDINGS & WORKFLOW ENGINE */}
        {subTab === 'workflows' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Activity className="w-4 h-4 text-[var(--color-danger-text)]" />
                Detected Gaps ({gaps.length})
              </h2>
              {gaps.length === 0 ? (
                <p className="text-[11px] text-[var(--color-text-secondary)]">
                  Record a KPI snapshot or mine an instance to populate structured gap findings.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                  {gaps.map((g) => (
                    <div key={g.id} className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[11px] text-[var(--color-link)]">
                          {g.gapCode} · {g.severity.toUpperCase()}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-[var(--color-bg-subtle)]">{g.status}</span>
                      </div>
                      <div className="font-bold text-xs">{g.title}</div>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">{g.description}</p>
                      {(perms.canRemediateIre || perms.canManageSdlc || perms.canManageCmdbAndPdi) && (
                        <div className="flex flex-wrap gap-2 pt-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCreateWorkflow(g, 'in_app_sdlc')}
                            className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                          >
                            <GitBranch className="w-3 h-3" /> Create SDLC + SN Script Workflow
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCreateWorkflow(g, 'servicenow_script')}
                            className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                          >
                            <Code2 className="w-3 h-3" /> Generate SN ES12 Script
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="ui-surface rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Workflow className="w-4 h-4 text-[var(--color-action-primary)]" />
                Generated Remediation Workflows ({workflows.length})
              </h2>
              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {workflows.map((w) => (
                  <div key={w.id} className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs">{w.title}</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--color-bg-subtle)]">{w.status}</span>
                    </div>
                    <ul className="text-[11px] text-[var(--color-text-secondary)] space-y-0.5">
                      {w.steps.map((st) => (
                        <li key={st}>{st}</li>
                      ))}
                    </ul>
                    <details className="text-[11px]">
                      <summary className="cursor-pointer font-semibold text-[var(--color-link)]">
                        ServiceNow ES12 Script &amp; Rollback Notes
                      </summary>
                      <pre className="mt-2 p-2.5 rounded bg-[var(--color-bg-subtle)] overflow-x-auto text-[10px] font-mono">
                        {w.servicenowScriptJs}
                      </pre>
                      <p className="mt-1 text-[10px] text-[var(--color-text-secondary)]">Rollback: {w.rollbackNotes}</p>
                    </details>
                    {w.status === 'awaiting_approval' && (perms.canRemediateIre || perms.canManageSdlc) && (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void decideRemediationWorkflow(w.id, 'approved').then(loadAll)}
                          className="ui-btn-primary px-2.5 py-1 rounded text-[11px] font-semibold"
                        >
                          Approve Workflow
                        </button>
                        <button
                          type="button"
                          onClick={() => void decideRemediationWorkflow(w.id, 'rejected').then(loadAll)}
                          className="ui-btn-secondary px-2.5 py-1 rounded text-[11px]"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {workflows.length === 0 && (
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    No workflows generated yet. Pick any gap on the left to generate an SDLC story + ServiceNow ES12 diagnostic script.
                  </p>
                )}
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: MCKINSEY / BIG-4 MULTI-AGENT DEBATE & EU AI ACT OVERSIGHT */}
        {subTab === 'debate' && (
          <div className="space-y-4">
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <Bot className="w-4 h-4 text-[var(--color-action-primary)]" />
                    McKinsey / Big-4 Multi-Agent Consulting Debate (3 Rounds, EU AI Act Logged)
                  </h2>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Spins 5 specialist agents (EA, ServiceNow Platform, CISO/Regulatory, CFO/FinOps, SIAM Operations) + Managing Partner Synthesizer.
                  </p>
                </div>
                {(perms.canRunAiAdvisor || perms.canManageCmdbAndPdi) && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={debateTopic}
                      onChange={(e) => setDebateTopic(e.target.value)}
                      className="ui-input rounded-lg px-2.5 py-1.5 text-xs w-72"
                      aria-label="Debate topic"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRunDebate()}
                      className="ui-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Spin Agents &amp; Debate
                    </button>
                  </div>
                )}
              </div>
            </section>

            {latestDebate && (
              <div className="space-y-4">
                <section className="ui-surface rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-[var(--color-link)] font-bold">
                      {latestDebate.mode.toUpperCase()} · {latestDebate.modelId} · Input Hash {latestDebate.inputHashSha256.slice(0, 12)}…
                    </span>
                    <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">{latestDebate.createdAt}</span>
                  </div>
                  <h3 className="text-sm font-bold">{latestDebate.conclusion.executiveHeadline}</h3>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="rounded-lg bg-[var(--color-bg-subtle)] p-3 space-y-1.5">
                      <div className="text-xs font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-success-text)]" /> Consensus Decisions
                      </div>
                      <ul className="text-[11px] space-y-1">
                        {latestDebate.conclusion.consensusDecisions.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg bg-[var(--color-bg-subtle)] p-3 space-y-1.5">
                      <div className="text-xs font-bold flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-[var(--color-warning-text)]" /> Dissent &amp; Conditions
                      </div>
                      {latestDebate.conclusion.dissentLog.map((d) => (
                        <div key={d.persona} className="text-[11px] border-b border-[var(--color-border-default)]/50 pb-1 last:border-0">
                          <strong>{d.persona}:</strong> {d.dissent} <em>(Resolve: {d.conditionToResolve})</em>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 30/60/90 Day Roadmap */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {latestDebate.conclusion.roadmap30_60_90.map((r) => (
                      <div key={r.horizon} className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-1">
                        <div className="text-[10px] font-mono font-bold text-[var(--color-link)]">{r.horizon}</div>
                        <div className="text-xs font-semibold">{r.action}</div>
                        <div className="text-[10px] text-[var(--color-text-secondary)]">Owner: {r.ownerRole} · {r.expectedImpact}</div>
                      </div>
                    ))}
                  </div>

                  {/* Debate Rounds Transcript */}
                  <details className="text-xs">
                    <summary className="cursor-pointer font-semibold text-[var(--color-link)]">
                      Inspect Full 3-Round Persona Debate Transcript
                    </summary>
                    <div className="mt-3 space-y-3">
                      {latestDebate.rounds.map((rnd) => (
                        <div key={rnd.roundNumber} className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-2">
                          <div className="font-bold text-xs">{rnd.roundTitle}</div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {rnd.arguments.map((arg) => (
                              <div key={arg.personaId} className="rounded bg-[var(--color-bg-subtle)] p-2.5 space-y-1">
                                <div className="text-[11px] font-bold">{arg.personaTitle}</div>
                                <div className="text-[11px]">{arg.stance}</div>
                                <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                                  Cited: {arg.citedMetrics.join(' · ')}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>

                  {/* EU AI Act Art. 14 Human Oversight Sign-Off */}
                  <div className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-2">
                    <div className="text-xs font-bold flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                      EU AI Act Art. 14 Human Oversight Sign-Off
                    </div>
                    <p className="text-[10px] text-[var(--color-text-secondary)]">{latestDebate.conclusion.euAiActOversightNote}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                        placeholder="Enter governance rationale for approval / rejection..."
                        className="ui-input rounded-lg px-2.5 py-1.5 text-xs flex-1 min-w-52"
                      />
                      <button
                        type="button"
                        onClick={() => void handleDebateDecision(latestDebate.id, 'approved')}
                        className="ui-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold"
                      >
                        Approve Plan
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDebateDecision(latestDebate.id, 'rejected')}
                        className="ui-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                    {humanDecisions.filter((d) => d.debateSessionId === latestDebate.id).length > 0 && (
                      <div className="text-[10px] font-mono text-[var(--color-text-secondary)] pt-1">
                        Recorded Decisions:{' '}
                        {humanDecisions
                          .filter((d) => d.debateSessionId === latestDebate.id)
                          .map((d) => `${d.decision.toUpperCase()} (${d.decidedAt.slice(0, 10)}): ${d.rationale}`)
                          .join(' | ')}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
