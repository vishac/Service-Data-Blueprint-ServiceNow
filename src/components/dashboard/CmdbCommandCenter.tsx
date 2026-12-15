import React, { useState, useEffect, useMemo } from 'react';
import {
  Server,
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  ShieldAlert,
  Layers,
  GitMerge,
  ChevronDown,
  ChevronRight,
  Table2,
  Flame,
  ArrowUpRight,
  ArrowDownRight,
  Bell,
  GitPullRequest,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  MapPin,
  BookOpen,
  Users,
} from 'lucide-react';
import {
  BlastRadiusAnalysis,
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiExecutionMode,
  PdiIngestedTable,
  PdiModeBenchmarkMetrics,
  PdiOperationalData,
  PdiScanSummary,
  PdiTableModule,
  ZeroCopySnapshotResponse,
} from '../../types/csdm';
import { CustomerTableExceptionRecord } from '../../types/enterprise';
import type { ProjectInstanceScopeRecord, ScanJobRecord } from '../../types/platform';
import { computeCsdmKpis } from '../../services/csdmKpis';
import { fetchBlastRadius, remediateHealthIssueApi } from '../../services/api';
import { type SafeServiceNowInstance } from '../../services/platformApi';
import { CsdmHierarchyMatrix } from './CsdmHierarchyMatrix';
import { ModeComparisonBenchmarkPanel } from './ModeComparisonBenchmarkPanel';
import { ZeroCopyWorkspacePanel } from './ZeroCopyWorkspacePanel';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';

interface CmdbCommandCenterProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  pdiConfig: PdiConfig;
  operationalData?: PdiOperationalData;
  tableExceptions?: CustomerTableExceptionRecord[];
  connectingPdi?: boolean;
  scanMessage: string | null;
  scanSummary: PdiScanSummary | null;
  onRetryAutoConnect: () => void;
  onOpenPdiModal: () => void;
  onOpenFullBlastRadius: (ci?: ConfigurationItem | null) => void;
  onIsolateCiInMap: (ciId: string) => void;
  onInspectCiInMap: (ci: ConfigurationItem) => void;
  onNavigateToGovernance: () => void;
  onNavigateToVisualizer: () => void;
  onNavigateToIntelligence?: () => void;
  onHealthIssuesUpdated: (issues: HealthIssueItem[]) => void;
  activeTelemetryMode?: PdiExecutionMode;
  onSelectTelemetryMode?: (mode: PdiExecutionMode) => void;
  scanBenchmark?: PdiModeBenchmarkMetrics | null;
  zeroCopySnapshot?: ZeroCopySnapshotResponse | null;
  scanningPdi?: boolean;
  runningZeroCopy?: boolean;
  runningBenchmark?: boolean;
  canRunPdi?: boolean;
  canConfigureServiceNow?: boolean;
  activeInstance?: SafeServiceNowInstance | null;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
  onRunScanPdi?: () => void;
  onRunZeroCopy?: () => void;
  onRunDualBenchmark?: () => void;
  projectId?: string | null;
  projectName?: string | null;
  projectScope?: ProjectInstanceScopeRecord | null;
  projectInstances?: SafeServiceNowInstance[];
  activeScanJob?: ScanJobRecord | null;
  onCancelScanJob?: (jobId: string) => Promise<void>;
}

const MODULE_LABELS: Record<PdiTableModule, string> = {
  csdm_foundation: 'Foundation (L0)',
  csdm_ideation: 'Ideation (L1)',
  csdm_cmdb: 'CSDM / CMDB (L2-L6)',
  sbom_ai: 'Build, SBOM & AI (L3)',
  itsm: 'ITSM',
  knowledge: 'Knowledge (KB)',
  itom_event: 'ITOM & Events',
  discovery: 'Discovery',
  ham: 'HAM (Asset)',
  sam: 'SAM (Software)',
  ire_governance: 'IRE & Governance',
  custom: 'Custom Class',
};

type ActionFilter = 'all' | 'orphan' | 'staleness' | 'completeness' | 'itsm_itom' | 'itam_sam' | 'dedup';

