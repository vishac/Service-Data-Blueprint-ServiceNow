import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Flame,
  GitPullRequest,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  Table2,
  Users,
  Zap,
} from 'lucide-react';
import {
  PdiConfig,
  ZeroCopyBlastRadiusResult,
  ZeroCopySnapshotResponse,
  ZeroCopyTaskCategory,
  ZeroCopyTaskItem,
} from '../../types/csdm';
import {
  fetchZeroCopyBlastRadiusApi,
  fetchZeroCopyTasksApi,
} from '../../services/api';
import { CsdmHierarchyMatrix } from './CsdmHierarchyMatrix';

interface ZeroCopyWorkspacePanelProps {
  snapshot: ZeroCopySnapshotResponse | null;
  runningZeroCopy: boolean;
  canRunPdi: boolean;
  projectId?: string | null;
  instanceId?: string;
  onRunZeroCopy: () => void;
  onOpenPdiModal: () => void;
}

const ZERO_COPY_CATEGORIES: [ZeroCopyTaskCategory, string][] = [
  ['all', 'All Queues'],
  ['incidents', 'Incidents'],
  ['dedup', 'De-dup Tasks'],
  ['cert', 'Certification'],
  ['unowned', 'Missing Owner'],
  ['stale', 'Stale >90d'],
  ['incomplete', 'Incomplete'],
];

