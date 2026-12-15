import React from 'react';
import {
  Activity,
  Database,
  Gauge,
  Radar,
  RefreshCw,
  Zap,
} from 'lucide-react';
import {
  PdiExecutionMode,
  PdiModeBenchmarkMetrics,
  ZeroCopySnapshotResponse,
} from '../../types/csdm';

interface ModeComparisonBenchmarkPanelProps {
  activeMode: PdiExecutionMode;
  onSelectMode: (mode: PdiExecutionMode) => void;
  scanBenchmark: PdiModeBenchmarkMetrics | null;
  zeroCopySnapshot: ZeroCopySnapshotResponse | null;
  scanningPdi: boolean;
  runningZeroCopy: boolean;
  runningBenchmark: boolean;
  canRunPdi: boolean;
  onRunScanPdi: () => void;
  onRunZeroCopy: () => void;
  onRunDualBenchmark: () => void;
}

function fmtNum(v: number | null | undefined, suffix = ''): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${v.toLocaleString()}${suffix}`;
}

export const ModeComparisonBenchmarkPanel: React.FC<ModeComparisonBenchmarkPanelProps> = ({
  activeMode,
  onSelectMode,
  scanBenchmark,
  zeroCopySnapshot,
  scanningPdi,
  runningZeroCopy,
  runningBenchmark,
  canRunPdi,
  onRunScanPdi,
  onRunZeroCopy,
  onRunDualBenchmark,
}) => {
  const zcBench = zeroCopySnapshot?.benchmark || null;
  const busy = scanningPdi || runningZeroCopy || runningBenchmark;

  const deltaMs =
    scanBenchmark && zcBench ? zcBench.durationMs - scanBenchmark.durationMs : null;
  const speedRatio =
    scanBenchmark && zcBench && zcBench.durationMs > 0
      ? Math.round((scanBenchmark.durationMs / zcBench.durationMs) * 10) / 10
      : null;

  return (
    <section className="ui-surface rounded-xl overflow-hidden">
      {/* Mode Switcher & Benchmark Header */}
      <div className="p-4 border-b border-[var(--color-border-default)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Gauge className="w-4 h-4 text-[var(--color-action-primary)]" />
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Telemetry Evaluation Mode &amp; Side-by-Side Benchmark
            </h2>
          </div>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Switch between Option 1 (in-memory cached Scan PDI) and Option 2 (Stateless Zero-Copy live ServiceNow queries) to compare latency, wire payload and KPI accuracy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Segmented Mode Selector */}
          <div
            role="tablist"
            aria-label="ServiceNow telemetry execution mode"
            className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'cached_scan'}
              onClick={() => onSelectMode('cached_scan')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                activeMode === 'cached_scan'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Option 1: Scan PDI (Cached)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'stateless_zero_copy'}
              onClick={() => onSelectMode('stateless_zero_copy')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                activeMode === 'stateless_zero_copy'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Option 2: Stateless Zero-Copy</span>
            </button>
          </div>

          {canRunPdi && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={onRunScanPdi}
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <Radar className={`w-3.5 h-3.5 ${scanningPdi ? 'animate-spin' : ''}`} />
                <span>{scanningPdi ? 'Scanning...' : 'Run Scan PDI'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onRunZeroCopy}
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <Zap className={`w-3.5 h-3.5 text-[var(--color-action-primary)] ${runningZeroCopy ? 'animate-pulse' : ''}`} />
                <span>{runningZeroCopy ? 'Querying Live...' : 'Run Zero-Copy'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onRunDualBenchmark}
                className="ui-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${runningBenchmark ? 'animate-spin' : ''}`} />
                <span>{runningBenchmark ? 'Benchmarking...' : 'Run Side-by-Side Test'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Comparison Matrix (shown when either Option 1 or Option 2 has been measured) */}
      {(scanBenchmark || zcBench) ? (
        <div className="p-4 space-y-3">
          <div className="ui-table-scroll border border-[var(--color-border-default)] rounded-lg">
            <table className="w-full text-left border-collapse text-[11px] tabular-nums">
              <thead>
                <tr className="bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
                  <th className="py-2 px-3 font-semibold">Evaluation Metric</th>
                  <th className="py-2 px-3 font-semibold">
                    Option 1 · Scan PDI (Cached)
                    {scanBenchmark && (
                      <span className="block font-mono text-[10px] font-normal">
                        {scanBenchmark.measuredAt}
                      </span>
                    )}
                  </th>
                  <th className="py-2 px-3 font-semibold">
                    Option 2 · Stateless Zero-Copy
                    {zcBench && (
                      <span className="block font-mono text-[10px] font-normal">
                        {zcBench.measuredAt}
                      </span>
                    )}
                  </th>
                  <th className="py-2 px-3 font-semibold">Delta &amp; Architectural Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-default)]">
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Execution Latency</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(scanBenchmark?.durationMs, ' ms')}</td>
                  <td className="py-2 px-3 font-mono text-[var(--color-action-primary)] font-semibold">
                    {fmtNum(zcBench?.durationMs, ' ms')}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    {deltaMs !== null
                      ? deltaMs < 0
                        ? `Zero-Copy ${Math.abs(deltaMs).toLocaleString()} ms faster (${speedRatio}x)`
                        : `Scan PDI ${deltaMs.toLocaleString()} ms faster`
                      : 'Run both options to measure latency delta'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">ServiceNow API Calls</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(scanBenchmark?.apiCallsCount)}</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(zcBench?.apiCallsCount)}</td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Option 1 pages full tables; Option 2 uses /api/now/stats/* pushdown
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Raw Rows Over Wire / Payload</td>
                  <td className="py-2 px-3 font-mono">
                    {scanBenchmark
                      ? `${scanBenchmark.rowsTransferred.toLocaleString()} rows (${scanBenchmark.approxPayloadKb} KB)`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 font-mono text-[var(--color-action-primary)] font-semibold">
                    {zcBench
                      ? `${zcBench.rowsTransferred.toLocaleString()} rows (${zcBench.approxPayloadKb} KB)`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Option 2 transfers only visible task pages &amp; picker summary
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Server Cached Rows (Memory)</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(scanBenchmark?.cachedInMemoryRows)}</td>
                  <td className="py-2 px-3 font-mono text-[var(--color-action-primary)] font-bold">
                    {zcBench ? '0 rows (stateless)' : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Zero-Copy persists zero CI or relationship records
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Total CIs Evaluated</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(scanBenchmark?.totalCisEvaluated)}</td>
                  <td className="py-2 px-3 font-mono font-semibold">{fmtNum(zcBench?.totalCisEvaluated)}</td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Option 1 limited by table read caps; Option 2 counts 100% of cmdb_ci
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Relationships Evaluated</td>
                  <td className="py-2 px-3 font-mono">{fmtNum(scanBenchmark?.totalRelationshipsEvaluated)}</td>
                  <td className="py-2 px-3 font-mono font-semibold">{fmtNum(zcBench?.totalRelationshipsEvaluated)}</td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Full cmdb_rel_ci table count vs synced edge cache
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Completeness %</td>
                  <td className="py-2 px-3 font-mono">
                    {scanBenchmark?.completenessPercent !== null && scanBenchmark?.completenessPercent !== undefined
                      ? `${scanBenchmark.completenessPercent}%`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 font-mono">
                    {zcBench?.completenessPercent !== null && zcBench?.completenessPercent !== undefined
                      ? `${zcBench.completenessPercent}%`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Option 1 includes subclass environment &amp; criticality; Option 2 evaluates owned_by + group/cost across all CIs
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Missing Owners / Stale &gt;90d</td>
                  <td className="py-2 px-3 font-mono">
                    {scanBenchmark
                      ? `${scanBenchmark.missingOwnerCount.toLocaleString()} unowned · ${scanBenchmark.staleOver90dCount.toLocaleString()} stale`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 font-mono">
                    {zcBench
                      ? `${zcBench.missingOwnerCount.toLocaleString()} unowned · ${zcBench.staleOver90dCount.toLocaleString()} stale`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Identical ServiceNow sys_updated_on &amp; owned_by criteria
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Open Dedup / Incidents / PRB / CHG</td>
                  <td className="py-2 px-3 font-mono">
                    {scanBenchmark
                      ? `${scanBenchmark.openDedupTasksCount} dup · ${scanBenchmark.openIncidentsCount} inc · ${scanBenchmark.openProblemsCount} prb · ${scanBenchmark.openChangesCount} chg`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 font-mono">
                    {zcBench
                      ? `${zcBench.openDedupTasksCount} dup · ${zcBench.openIncidentsCount} inc · ${zcBench.openProblemsCount} prb · ${zcBench.openChangesCount} chg`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Live open queue counts directly from ServiceNow task tables
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-[var(--color-text-primary)]">Table Reachability (Raw / Adj.)</td>
                  <td className="py-2 px-3 font-mono">
                    {scanBenchmark?.tableReachabilityRawPercent !== null && scanBenchmark?.tableReachabilityRawPercent !== undefined
                      ? `${scanBenchmark.tableReachabilityRawPercent}% (${scanBenchmark.reachableTablesCount}/${scanBenchmark.catalogTablesCount}) · Adj ${scanBenchmark.tableReachabilityAdjustedPercent}%`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 font-mono">
                    {zcBench?.tableReachabilityRawPercent !== null && zcBench?.tableReachabilityRawPercent !== undefined
                      ? `${zcBench.tableReachabilityRawPercent}% (${zcBench.reachableTablesCount}/${zcBench.catalogTablesCount}) · Adj ${zcBench.tableReachabilityAdjustedPercent}%`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-[var(--color-text-secondary)]">
                    Zero-Copy checks reachability count-only without pulling sample rows
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {zeroCopySnapshot?.accuracyNotes && zeroCopySnapshot.accuracyNotes.length > 0 && (
            <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                <span>Accuracy &amp; Roadmap Trade-off Notes</span>
              </div>
              <ul className="space-y-0.5 text-[11px] text-[var(--color-text-secondary)] list-disc pl-4">
                {zeroCopySnapshot.accuracyNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="px-4 py-3 text-[11px] text-[var(--color-text-secondary)]">
          Run <strong className="text-[var(--color-text-primary)]">Run Scan PDI</strong>,{' '}
          <strong className="text-[var(--color-text-primary)]">Run Zero-Copy</strong>, or{' '}
          <strong className="text-[var(--color-text-primary)]">Run Side-by-Side Test</strong> to populate live latency and accuracy metrics for both architectures.
        </div>
      )}
    </section>
  );
};