export const CmdbCommandCenter: React.FC<CmdbCommandCenterProps> = ({
  cis,
  relationships,
  healthIssues,
  dedupTasks,
  pdiConfig,
  operationalData,
  tableExceptions = [],
  connectingPdi = false,
  scanMessage,
  scanSummary,
  onRetryAutoConnect,
  onOpenPdiModal,
  onOpenFullBlastRadius,
  onIsolateCiInMap,
  onInspectCiInMap,
  onNavigateToGovernance,
  onNavigateToVisualizer,
  onNavigateToIntelligence,
  onHealthIssuesUpdated,
  activeTelemetryMode,
  onSelectTelemetryMode,
  scanBenchmark = null,
  zeroCopySnapshot = null,
  scanningPdi = false,
  runningZeroCopy = false,
  runningBenchmark = false,
  canRunPdi = false,
  canConfigureServiceNow = false,
  activeInstance = null,
  onTestOrConnect,
  onOpenAdminServiceNow,
  onRunScanPdi,
  onRunZeroCopy,
  onRunDualBenchmark,
  projectId = null,
  projectName = null,
  projectScope = null,
  projectInstances = [],
  activeScanJob = null,
  onCancelScanJob,
}) => {
  const [localMode, setLocalMode] = useState<PdiExecutionMode>('stateless_zero_copy');
  const effectiveMode = activeTelemetryMode ?? localMode;
  const handleModeSelect = (m: PdiExecutionMode) => {
    setLocalMode(m);
    onSelectTelemetryMode?.(m);
  };

  const boundInstance = useMemo(
    () =>
      activeInstance ||
      projectInstances.find((i) => i.id === projectScope?.instanceId) ||
      projectInstances[0] ||
      null,
    [activeInstance, projectInstances, projectScope?.instanceId],
  );

  const scopeSummaryText = useMemo(() => {
    const f = projectScope?.scopeFilter;
    if (!f || f.mode !== 'structured') return 'Whole Instance';
    const parts = [
      f.companyName ? `Company: ${f.companyName}` : null,
      f.sysDomain ? `Domain: ${f.sysDomain}` : null,
      f.businessServiceName ? `Service: ${f.businessServiceName}` : null,
      f.environment ? `Env: ${f.environment}` : null,
      f.ciClasses && f.ciClasses.length > 0 ? `Classes: ${f.ciClasses.join(', ')}` : null,
      f.customPredicate ? `Query: ${f.customPredicate}` : null,
    ].filter(Boolean);
    return parts.length > 0 ? `Partitioned (${parts.join(' · ')})` : 'Partitioned Scope';
  }, [projectScope]);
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

  // Actionables filter
  const [actionFilter, setActionFilter] = useState<ActionFilter>('all');
  const [remediatingId, setRemediatingId] = useState<string | null>(null);

  // Embedded Blast Radius Workbench state
  const [blastCiId, setBlastCiId] = useState<string>('');
  const [blastAnalysis, setBlastAnalysis] = useState<BlastRadiusAnalysis | null>(null);
  const [blastLoading, setBlastLoading] = useState(false);

  // Tables & Relations explorer state
  const [tableExplorerMode, setTableExplorerMode] = useState<'hierarchy' | 'catalog'>('hierarchy');
  const [tableModuleFilter, setTableModuleFilter] = useState<PdiTableModule | 'all'>('all');
  const [expandedTable, setExpandedTable] = useState<string | null>(null);

  // Active incidents from PDI for quick blast radius triage
  const openMajorIncidents = useMemo(() => {
    const list = operationalData?.incidents ?? [];
    return list.filter((inc) => {
      const s = inc.state.toLowerCase();
      return !s.includes('closed') && !s.includes('resolved') && !s.includes('cancel');
    });
  }, [operationalData]);

  // Select default target CI for embedded Blast Radius (prefer incident CI or critical infrastructure/app service)
  useEffect(() => {
    if (blastCiId && cis.some((c) => c.id === blastCiId)) return;
    const incWithCi = openMajorIncidents.find((i) => i.cmdbCiId && cis.some((c) => c.id === i.cmdbCiId));
    if (incWithCi?.cmdbCiId) {
      setBlastCiId(incWithCi.cmdbCiId);
      return;
    }
    const criticalOrDb =
      cis.find((c) => c.status === 'critical') ||
      cis.find((c) => c.category === 'database' || c.category === 'application_service') ||
      cis[0];
    if (criticalOrDb) {
      setBlastCiId(criticalOrDb.id);
    }
  }, [cis, openMajorIncidents, blastCiId]);

  useEffect(() => {
    if (!blastCiId) {
      setBlastAnalysis(null);
      return;
    }
    let cancelled = false;
    setBlastLoading(true);
    fetchBlastRadius(blastCiId, projectId)
      .then((res) => {
        if (!cancelled) setBlastAnalysis(res);
      })
      .finally(() => {
        if (!cancelled) setBlastLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [blastCiId, relationships.length, projectId]);

  const activeIssues = useMemo(
    () => healthIssues.filter((h) => h.status === 'detected'),
    [healthIssues],
  );
  const openDedupTasks = useMemo(
    () => dedupTasks.filter((t) => t.state === 'open'),
    [dedupTasks],
  );

  const filteredIssues = useMemo(() => {
    if (actionFilter === 'dedup') return [];
    return activeIssues.filter((h) => {
      if (actionFilter === 'all') return true;
      if (actionFilter === 'orphan') return h.issueType === 'orphan';
      if (actionFilter === 'staleness') return h.issueType === 'staleness';
      if (actionFilter === 'completeness') return h.issueType === 'completeness';
      if (actionFilter === 'itsm_itom') {
        return h.issueType === 'itsm_exposure' || h.issueType === 'itom_alert' || h.issueType === 'discovery_gap';
      }
      if (actionFilter === 'itam_sam') {
        return h.issueType === 'asset_gap' || h.issueType === 'sam_gap';
      }
      return true;
    });
  }, [activeIssues, actionFilter]);

  const handleRemediateIssue = async (issueId: string) => {
    setRemediatingId(issueId);
    try {
      const res = await remediateHealthIssueApi(issueId, 'remediated');
      if (res.success && res.healthIssues) {
        onHealthIssuesUpdated(res.healthIssues);
      }
    } finally {
      setRemediatingId(null);
    }
  };

  const filteredTables = useMemo(() => {
    return pdiConfig.ingestedTables.filter((t) => {
      if (tableModuleFilter === 'all') return true;
      return (t.module || 'csdm_cmdb') === tableModuleFilter;
    });
  }, [pdiConfig.ingestedTables, tableModuleFilter]);

  const relTypes = operationalData?.relTypes ?? [];
  const blastTargetCi = cis.find((c) => c.id === blastCiId) || null;
  const activeScanSummary = scanSummary || pdiConfig.lastScanSummary || null;
  const customTablesCount = useMemo(
    () => pdiConfig.ingestedTables.filter((t) => t.name.toLowerCase().startsWith('u_') || t.module === 'custom').length,
    [pdiConfig.ingestedTables],
  );
  const foundationTablesCount = useMemo(
    () =>
      pdiConfig.ingestedTables.filter(
        (t) =>
          t.module === 'csdm_foundation' ||
          ['core_company', 'cmn_location', 'cmn_department', 'cmn_cost_center', 'sys_user_group', 'cmdb_model', 'service_offering'].includes(
            t.name.toLowerCase(),
          ),
      ).length,
    [pdiConfig.ingestedTables],
  );

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs select-text">
      <div className="ui-page-container">
      {/* 1. PDI CONNECTION & SCHEMA SCAN BAR */}
      <section className="ui-surface rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Server
              className={`w-4 h-4 ${
                pdiConfig.connected
                  ? 'text-[var(--color-action-primary)]'
                  : 'text-[var(--color-text-secondary)]'
              }`}
            />
            <h1 className="text-sm font-bold text-[var(--color-text-primary)]">
              CMDB &amp; {kpis.activeCsdmVersion === 'csdm4' ? 'CSDM 4.0' : 'CSDM 5.0'} Command Center
            </h1>
            <span className="text-[var(--color-border-strong)]">•</span>
            <span className="font-mono text-[11px] text-[var(--color-text-primary)] font-medium">
              {pdiConfig.connected
                ? `${pdiConfig.instanceUrl.replace(/^https?:\/\//, '')} (${pdiConfig.version || 'Live'})`
                : 'ServiceNow PDI Not Connected'}
            </span>
            <span className="text-[var(--color-border-strong)]">•</span>
            <span className="text-[11px] text-[var(--color-link)] font-mono font-semibold">
              {kpis.scopeLabel}
            </span>
            <ServiceNowConnectionBadge
              pdiConfig={pdiConfig}
              activeInstance={boundInstance}
              canConfigure={canConfigureServiceNow}
              busy={connectingPdi}
              compact={true}
              showHost={false}
              onTestConnection={onTestOrConnect}
              onConnect={onTestOrConnect || onRetryAutoConnect}
              onOpenAdminServiceNow={onOpenAdminServiceNow}
            />
            {pdiConfig.frameworkDetection?.needsUserConfirmation && canConfigureServiceNow && (
              <button
                type="button"
                onClick={onOpenAdminServiceNow || onOpenPdiModal}
                className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] hover:underline whitespace-nowrap shrink-0"
              >
                Confirm CSDM 4 vs 5
              </button>
            )}
          </div>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Deterministic ServiceNow {kpis.activeCsdmVersion === 'csdm4' ? 'CSDM 4.0' : 'CSDM 5.0'}, IRE, ITIL, Discovery, ITOM Event, HAM, SAM &amp; Knowledge telemetry.
            {pdiConfig.lastSyncTimestamp && (
              <span className="ml-2 text-[var(--color-text-secondary)] font-mono">
                Last sync: {pdiConfig.lastSyncTimestamp}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {projectId && (
            <button
              type="button"
              onClick={() => onOpenFullBlastRadius(blastTargetCi)}
              className="ui-btn-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold text-[var(--color-danger-text)] whitespace-nowrap shrink-0"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Blast Radius</span>
            </button>
          )}
          {onNavigateToIntelligence && (
            <button
              type="button"
              onClick={onNavigateToIntelligence}
              className="ui-btn-primary flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Decision Advisor</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateToVisualizer}
            className="ui-btn-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span>Topology Map</span>
          </button>
        </div>
      </section>

      {/* 1B. PER-PROJECT SERVICENOW INSTANCE & SCOPE STATUS (Read-Only outside Admin › ServiceNow) */}
      {projectId && (
        <section className="ui-surface rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Server className="w-4 h-4 text-[var(--color-action-primary)]" />
              <h2 className="text-xs font-bold text-[var(--color-text-primary)] uppercase tracking-wider">
                Project ServiceNow Instance &amp; Scope
              </h2>
              {projectName && (
                <span className="font-mono text-[11px] text-[var(--color-link)] font-semibold">
                  {projectName}
                </span>
              )}
            </div>
            {boundInstance ? (
              <p className="text-[11px] text-[var(--color-text-secondary)]">
                Bound Instance:{' '}
                <strong className="text-[var(--color-text-primary)]">{boundInstance.name}</strong>{' '}
                ({boundInstance.environmentType.toUpperCase()} · {boundInstance.releaseFamily}) · Scope:{' '}
                <span className="font-mono text-[var(--color-text-primary)]">{scopeSummaryText}</span>
              </p>
            ) : (
              <p className="text-[11px] text-[var(--color-text-secondary)]">
                No ServiceNow instance is registered for this customer yet.
                {!canConfigureServiceNow && ' Ask a System Administrator to configure it in Admin › ServiceNow.'}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ServiceNowConnectionBadge
              pdiConfig={pdiConfig}
              activeInstance={boundInstance}
              canConfigure={canConfigureServiceNow}
              busy={connectingPdi}
              onTestConnection={onTestOrConnect}
              onConnect={onTestOrConnect || onRetryAutoConnect}
              onOpenAdminServiceNow={onOpenAdminServiceNow}
            />
          </div>
        </section>
      )}

      {/* 1C. ASYNC SCAN JOB PROGRESS BANNER */}
      {activeScanJob && (activeScanJob.status === 'queued' || activeScanJob.status === 'running' || activeScanJob.status === 'failed' || activeScanJob.status === 'cancelled') && (
        <section className="ui-surface rounded-xl px-4 py-3 space-y-2 border border-[var(--color-border-default)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11px]">
              <RefreshCw
                className={`w-3.5 h-3.5 text-[var(--color-action-primary)] ${
                  activeScanJob.status === 'running' || activeScanJob.status === 'queued' ? 'animate-spin' : ''
                }`}
              />
              <span className="font-bold text-[var(--color-text-primary)] uppercase font-mono">
                {activeScanJob.jobType.replace('_', ' ')} · {activeScanJob.status}
              </span>
              <span className="text-[var(--color-text-secondary)]">{activeScanJob.stageLabel}</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
              <span>{activeScanJob.progressPercent}%</span>
              {activeScanJob.apiCallsCount > 0 && (
                <span className="text-[var(--color-text-secondary)]">
                  {activeScanJob.apiCallsCount} calls · {activeScanJob.rowsTransferred.toLocaleString()} rows
                </span>
              )}
              {(activeScanJob.status === 'queued' || activeScanJob.status === 'running') && onCancelScanJob && (
                <button
                  type="button"
                  onClick={() => void onCancelScanJob(activeScanJob.id)}
                  className="ui-btn-secondary px-2 py-0.5 rounded text-[10px] font-semibold text-[var(--color-danger-text)]"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                activeScanJob.status === 'failed'
                  ? 'bg-[var(--color-danger-text)]'
                  : 'bg-[var(--color-action-primary)]'
              }`}
              style={{ width: `${Math.max(4, Math.min(100, activeScanJob.progressPercent))}%` }}
            />
          </div>
          {activeScanJob.errorMessage && (
            <div className="text-[11px] text-[var(--color-danger-text)]">{activeScanJob.errorMessage}</div>
          )}
        </section>
      )}

      {/* Authorization Flag Banner (Surfaced immediately when PDI authorization is missing or failed) */}
      {!pdiConfig.connected && (
        <section
          role="alert"
          className={`rounded-xl px-4 py-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            pdiConfig.authStatus === 'auth_failed'
              ? 'bg-[var(--color-danger-bg)] border-[var(--color-danger-text)]/30 text-[var(--color-danger-text)]'
              : pdiConfig.authStatus === 'authorizing'
                ? 'bg-[var(--color-bg-surface)] border-[var(--color-border-subtle)] text-[var(--color-text-primary)]'
                : 'bg-[var(--color-warning-bg)] border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)]'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-xs flex flex-wrap items-center gap-2">
                <span>
                  {pdiConfig.authStatus === 'auth_failed'
                    ? 'ServiceNow Instance Authorization Failed — Resolve Auth First'
                    : pdiConfig.authStatus === 'authorizing'
                      ? 'Connecting to ServiceNow Instance & Syncing Live Catalog...'
                      : pdiConfig.missingEnvKeys && pdiConfig.missingEnvKeys.length > 0
                        ? 'ServiceNow PDI Authorization Not Available — Missing Server Secrets'
                        : 'ServiceNow Instance Not Connected'}
                </span>
                <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--color-bg-surface)]/80 border border-current/25">
                  {pdiConfig.authStatus === 'auth_failed'
                    ? 'AUTH_FAILED'
                    : pdiConfig.authStatus === 'authorizing'
                      ? 'AUTHORIZING'
                      : pdiConfig.missingEnvKeys && pdiConfig.missingEnvKeys.length > 0
                        ? 'MISSING_SECRETS'
                        : 'DISCONNECTED'}
                </span>
              </div>
              <p className="text-[11px] opacity-90 leading-relaxed">
                {pdiConfig.authError ||
                  (pdiConfig.authStatus === 'authorizing'
                    ? 'Initial OAuth handshake and ServiceNow table ingestion are in progress.'
                    : pdiConfig.missingEnvKeys && pdiConfig.missingEnvKeys.length > 0
                      ? 'Server-side ServiceNow credentials are not available in runtime Secrets.'
                      : 'No ServiceNow instance is connected for this scope. An Administrator can configure the connection in Admin › ServiceNow.')}
              </p>
              {pdiConfig.missingEnvKeys && pdiConfig.missingEnvKeys.length > 0 && (
                <div className="text-[10px] font-mono opacity-85">
                  Missing runtime keys: {pdiConfig.missingEnvKeys.join(', ')} (optional:{' '}
                  SERVICENOW_INSTANCE_URL)
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ServiceNowConnectionBadge
              pdiConfig={pdiConfig}
              activeInstance={boundInstance}
              canConfigure={canConfigureServiceNow}
              busy={connectingPdi}
              onTestConnection={onTestOrConnect}
              onConnect={onTestOrConnect || onRetryAutoConnect}
              onOpenAdminServiceNow={onOpenAdminServiceNow}
            />
          </div>
        </section>
      )}

      {/* Scan Feedback Banner (Only shown after real scan or warning) */}
      {(scanMessage || activeScanSummary) && (
        <div className="ui-surface rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] border border-[var(--color-action-primary)]/40">
          <div className="space-y-0.5">
            <div className="text-[var(--color-link)] font-semibold">
              {scanMessage ||
                `Last PDI Scan (${activeScanSummary?.scannedAt}): Checked ${activeScanSummary?.totalTablesChecked} ServiceNow tables • ${activeScanSummary?.populatedTablesCount} populated • ${activeScanSummary?.discoveredRelTypesCount} relationship types • ${activeScanSummary?.newIssuesCount} active issues.`}
            </div>
            {activeScanSummary && activeScanSummary.newlyDiscoveredTables.length > 0 && (
              <div className="text-[var(--color-success-text)] font-mono text-[10px]">
                Newly expanded tables: {activeScanSummary.newlyDiscoveredTables.join(', ')}
              </div>
            )}
            {activeScanSummary && activeScanSummary.notes.length > 0 && (
              <div className="text-[var(--color-text-secondary)] text-[10px]">{activeScanSummary.notes[0]}</div>
            )}
          </div>
          <span className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
            {pdiConfig.ingestedTables.length} tracked tables
          </span>
        </div>
      )}

      {/* Dual-Mode Selector & Side-by-Side Performance / Accuracy Comparison */}
      <ModeComparisonBenchmarkPanel
        activeMode={effectiveMode}
        onSelectMode={handleModeSelect}
        scanBenchmark={scanBenchmark || activeScanSummary?.benchmark || null}
        zeroCopySnapshot={zeroCopySnapshot}
        scanningPdi={scanningPdi}
        runningZeroCopy={runningZeroCopy}
        runningBenchmark={runningBenchmark}
        canRunPdi={canRunPdi}
        onRunScanPdi={() => onRunScanPdi?.()}
        onRunZeroCopy={() => onRunZeroCopy?.()}
        onRunDualBenchmark={() => onRunDualBenchmark?.()}
      />

      {effectiveMode === 'stateless_zero_copy' ? (
        <ZeroCopyWorkspacePanel
          snapshot={zeroCopySnapshot}
          runningZeroCopy={runningZeroCopy}
          canRunPdi={canRunPdi}
          projectId={projectId}
          instanceId={boundInstance?.id || projectScope?.instanceId}
          onRunZeroCopy={() => onRunZeroCopy?.()}
          onOpenPdiModal={onOpenPdiModal}
        />
      ) : (
        <>
      {/* 2. CORE CMDB / CSDM KPI CARDS (Zero-bias deterministic Raw vs. Exception-Adjusted numbers) */}
      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 tabular-nums">
        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">CMDB Completeness</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold font-mono text-[var(--color-text-primary)]">
              {kpis.completenessPercent}%
            </span>
            {kpis.exemptedTablesCount > 0 && (
              <span className="text-[11px] font-mono font-semibold text-[var(--color-action-primary)]">
                Adj: {kpis.completenessAdjustedPercent}%
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.completeCisCount} / {kpis.totalCis} CIs w/ owner, env &amp; crit
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">CMDB Correctness</div>
          <div className="text-xl font-bold font-mono text-[var(--color-text-primary)] mt-1">
            {kpis.correctnessPercent}%
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.orphanCount} orphan • {kpis.staleCount} stale • {kpis.openDedupCount} dup
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            {kpis.activeCsdmVersion === 'csdm4' ? 'CSDM 4.0' : 'CSDM 5.0'} Alignment
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold font-mono text-[#0a76db] dark:text-[#6fb5f7]">
              {kpis.csdmAlignmentPercent}%
            </span>
            {kpis.exemptedTablesCount > 0 && (
              <span className="text-[11px] font-mono font-semibold text-[var(--color-action-primary)]">
                Adj: {kpis.csdmAlignmentAdjustedPercent}%
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.alignedCisCount} / {kpis.totalCis} CIs cross-tier linked
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">Discovery Coverage</div>
          <div className="text-xl font-bold font-mono text-[var(--color-action-primary)] mt-1">
            {kpis.discoveryCoveragePercent}%
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.discoveredOperateCis} / {kpis.totalOperateCis} Operate CIs w/ source
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">ITSM, Problem &amp; KB</div>
          <div className="text-xl font-bold font-mono text-[var(--color-warning-text)] mt-1">
            {kpis.openMajorIncidentsCount} MI / {kpis.openProblemsCount} PRB
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.openIncidentsCount} inc • {kpis.openChangesCount} chg • {kpis.knowledgeArticlesCount} KB
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">Table Reachability</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold font-mono text-[var(--color-text-primary)]">
              {kpis.tableReachabilityRawPercent !== null ? `${kpis.tableReachabilityRawPercent}%` : 'Not Scanned'}
            </span>
            {kpis.tableReachabilityAdjustedPercent !== null && kpis.exemptedTablesCount > 0 && (
              <span className="text-[11px] font-mono font-semibold text-[var(--color-action-primary)]">
                Adj: {kpis.tableReachabilityAdjustedPercent}%
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {kpis.catalogReachableCount}/{kpis.catalogTotalCount} reachable • {kpis.exemptedTablesCount} exempted
          </div>
        </div>
      </section>

      {/* Reachability, Knowledge, Locations & Subscribers Strip */}
      <section className="ui-surface rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] tabular-nums">
        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <MapPin className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span>Locations: <strong>{kpis.locationsCount}</strong></span>
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <Users className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span>Subscribers: <strong>{kpis.subscribersCount}</strong></span>
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <BookOpen className="w-3.5 h-3.5 text-[var(--color-link)]" />
            <span>Knowledge Articles: <strong>{kpis.knowledgeArticlesCount}</strong></span>
          </span>
          <span className="text-[var(--color-text-secondary)]">
            HAM: <strong>{kpis.hamScanned ? `${kpis.hamLinkedPercent ?? 0}%` : 'Not Scanned'}</strong> · SAM: <strong>{kpis.samScanned ? `${kpis.samSoftwareInstallsCount} installs` : 'Not Scanned'}</strong>
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenPdiModal}
          className="text-[11px] font-semibold text-[var(--color-link)] hover:underline whitespace-nowrap shrink-0"
        >
          Inspect Reachability Matrix &amp; Table Exceptions ({kpis.pendingExceptionsCount} pending)
        </button>
      </section>

      {/* Security, PII Tokenization & Dynamic Schema Posture Strip */}
      <section className="ui-surface rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-[var(--color-success-text)] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>PII Tokenization: usr_&lt;16hex&gt; · Emails &amp; Phones Scrubbed</span>
          </span>
          <span className="text-[var(--color-text-secondary)]">
            Isolation: <strong className="text-[var(--color-text-primary)]">tenant_id + instance_id RLS</strong>
          </span>
        </div>
        <div className="text-[var(--color-text-secondary)]">
          Dynamic Tables: <strong className="text-[var(--color-text-primary)]">{customTablesCount} custom (u_*)</strong> ·{' '}
          <strong className="text-[var(--color-text-primary)]">{foundationTablesCount} foundation</strong>
        </div>
      </section>

      {/* 3. CORE WORKSPACE: ACTIONABLES QUEUE (LEFT) + MAJOR INCIDENT BLAST RADIUS (RIGHT) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: PRIORITIZED CMDB / CSDM ACTIONABLES */}
        <div className="xl:col-span-7 ui-surface rounded-xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--color-warning-text)]" />
                <span>CMDB &amp; CSDM Actionables</span>
                <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                  ({activeIssues.length + openDedupTasks.length} open)
                </span>
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Issues derived strictly from ingested CI records, relationships, ITSM, ITOM, HAM &amp; SAM tables.
              </p>
            </div>

            <button
              type="button"
              onClick={onNavigateToGovernance}
              className="text-[11px] text-[var(--color-link)] hover:underline font-semibold flex items-center gap-1"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Open IRE &amp; Policy Workbench</span>
            </button>
          </div>

          {/* Filter Strip */}
          <div className="px-4 py-2.5 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `All (${activeIssues.length})`],
                ['orphan', `Orphans (${activeIssues.filter((h) => h.issueType === 'orphan').length})`],
                ['staleness', `Stale >90d (${activeIssues.filter((h) => h.issueType === 'staleness').length})`],
                ['completeness', `Completeness (${activeIssues.filter((h) => h.issueType === 'completeness').length})`],
                [
                  'itsm_itom',
                  `ITSM / ITOM (${activeIssues.filter((h) => h.issueType === 'itsm_exposure' || h.issueType === 'itom_alert' || h.issueType === 'discovery_gap').length})`,
                ],
                [
                  'itam_sam',
                  `HAM / SAM (${activeIssues.filter((h) => h.issueType === 'asset_gap' || h.issueType === 'sam_gap').length})`,
                ],
                ['dedup', `De-dup Tasks (${openDedupTasks.length})`],
              ] as [ActionFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActionFilter(key)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                  actionFilter === key
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Issue Rows */}
          <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
            {actionFilter === 'dedup' ? (
              openDedupTasks.length === 0 ? (
                <div className="p-8 text-center text-[var(--color-text-secondary)]">
                  No open de-duplication tasks in <code className="text-[var(--color-text-primary)]">reconcile_duplicate_task</code>.
                </div>
              ) : (
                openDedupTasks.map((task) => (
                  <div
                    key={task.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--color-bg-hover)] transition"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <GitMerge className="w-3.5 h-3.5 text-[var(--color-warning-text)] shrink-0" />
                        <span className="text-[var(--color-link)] font-semibold">{task.id}</span>
                        <span className="text-[var(--color-text-secondary)]">{task.ciClass}</span>
                      </div>
                      <div className="text-[var(--color-text-primary)] font-semibold">{task.shortDescription}</div>
                      <div className="text-[11px] text-[var(--color-text-secondary)] font-mono">
                        Criteria: {task.matchingAttribute}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onNavigateToGovernance}
                      className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold shrink-0"
                    >
                      Merge in IRE Hub
                    </button>
                  </div>
                ))
              )
            ) : filteredIssues.length === 0 ? (
              <div className="p-8 text-center text-[var(--color-text-secondary)] space-y-1">
                <CheckCircle2 className="w-6 h-6 text-[var(--color-action-primary)] mx-auto" />
                <div>No active issues match this filter.</div>
              </div>
            ) : (
              filteredIssues.slice(0, 60).map((issue, idx) => {
                const linkedCi = issue.ciId ? cis.find((c) => c.id === issue.ciId) : undefined;
                return (
                  <div
                    key={`${issue.id}-${idx}`}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--color-bg-hover)] transition"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={`font-mono uppercase font-bold px-1.5 py-0.5 rounded text-[10px] ${
                            issue.severity === 'critical'
                              ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                              : issue.severity === 'high'
                                ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                                : 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                          }`}
                        >
                          {issue.severity}
                        </span>
                        <span className="text-[var(--color-border-strong)]">•</span>
                        <span className="font-mono text-[var(--color-text-secondary)]">
                          {issue.sourceTable || issue.ciClass}
                        </span>
                        {issue.recordNumber && (
                          <>
                            <span className="text-[var(--color-border-strong)]">•</span>
                            <span className="font-mono text-[var(--color-link)] font-semibold">{issue.recordNumber}</span>
                          </>
                        )}
                      </div>
                      <div className="font-bold text-[var(--color-text-primary)] truncate">{issue.ciName}</div>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">{issue.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {linkedCi && (
                        <button
                          type="button"
                          onClick={() => setBlastCiId(linkedCi.id)}
                          className="ui-btn-secondary px-2.5 py-1.5 rounded-lg font-semibold"
                          title="Load this CI in the Blast Radius panel"
                        >
                          Blast Radius
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={remediatingId === issue.id}
                        onClick={() => handleRemediateIssue(issue.id)}
                        className="ui-btn-primary px-2.5 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                      >
                        {remediatingId === issue.id ? 'Updating...' : issue.recommendedAction}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT: MAJOR INCIDENT & CI BLAST RADIUS WORKBENCH */}
        <div className="xl:col-span-5 ui-surface rounded-xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--color-danger-text)]" />
                <span>Major Incident Blast Radius</span>
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Inspect upstream Business Service impact and downstream CIs immediately.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenFullBlastRadius(blastTargetCi)}
              className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0"
            >
              Full View
            </button>
          </div>

          <div className="p-4 space-y-4">
            {/* Active Incidents Quick Triage Strip */}
            {openMajorIncidents.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-secondary)]">
                  Active PDI Incidents ({openMajorIncidents.length})
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {openMajorIncidents.slice(0, 6).map((inc) => {
                    const hasLinkedCi = Boolean(inc.cmdbCiId && cis.some((c) => c.id === inc.cmdbCiId));
                    const isSelected = hasLinkedCi && blastCiId === inc.cmdbCiId;
                    return (
                      <button
                        key={inc.sysId || inc.number}
                        type="button"
                        disabled={!hasLinkedCi}
                        onClick={() => inc.cmdbCiId && setBlastCiId(inc.cmdbCiId)}
                        className={`w-full text-left p-2 rounded-lg border flex items-center justify-between gap-2 transition ${
                          isSelected
                            ? 'bg-[var(--color-danger-bg)] border-[var(--color-danger-text)]/50 text-[var(--color-danger-text)]'
                            : hasLinkedCi
                              ? 'ui-interactive text-[var(--color-text-primary)]'
                              : 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)] text-[var(--color-text-disabled)] cursor-not-allowed'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-[var(--color-danger-text)] font-semibold flex items-center gap-1.5">
                            <Flame className="w-3 h-3 shrink-0" />
                            <span>{inc.number}</span>
                            <span className="text-[var(--color-text-secondary)]">• {inc.priority}</span>
                            {inc.isMajorIncident && (
                              <span className="text-[var(--color-danger-text)] uppercase">Major</span>
                            )}
                          </div>
                          <div className="truncate text-[11px]">{inc.shortDescription}</div>
                        </div>
                        <span className="text-[10px] font-mono text-[var(--color-text-secondary)] shrink-0">
                          {hasLinkedCi ? inc.cmdbCiName : 'No cmdb_ci'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Root CI Picker */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-secondary)] block font-semibold">
                Target CI / Service
              </label>
              <select
                value={blastCiId}
                onChange={(e) => setBlastCiId(e.target.value)}
                disabled={cis.length === 0}
                className="ui-input w-full rounded-lg px-3 py-2 text-xs"
              >
                {cis.length === 0 ? (
                  <option value="">No CIs available</option>
                ) : (
                  cis.map((c) => (
                    <option key={c.id} value={c.id}>
                      Tier {c.tier} • {c.name} ({c.ciClass || c.category})
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Live Blast Radius Results */}
            {blastLoading ? (
              <div className="py-8 text-center text-[var(--color-text-secondary)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--color-action-primary)]" />
                <span>Traversing cmdb_rel_ci dependency graph...</span>
              </div>
            ) : blastAnalysis ? (
              <div className="space-y-3.5 tabular-nums">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">CIs in Scope</div>
                    <div className="text-base font-bold font-mono text-[var(--color-warning-text)] mt-0.5">
                      {blastAnalysis.affectedCisCount ?? 1}
                    </div>
                  </div>
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">Cascade Depth</div>
                    <div className="text-base font-bold font-mono text-[var(--color-text-primary)] mt-0.5">
                      {blastAnalysis.maxCascadeDepth ?? 0} Hops
                    </div>
                  </div>
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">Locations</div>
                    <div className="text-base font-bold font-mono text-[#0a76db] dark:text-[#6fb5f7] mt-0.5">
                      {blastAnalysis.impactedLocations?.length ?? 0}
                    </div>
                  </div>
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">Users / KB</div>
                    <div className="text-base font-bold font-mono text-[var(--color-action-primary)] mt-0.5">
                      {typeof blastAnalysis.upstreamImpact?.totalUsersAffected === 'number'
                        ? blastAnalysis.upstreamImpact.totalUsersAffected.toLocaleString()
                        : '—'}{' '}
                      <span className="text-[10px] text-[var(--color-text-secondary)]">
                        / {blastAnalysis.knowledgeArticles?.length ?? 0} KB
                      </span>
                    </div>
                  </div>
                </div>

                {/* Upstream Business Services & Downstream Deps */}
                <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-[var(--color-link)] flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Upstream Business &amp; App Services
                    </span>
                    <span className="font-mono text-[var(--color-text-secondary)]">
                      {blastAnalysis.upstreamImpact?.allUpstreamCis?.length ?? 0} total
                    </span>
                  </div>
                  {(blastAnalysis.upstreamImpact?.allUpstreamCis?.length ?? 0) === 0 ? (
                    <div className="text-[11px] text-[var(--color-text-secondary)] italic">
                      No upstream consumers linked via cmdb_rel_ci.
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {blastAnalysis.upstreamImpact.allUpstreamCis.slice(0, 6).map((up) => (
                        <button
                          key={up.id}
                          type="button"
                          onClick={() => onInspectCiInMap(up)}
                          className="ui-interactive w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between text-[11px]"
                        >
                          <span className="text-[var(--color-text-primary)] font-medium truncate">{up.name}</span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
                            Tier {up.tier}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[var(--color-border-default)] text-[11px] font-semibold text-[#0a76db] dark:text-[#6fb5f7] flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      Downstream Dependencies
                    </span>
                    <span className="font-mono text-[var(--color-text-secondary)]">
                      {blastAnalysis.downstreamDependencies?.length ?? 0}
                    </span>
                  </div>
                  {(blastAnalysis.downstreamDependencies?.length ?? 0) > 0 && (
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {blastAnalysis.downstreamDependencies.slice(0, 4).map((down) => (
                        <button
                          key={down.id}
                          type="button"
                          onClick={() => onInspectCiInMap(down)}
                          className="ui-interactive w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between text-[11px]"
                        >
                          <span className="text-[var(--color-text-primary)] font-medium truncate">{down.name}</span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
                            {down.ciClass || down.category}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Correlated ITSM / ITOM counts */}
                {(blastAnalysis.activeIncidents.length > 0 ||
                  blastAnalysis.openAlerts.length > 0 ||
                  blastAnalysis.scheduledChanges.length > 0) && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/30 text-[11px] font-mono">
                    {blastAnalysis.activeIncidents.length > 0 && (
                      <span className="text-[var(--color-danger-text)] flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        {blastAnalysis.activeIncidents.length} Incident(s)
                      </span>
                    )}
                    {blastAnalysis.openAlerts.length > 0 && (
                      <span className="text-[var(--color-warning-text)] flex items-center gap-1">
                        <Bell className="w-3 h-3" />
                        {blastAnalysis.openAlerts.length} Alert(s)
                      </span>
                    )}
                    {blastAnalysis.scheduledChanges.length > 0 && (
                      <span className="text-[var(--color-info-text)] flex items-center gap-1">
                        <GitPullRequest className="w-3 h-3" />
                        {blastAnalysis.scheduledChanges.length} Change(s)
                      </span>
                    )}
                  </div>
                )}

                {/* Recommended ITIL Actions */}
                {blastAnalysis.recommendedActions.length > 0 && (
                  <div className="space-y-1">
                    {blastAnalysis.recommendedActions.slice(0, 3).map((act, idx) => (
                      <div
                        key={idx}
                        className="text-[11px] text-[var(--color-text-primary)] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-2.5 py-1.5"
                      >
                        {idx + 1}. {act}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {blastTargetCi && (
                    <button
                      type="button"
                      onClick={() => onIsolateCiInMap(blastTargetCi.id)}
                      className="ui-btn-primary flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg font-semibold"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>Isolate in Topology Map</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-[var(--color-text-secondary)]">
                Select a Configuration Item to compute dependency blast radius.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4. DISCOVERED SERVICENOW TABLES & CSDM 5.0 HIERARCHY */}
      <section className="ui-surface rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[var(--color-border-default)] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Table2 className="w-4 h-4 text-[var(--color-action-primary)]" />
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                ServiceNow CSDM 5.0 Hierarchy &amp; Scanned Tables
              </h2>
              <span className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                ({pdiConfig.ingestedTables.length} tables registered)
              </span>
            </div>
            <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
              Live enterprise architecture catalog spanning CSDM 5 Levels 0–6, ITSM, ITOM, HAM, SAM and IRE.
            </p>
          </div>

          {/* Mode Switcher */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setTableExplorerMode('hierarchy')}
                className={`px-3 py-1 rounded-md text-[11px] font-semibold transition ${
                  tableExplorerMode === 'hierarchy'
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                CSDM 5.0 Hierarchy Matrix (L0–L6)
              </button>
              <button
                type="button"
                onClick={() => setTableExplorerMode('catalog')}
                className={`px-3 py-1 rounded-md text-[11px] font-semibold transition ${
                  tableExplorerMode === 'catalog'
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                Flat Table Catalog ({pdiConfig.ingestedTables.length})
              </button>
            </div>
          </div>
        </div>

        {tableExplorerMode === 'hierarchy' ? (
          <div className="p-4">
            <CsdmHierarchyMatrix
              pdiConfig={pdiConfig}
              onInspectTable={(tbl) => {
                setTableExplorerMode('catalog');
                setTableModuleFilter('all');
                setExpandedTable(tbl);
              }}
            />
          </div>
        ) : (
          <>
            {/* Catalog Module Filter Bar */}
            <div className="p-3 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] mr-1">
                Domain Module:
              </span>
              <button
                type="button"
                onClick={() => setTableModuleFilter('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                  tableModuleFilter === 'all'
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                }`}
              >
                All ({pdiConfig.ingestedTables.length})
              </button>
              {(Object.keys(MODULE_LABELS) as PdiTableModule[]).map((mod) => {
                const count = pdiConfig.ingestedTables.filter(
                  (t) => (t.module || 'csdm_cmdb') === mod,
                ).length;
                if (count === 0) return null;
                return (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => setTableModuleFilter(mod)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                      tableModuleFilter === mod
                        ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    {MODULE_LABELS[mod]} ({count})
                  </button>
                );
              })}
            </div>

            {/* Relationship Types Summary Bar (when scanned from cmdb_rel_type / cmdb_rel_ci) */}
            {relTypes.length > 0 && (
              <div className="px-4 py-2.5 bg-[var(--color-bg-surface-raised)] border-b border-[var(--color-border-default)] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                <span className="text-[var(--color-text-secondary)] font-mono uppercase text-[10px]">
                  Discovered CI Relations:
                </span>
                {relTypes.slice(0, 10).map((rt) => (
                  <span key={rt.sysId || rt.name} className="font-mono text-[var(--color-text-primary)]">
                    {rt.name}{' '}
                    <span className="text-[var(--color-link)] font-semibold">({rt.count})</span>
                  </span>
                ))}
              </div>
            )}

            <div className="divide-y divide-[var(--color-border-default)]">
              {filteredTables.map((tbl: PdiIngestedTable) => {
                const isExpanded = expandedTable === tbl.name;
                const rows = tbl.sampleRecords || [];
                const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
                const modLabel = MODULE_LABELS[tbl.module || 'csdm_cmdb'];

                return (
                  <div key={tbl.name}>
                    <button
                      type="button"
                      onClick={() => setExpandedTable(isExpanded ? null : tbl.name)}
                      className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-[var(--color-bg-hover)] transition text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-[var(--color-text-secondary)] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[var(--color-text-secondary)] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-mono text-[var(--color-text-primary)] text-xs flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{tbl.name}</span>
                            {tbl.label && (
                              <span className="font-sans text-[11px] text-[var(--color-text-secondary)]">({tbl.label})</span>
                            )}
                            <span className="font-sans text-[10px] font-semibold text-[#0a76db] dark:text-[#6fb5f7]">{modLabel}</span>
                            {tbl.discoveredViaScan && (
                              <span className="font-sans text-[10px] font-semibold text-[var(--color-link)]">• Scanned</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0 font-mono text-[11px] tabular-nums">
                        <span className="text-[var(--color-text-secondary)]">{tbl.recordCount.toLocaleString()} rows</span>
                        <span
                          className={
                            tbl.status === 'synced'
                              ? 'text-[var(--color-success-text)] font-semibold'
                              : tbl.status === 'error'
                                ? 'text-[var(--color-danger-text)] font-semibold'
                                : 'text-[var(--color-text-secondary)]'
                          }
                        >
                          {tbl.status.toUpperCase()}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-4 pb-3 pt-1 bg-[var(--color-bg-subtle)] border-t border-[var(--color-border-default)]">
                        {tbl.errorMessage ? (
                          <div className="text-[var(--color-danger-text)] font-mono text-[11px] py-2">
                            {tbl.errorMessage}
                          </div>
                        ) : rows.length === 0 ? (
                          <div className="text-[var(--color-text-secondary)] text-[11px] py-2">
                            {tbl.status === 'synced'
                              ? '0 records present in this ServiceNow table.'
                              : 'Table not yet synced. Connect PDI and run Scan.'}
                          </div>
                        ) : (
                          <div className="ui-table-scroll max-h-48 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)]">
                            <table className="ui-table text-left text-[11px] font-mono">
                              <thead>
                                <tr className="uppercase text-[10px]">
                                  {columns.map((col, idx) => (
                                    <th key={col} className={idx === 0 ? 'is-pinned-left' : ''}>
                                      {col}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {columns.map((col, cIdx) => (
                                      <td
                                        key={col}
                                        className={`max-w-[200px] truncate ${
                                          cIdx === 0 ? 'is-pinned-left font-semibold text-[var(--color-text-primary)]' : 'text-[var(--color-text-secondary)]'
                                        }`}
                                      >
                                        {row[col] || '-'}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
        </>
      )}
      </div>
    </div>
  );
};