export const ZeroCopyWorkspacePanel: React.FC<ZeroCopyWorkspacePanelProps> = ({
  snapshot,
  runningZeroCopy,
  canRunPdi,
  projectId,
  instanceId,
  onRunZeroCopy,
  onOpenPdiModal,
}) => {
  const [taskCategory, setTaskCategory] = useState<ZeroCopyTaskCategory>('all');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [tasks, setTasks] = useState<ZeroCopyTaskItem[]>([]);
  const [totalMatching, setTotalMatching] = useState(0);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksTelemetry, setTasksTelemetry] = useState<{
    durationMs: number;
    apiCallsCount: number;
    rowsTransferred: number;
  } | null>(null);

  const [selectedCiSysId, setSelectedCiSysId] = useState('');
  const [manualSysIdInput, setManualSysIdInput] = useState('');
  const [blastResult, setBlastResult] = useState<ZeroCopyBlastRadiusResult | null>(null);
  const [blastLoading, setBlastLoading] = useState(false);
  const [blastError, setBlastError] = useState<string | null>(null);
  const [showTableMatrix, setShowTableMatrix] = useState(false);

  // Reset live query state when project or bound instance changes
  useEffect(() => {
    setBlastResult(null);
    setBlastError(null);
    setSelectedCiSysId('');
    setTasks([]);
    setTotalMatching(0);
    setOffset(0);
    setTaskCategory('all');
    setAppliedSearch('');
    setSearchInput('');
  }, [projectId, instanceId]);

  // Sync initial tasks & picker from latest Zero-Copy snapshot
  useEffect(() => {
    if (!snapshot) return;
    if (taskCategory === 'all' && offset === 0 && !appliedSearch) {
      setTasks(snapshot.tasks);
      setTotalMatching(snapshot.totalTasksOpen);
    }
    if (!selectedCiSysId && snapshot.ciSearchOptions.length > 0) {
      setSelectedCiSysId(snapshot.ciSearchOptions[0].sysId);
    }
  }, [snapshot, taskCategory, offset, appliedSearch, selectedCiSysId]);

  const loadTasksPage = async (
    nextCategory: ZeroCopyTaskCategory,
    nextOffset: number,
    nextSearch: string,
  ) => {
    setTasksLoading(true);
    try {
      const res = await fetchZeroCopyTasksApi({
        category: nextCategory,
        limit,
        offset: nextOffset,
        search: nextSearch || undefined,
        projectId,
        instanceId,
      });
      if (res.success && res.tasks) {
        setTasks(res.tasks);
        setTotalMatching(res.totalMatching ?? res.tasks.length);
        if (res.telemetry) {
          setTasksTelemetry({
            durationMs: res.telemetry.durationMs,
            apiCallsCount: res.telemetry.apiCallsCount,
            rowsTransferred: res.telemetry.rowsTransferred,
          });
        }
      }
    } finally {
      setTasksLoading(false);
    }
  };

  const handleCategoryChange = (cat: ZeroCopyTaskCategory) => {
    setTaskCategory(cat);
    setOffset(0);
    if (snapshot) {
      void loadTasksPage(cat, 0, appliedSearch);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = searchInput.trim();
    setAppliedSearch(cleaned);
    setOffset(0);
    if (snapshot) {
      void loadTasksPage(taskCategory, 0, cleaned);
    }
  };

  const handlePageChange = (nextOffset: number) => {
    const safeOffset = Math.max(0, nextOffset);
    setOffset(safeOffset);
    if (snapshot) {
      void loadTasksPage(taskCategory, safeOffset, appliedSearch);
    }
  };

  const loadLiveBlastRadius = async (ciSysId: string) => {
    const cleaned = ciSysId.trim().replace(/^sn-/i, '');
    if (!cleaned) return;
    setSelectedCiSysId(cleaned);
    setBlastLoading(true);
    setBlastError(null);
    try {
      const res = await fetchZeroCopyBlastRadiusApi(cleaned, projectId, instanceId);
      if (res.success && res.data) {
        setBlastResult(res.data);
      } else {
        setBlastResult(null);
        setBlastError(res.message || 'Could not retrieve live Blast Radius from ServiceNow.');
      }
    } catch (err: any) {
      setBlastResult(null);
      setBlastError(err?.message || 'Network error querying ServiceNow Blast Radius.');
    } finally {
      setBlastLoading(false);
    }
  };

  useEffect(() => {
    if (snapshot && selectedCiSysId && !blastResult && !blastLoading && !blastError) {
      void loadLiveBlastRadius(selectedCiSysId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, selectedCiSysId]);

  if (!snapshot) {
    return (
      <section className="ui-surface rounded-xl p-8 text-center space-y-3">
        <Zap className="w-8 h-8 text-[var(--color-action-primary)] mx-auto" />
        <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
          Stateless Zero-Copy Mode Ready
        </h3>
        <p className="text-xs text-[var(--color-text-secondary)] max-w-xl mx-auto leading-relaxed">
          Option 2 queries ServiceNow directly via <code className="font-mono">/api/now/stats/*</code> pushdown aggregates, count-only table checks and live paged queues. Zero CI or relationship rows are stored in Node.js memory or snapshots.
        </p>
        {canRunPdi && (
          <div className="pt-1">
            <button
              type="button"
              disabled={runningZeroCopy}
              onClick={onRunZeroCopy}
              className="ui-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold disabled:opacity-50"
            >
              <Zap className={`w-4 h-4 ${runningZeroCopy ? 'animate-pulse' : ''}`} />
              <span>{runningZeroCopy ? 'Running Live Zero-Copy Query...' : 'Run Stateless Zero-Copy Now'}</span>
            </button>
          </div>
        )}
      </section>
    );
  }

  const k = snapshot.kpis;
  const virtualPdiConfig: PdiConfig = {
    instanceUrl: snapshot.instanceUrl || '',
    username: '',
    apiToken: '',
    connected: true,
    mode: 'live_pdi',
    version: snapshot.version,
    buildTag: snapshot.buildTag,
    lastSyncTimestamp: snapshot.evaluatedAt,
    frameworkDetection: snapshot.frameworkDetection,
    ingestedTables: snapshot.ingestedTables,
  };

  return (
    <div className="space-y-5">
      {/* Live Zero-Copy Instance-Wide KPI Grid */}
      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 tabular-nums">
        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Live CMDB Completeness
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-text-primary)] mt-1">
            {k.completenessPercent}%
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.completeCisCount.toLocaleString()} / {k.totalCis.toLocaleString()} CIs w/ owner &amp; grp
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Missing Owners &amp; Stale
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-warning-text)] mt-1">
            {k.missingOwnerCount.toLocaleString()} / {k.staleOver90dCount.toLocaleString()}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.inactiveOwnerCount} inactive owner · {k.openDedupTasksCount} dup
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Life Cycle &amp; Relations
          </div>
          <div className="text-xl font-bold font-mono text-[#0a76db] dark:text-[#6fb5f7] mt-1">
            {k.lifeCycleCoveragePercent}%
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.totalRelationships.toLocaleString()} cmdb_rel_ci edges live
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Discovery Source Coverage
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-action-primary)] mt-1">
            {k.discoveryCoveragePercent}%
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.discoveryPopulatedCount.toLocaleString()} / {k.totalCis.toLocaleString()} CIs w/ source
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            ITSM, PRB &amp; Cert Live
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-warning-text)] mt-1">
            {k.openMajorIncidentsCount} MI / {k.openProblemsCount} PRB
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.openIncidentsCount} inc · {k.openChangesCount} chg · {k.openCertTasksCount} cert
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Count-Only Reachability
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold font-mono text-[var(--color-text-primary)]">
              {k.tableReachabilityRawPercent}%
            </span>
            {k.exemptedTablesCount > 0 && (
              <span className="text-[11px] font-mono font-semibold text-[var(--color-action-primary)]">
                Adj: {k.tableReachabilityAdjustedPercent}%
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {k.catalogReachableCount}/{k.catalogTotalCount} reachable · 0 rows cached
          </div>
        </div>
      </section>

      {/* Live Aggregates Strip */}
      <section className="ui-surface rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] tabular-nums">
        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <MapPin className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span>Locations: <strong>{k.locationsCount}</strong></span>
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <Users className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span>Subscribers: <strong>{k.subscribersCount}</strong></span>
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-text-primary)]">
            <BookOpen className="w-3.5 h-3.5 text-[var(--color-link)]" />
            <span>KB: <strong>{k.knowledgeArticlesCount}</strong></span>
          </span>
          <span className="text-[var(--color-text-secondary)]">
            Assets: <strong>{k.assetsCount}</strong> · SW Installs: <strong>{k.softwareInstallsCount}</strong> · Licenses: <strong>{k.licensesCount}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowTableMatrix((v) => !v)}
            className="text-[11px] font-semibold text-[var(--color-link)] hover:underline whitespace-nowrap"
          >
            {showTableMatrix ? 'Hide Count-Only Matrix' : `Inspect Count-Only Table Matrix (${snapshot.ingestedTables.length})`}
          </button>
          <button
            type="button"
            onClick={onOpenPdiModal}
            className="text-[11px] font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] whitespace-nowrap"
          >
            Manage Exceptions
          </button>
        </div>
      </section>

      {/* Main Split: Live Paged Tasks (Left) + Live On-Demand Blast Radius (Right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: Live Paged ServiceNow Governance Tasks */}
        <div className="xl:col-span-7 ui-surface rounded-xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--color-warning-text)]" />
                <span>Live ServiceNow Task Queue (Zero-Copy Paged)</span>
                <span className="font-mono text-xs text-[var(--color-text-secondary)] tabular-nums">
                  ({totalMatching.toLocaleString()} matching)
                </span>
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Fetched on demand from ServiceNow per page ({limit} rows max) — nothing retained in server memory.
                {tasksTelemetry && (
                  <span className="ml-1 font-mono text-[var(--color-action-primary)]">
                    Last query: {tasksTelemetry.durationMs} ms · {tasksTelemetry.apiCallsCount} calls · {tasksTelemetry.rowsTransferred} rows
                  </span>
                )}
              </p>
            </div>

            <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Filter CI / task..."
                  className="ui-input pl-8 pr-2.5 py-1.5 rounded-lg text-[11px] w-40 sm:w-48"
                />
              </div>
              <button type="submit" className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold">
                Query
              </button>
            </form>
          </div>

          {/* Category Filter Tabs */}
          <div className="px-4 py-2.5 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] flex flex-wrap items-center gap-1.5">
            {ZERO_COPY_CATEGORIES.map(([key, label]) => {
              const cnt =
                key === 'all'
                  ? snapshot.totalTasksOpen
                  : snapshot.taskCounts[key] ?? 0;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleCategoryChange(key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap tabular-nums ${
                    taskCategory === key
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                  }`}
                >
                  {label} ({cnt.toLocaleString()})
                </button>
              );
            })}
          </div>

          {/* Live Task List */}
          <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
            {tasksLoading ? (
              <div className="p-8 text-center text-[var(--color-text-secondary)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--color-action-primary)]" />
                <span>Querying ServiceNow live queue...</span>
              </div>
            ) : tasks.length === 0 ? (
              <div className="p-8 text-center text-[var(--color-text-secondary)] space-y-1">
                <CheckCircle2 className="w-6 h-6 text-[var(--color-action-primary)] mx-auto" />
                <div>No matching open tasks returned from ServiceNow for this filter.</div>
              </div>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--color-bg-hover)] transition"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`font-mono uppercase font-bold px-1.5 py-0.5 rounded text-[10px] ${
                          task.severity === 'critical'
                            ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                            : task.severity === 'high'
                              ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                              : 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                        }`}
                      >
                        {task.severity}
                      </span>
                      <span className="font-mono text-[var(--color-text-secondary)]">{task.sourceTable}</span>
                      {task.recordNumber && (
                        <span className="font-mono text-[var(--color-link)] font-semibold">{task.recordNumber}</span>
                      )}
                      {task.state && (
                        <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">· {task.state}</span>
                      )}
                    </div>
                    <div className="font-bold text-[var(--color-text-primary)] truncate">
                      {task.ciName}{' '}
                      <span className="font-mono text-[10px] font-normal text-[var(--color-text-secondary)]">
                        ({task.ciClass})
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--color-text-secondary)]">{task.summary}</p>
                    <p className="text-[10px] font-mono text-[var(--color-action-primary)]">
                      Action: {task.recommendedAction}
                    </p>
                  </div>

                  {task.ciSysId && (
                    <button
                      type="button"
                      onClick={() => void loadLiveBlastRadius(task.ciSysId!)}
                      className="ui-btn-secondary px-2.5 py-1.5 rounded-lg font-semibold shrink-0 whitespace-nowrap"
                    >
                      Live Blast Radius
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-2.5 bg-[var(--color-bg-subtle)] border-t border-[var(--color-border-default)] flex items-center justify-between text-[11px] tabular-nums">
            <span className="text-[var(--color-text-secondary)] font-mono">
              Showing {tasks.length > 0 ? offset + 1 : 0}–{offset + tasks.length} of {totalMatching.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={offset === 0 || tasksLoading}
                onClick={() => handlePageChange(offset - limit)}
                className="ui-btn-secondary px-2.5 py-1 rounded-md font-semibold disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={tasks.length < limit || offset + tasks.length >= totalMatching || tasksLoading}
                onClick={() => handlePageChange(offset + limit)}
                className="ui-btn-secondary px-2.5 py-1 rounded-md font-semibold disabled:opacity-40"
              >
                Next Page
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT: Live On-Demand Blast Radius */}
        <div className="xl:col-span-5 ui-surface rounded-xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--color-danger-text)]" />
                <span>On-Demand Live Blast Radius</span>
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Queries 1–2 hop <code className="font-mono">cmdb_rel_ci</code> and active ITSM/ITOM records straight from ServiceNow.
              </p>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {/* CI Picker from latest query or manual sys_id */}
            <div className="space-y-2">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-secondary)] block font-semibold">
                Select Sample CI or Click Any Task CI
              </label>
              <select
                value={selectedCiSysId}
                onChange={(e) => void loadLiveBlastRadius(e.target.value)}
                disabled={snapshot.ciSearchOptions.length === 0}
                className="ui-input w-full rounded-lg px-3 py-2 text-xs"
              >
                {snapshot.ciSearchOptions.map((c) => (
                  <option key={c.sysId} value={c.sysId}>
                    Tier {c.tier} • {c.name} ({c.ciClass})
                  </option>
                ))}
              </select>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manualSysIdInput.trim()) void loadLiveBlastRadius(manualSysIdInput);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={manualSysIdInput}
                  onChange={(e) => setManualSysIdInput(e.target.value)}
                  placeholder="Or paste any 32-char ServiceNow sys_id..."
                  className="ui-input flex-1 rounded-lg px-2.5 py-1.5 text-[11px] font-mono"
                />
                <button type="submit" className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold">
                  Traverse
                </button>
              </form>
            </div>

            {blastLoading ? (
              <div className="py-8 text-center text-[var(--color-text-secondary)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--color-action-primary)]" />
                <span>Traversing live cmdb_rel_ci in ServiceNow...</span>
              </div>
            ) : blastError ? (
              <div className="p-3 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] text-[11px]">
                {blastError}
              </div>
            ) : blastResult ? (
              <div className="space-y-3.5 tabular-nums">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-3 py-2">
                  <div className="min-w-0">
                    <div className="font-bold text-[var(--color-text-primary)] truncate">{blastResult.rootCiName}</div>
                    <div className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                      {blastResult.ciClass} · Owner: {blastResult.owner || 'Unowned'} · Group: {blastResult.supportGroup || 'None'}
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--color-action-primary)] shrink-0">
                    {blastResult.telemetry.durationMs} ms · {blastResult.telemetry.apiCallsCount} calls · 0 cached
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">2-Hop Scope</div>
                    <div className="text-base font-bold font-mono text-[var(--color-warning-text)] mt-0.5">
                      {blastResult.affectedCisCount} CIs
                    </div>
                  </div>
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">Cascade Depth</div>
                    <div className="text-base font-bold font-mono text-[var(--color-text-primary)] mt-0.5">
                      {blastResult.maxCascadeDepth} Hops
                    </div>
                  </div>
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--color-text-secondary)]">KB Runbooks</div>
                    <div className="text-base font-bold font-mono text-[var(--color-action-primary)] mt-0.5">
                      {blastResult.knowledgeArticles.length}
                    </div>
                  </div>
                </div>

                {/* Upstream & Downstream Nodes */}
                <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-[var(--color-link)] flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Upstream Impacted CIs (1–2 Hops)
                    </span>
                    <span className="font-mono text-[var(--color-text-secondary)]">
                      {blastResult.upstreamCis.length}
                    </span>
                  </div>
                  {blastResult.upstreamCis.length === 0 ? (
                    <div className="text-[11px] text-[var(--color-text-secondary)] italic">
                      No upstream consumers found within 2 hops.
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {blastResult.upstreamCis.slice(0, 8).map((n) => (
                        <button
                          key={n.sysId}
                          type="button"
                          onClick={() => void loadLiveBlastRadius(n.sysId)}
                          className="ui-interactive w-full text-left px-2 py-1 rounded-md flex items-center justify-between text-[11px]"
                        >
                          <span className="truncate text-[var(--color-text-primary)] font-medium">
                            {n.name}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
                            Hop {n.hop} · {n.ciClass}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[var(--color-border-default)] text-[11px] font-semibold text-[#0a76db] dark:text-[#6fb5f7] flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      Downstream Dependencies (1–2 Hops)
                    </span>
                    <span className="font-mono text-[var(--color-text-secondary)]">
                      {blastResult.downstreamCis.length}
                    </span>
                  </div>
                  {blastResult.downstreamCis.length > 0 && (
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {blastResult.downstreamCis.slice(0, 6).map((n) => (
                        <button
                          key={n.sysId}
                          type="button"
                          onClick={() => void loadLiveBlastRadius(n.sysId)}
                          className="ui-interactive w-full text-left px-2 py-1 rounded-md flex items-center justify-between text-[11px]"
                        >
                          <span className="truncate text-[var(--color-text-primary)] font-medium">
                            {n.name}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
                            Hop {n.hop} · {n.ciClass}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Correlated Incidents / Alerts / Changes */}
                {(blastResult.activeIncidents.length > 0 ||
                  blastResult.openAlerts.length > 0 ||
                  blastResult.scheduledChanges.length > 0) && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/30 text-[11px] font-mono">
                    {blastResult.activeIncidents.length > 0 && (
                      <span className="text-[var(--color-danger-text)] flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        {blastResult.activeIncidents.length} Incident(s)
                      </span>
                    )}
                    {blastResult.openAlerts.length > 0 && (
                      <span className="text-[var(--color-warning-text)] flex items-center gap-1">
                        <Bell className="w-3 h-3" />
                        {blastResult.openAlerts.length} Alert(s)
                      </span>
                    )}
                    {blastResult.scheduledChanges.length > 0 && (
                      <span className="text-[var(--color-info-text)] flex items-center gap-1">
                        <GitPullRequest className="w-3 h-3" />
                        {blastResult.scheduledChanges.length} Change(s)
                      </span>
                    )}
                  </div>
                )}

                {blastResult.recommendedActions.length > 0 && (
                  <div className="space-y-1">
                    {blastResult.recommendedActions.map((act, idx) => (
                      <div
                        key={idx}
                        className="text-[11px] text-[var(--color-text-primary)] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-2.5 py-1.5"
                      >
                        {idx + 1}. {act}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Optional Count-Only CSDM 5.0 Hierarchy Matrix */}
      {showTableMatrix && (
        <section className="ui-surface rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[var(--color-border-default)] flex items-center gap-2">
            <Table2 className="w-4 h-4 text-[var(--color-action-primary)]" />
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Count-Only CSDM Hierarchy Matrix (Zero-Copy Reachability)
            </h2>
          </div>
          <div className="p-4">
            <CsdmHierarchyMatrix pdiConfig={virtualPdiConfig} />
          </div>
        </section>
      )}
    </div>
  );
};
