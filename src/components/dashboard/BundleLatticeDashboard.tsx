import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Search,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiIngestedTable } from '../../types/csdm';
import { BundleTableDef, CMDB_CSDM_BUNDLES, CmdbCsdmBundle } from '../../data/cmdbCsdmBundles';
import {
  computeBundleWaffleAndAnalysis,
  filterCisForBundle,
} from '../../services/waffleAnalysis';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import type { SafeServiceNowInstance } from '../../services/platformApi';

interface BundleLatticeDashboardProps {
  cis: ConfigurationItem[];
  relationships?: CiRelationship[];
  pdiConfig?: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  canConfigureServiceNow?: boolean;
  connectingPdi?: boolean;
  onInspectCi?: (ci: ConfigurationItem) => void;
  onNavigateToVisualizer?: () => void;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

type DimensionFilter = 'all' | 'region' | 'environment' | 'domain';

interface BreakdownGroup {
  label: string;
  count: number;
  percent: number;
  color: string;
}

const DOMAIN_LABELS: Record<string, string> = {
  sell_consume: 'Sell / Consume',
  design: 'Design',
  manage_technical_services: 'Manage Technical Services',
  operate: 'Operate',
  foundation: 'Foundation',
};

const ENVIRONMENT_LABELS: Record<string, string> = {
  production: 'Production',
  staging: 'Staging',
  development: 'Development',
  dr: 'Disaster Recovery',
  unspecified: 'Unspecified',
};

const BAR_COLORS = ['#ff4624', '#7c5cfc', '#d946ef'];

function formatCategoryLabel(category: string): string {
  return category
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function groupByDimension(cis: ConfigurationItem[], dimension: DimensionFilter): BreakdownGroup[] {
  if (cis.length === 0) return [];
  const counts = new Map<string, number>();

  for (const ci of cis) {
    let key: string;
    if (dimension === 'region') {
      key = ci.region?.trim() || 'Unspecified region';
    } else if (dimension === 'environment') {
      key = ENVIRONMENT_LABELS[ci.environment] || formatCategoryLabel(ci.environment || 'unspecified');
    } else if (dimension === 'domain') {
      key = DOMAIN_LABELS[ci.domain] || formatCategoryLabel(ci.domain);
    } else {
      key = formatCategoryLabel(ci.category);
    }
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count], idx) => ({
      label,
      count,
      percent: Math.round((count / cis.length) * 1000) / 10,
      color: BAR_COLORS[idx % BAR_COLORS.length],
    }));
}

export const BundleLatticeDashboard: React.FC<BundleLatticeDashboardProps> = ({
  cis = [],
  relationships = [],
  pdiConfig,
  activeInstance = null,
  canConfigureServiceNow = false,
  connectingPdi = false,
  onNavigateToVisualizer,
  onTestOrConnect,
  onOpenAdminServiceNow,
}) => {
  const [selectedBundleKey, setSelectedBundleKey] = useState<string>('all');
  const [activeDimension, setActiveDimension] = useState<DimensionFilter>('region');
  const [showDataTable, setShowDataTable] = useState(false);
  const [tableSearch, setTableSearch] = useState('');
  const [tableStageFilter, setTableStageFilter] = useState<'all' | 'Crawl' | 'Walk' | 'Run' | 'Fly'>('all');

  const isConnected = Boolean(pdiConfig?.connected);

  // Lookup map of live ingested tables from the connected ServiceNow instance
  const tableMap = useMemo(() => {
    const map = new Map<string, PdiIngestedTable>();
    if (pdiConfig?.ingestedTables) {
      for (const t of pdiConfig.ingestedTables) {
        map.set(t.name.toLowerCase(), t);
      }
    }
    return map;
  }, [pdiConfig?.ingestedTables]);

  const activeBundle = useMemo(() => {
    return CMDB_CSDM_BUNDLES.find((b) => b.key === selectedBundleKey) || CMDB_CSDM_BUNDLES[0];
  }, [selectedBundleKey]);

  // Combine static bundle catalog tables with dynamically discovered Custom (u_*) and Foundation tables
  const effectiveBundleTables = useMemo<BundleTableDef[]>(() => {
    const base = [...activeBundle.tables];
    const seen = new Set(base.map((t) => t.name.toLowerCase()));
    if ((activeBundle.key === 'all' || activeBundle.key === 'csdm_foundation') && pdiConfig?.ingestedTables) {
      for (const ing of pdiConfig.ingestedTables) {
        const lower = ing.name.toLowerCase();
        if (seen.has(lower)) continue;
        const isCustom = lower.startsWith('u_') || ing.module === 'custom';
        const isFoundation = ing.module === 'csdm_foundation';
        if ((activeBundle.key === 'all' && (isCustom || isFoundation || ing.discoveredViaScan)) || (activeBundle.key === 'csdm_foundation' && isFoundation)) {
          seen.add(lower);
          base.push({
            name: ing.name,
            label: ing.label || (isCustom ? `Custom Extension (${ing.name})` : ing.name),
            parentClass: isCustom ? 'Custom Extension (u_*)' : 'Foundation / Discovered',
            primaryKeyRules: ['sys_id', 'name'],
            csdmStage: isFoundation ? 'Crawl' : 'Walk',
            description: isCustom
              ? 'Customer-specific u_* table registered dynamically via zero-copy schema discovery.'
              : 'Discovered foundation or governance table tracked from connected instance.',
          });
        }
      }
    }
    return base;
  }, [activeBundle, pdiConfig?.ingestedTables]);

  // Compute live verification, strength/weakness diagnostics and breakdown metrics
  const analysis = useMemo(() => {
    return computeBundleWaffleAndAnalysis({
      cis,
      relationships,
      bundleKey: activeBundle.key,
      bundleTables: effectiveBundleTables,
      ingestedTables: pdiConfig?.ingestedTables,
    });
  }, [cis, relationships, activeBundle.key, effectiveBundleTables, pdiConfig?.ingestedTables]);

  const bundleMetrics = useMemo(() => {
    const relevantCis = filterCisForBundle(cis, activeBundle.key);
    const groups = groupByDimension(relevantCis, activeDimension);
    return {
      ...analysis,
      primaryGroup: groups[0] || null,
      secondaryGroup: groups[1] || null,
      barItems: groups.slice(0, 3),
      populatedTableCount: analysis.populatedBundleTablesCount,
      scannedTableCount: analysis.scannedBundleTablesCount,
    };
  }, [analysis, cis, activeBundle.key, activeDimension]);

  const waffleCells = analysis.cells;

  const filteredTables = useMemo(() => {
    return effectiveBundleTables.filter((t) => {
      const matchSearch =
        tableSearch.trim() === '' ||
        t.name.toLowerCase().includes(tableSearch.toLowerCase()) ||
        t.label.toLowerCase().includes(tableSearch.toLowerCase()) ||
        t.parentClass.toLowerCase().includes(tableSearch.toLowerCase());
      const matchStage = tableStageFilter === 'all' || t.csdmStage === tableStageFilter;
      return matchSearch && matchStage;
    });
  }, [effectiveBundleTables, tableSearch, tableStageFilter]);

  const primaryFilledCells = bundleMetrics.primaryGroup
    ? Math.max(1, Math.round((bundleMetrics.primaryGroup.percent / 100) * 56))
    : 0;
  const secondaryFilledCells = bundleMetrics.secondaryGroup
    ? Math.max(1, Math.round((bundleMetrics.secondaryGroup.percent / 100) * 56))
    : 0;

  return (
    <div className="flex-1 flex flex-col overflow-y-auto bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] select-text">
      {/* Top Header & Bundle Selector Bar */}
      <div className="px-4 sm:px-6 py-4 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] shrink-0 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-link)] font-bold px-2 py-0.5 rounded bg-[var(--color-link)]/10 border border-[var(--color-link)]/20">
                {activeBundle.scopeBadge}
              </span>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--color-text-primary)]">
                CMDB &amp; CSDM Bundle Explorer
              </h1>
            </div>
            <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
              Live CI verification completeness, ownership coverage and ServiceNow table inventory across CMDB and CSDM layers.
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-[var(--color-border-strong)] p-0.5 bg-[var(--color-bg-subtle)] self-start sm:self-auto text-xs font-medium">
            {([
              { id: 'all', label: 'All' },
              { id: 'region', label: 'Region' },
              { id: 'environment', label: 'Environment' },
              { id: 'domain', label: 'CSDM Layer' },
            ] as const).map((dim) => (
              <button
                key={dim.id}
                type="button"
                onClick={() => setActiveDimension(dim.id)}
                className={`px-3 py-1 rounded-md transition cursor-pointer ${
                  activeDimension === dim.id
                    ? 'bg-[#111827] text-white font-semibold shadow-xs dark:bg-white dark:text-[#111827]'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {dim.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bundle Tabs Selector */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs scrollbar-none">
          {CMDB_CSDM_BUNDLES.map((bundle) => {
            const isSelected = bundle.key === selectedBundleKey;
            return (
              <button
                key={bundle.id}
                type="button"
                onClick={() => setSelectedBundleKey(bundle.key)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap font-medium transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  isSelected
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] font-semibold shadow-sm'
                    : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border border-[var(--color-border-default)]'
                }`}
              >
                <span className="text-[10px] font-mono uppercase px-1 py-0.2 rounded bg-black/10 dark:bg-white/10">
                  {bundle.category}
                </span>
                <span>{bundle.shortTitle}</span>
                <span className="text-[10px] opacity-75 font-mono">({bundle.tables.length})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Live Bundle Telemetry Canvas */}
      <div className="p-4 sm:p-6 max-w-[1280px] w-full mx-auto space-y-6">
        <div className="rounded-2xl border border-[var(--color-border-strong)] bg-[#e8e9ef] dark:bg-[#111a21] p-5 sm:p-8 shadow-xs text-[var(--color-text-primary)] space-y-6 transition-all">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: 10x10 Verification Waffle (strictly proportional to live CIs) */}
            <div className="lg:col-span-5 flex flex-col items-start space-y-4">
              <div className="inline-grid grid-cols-10 gap-1 sm:gap-1.5 p-3 rounded-xl bg-white/60 dark:bg-black/20 border border-[var(--color-border-default)] shadow-xs">
                {waffleCells.map((cell) => {
                  const isVerified = cell.type === 'verified';
                  const isPartial = cell.type === 'partial';
                  const isIncomplete = cell.type === 'incomplete';
                  return (
                    <div
                      key={cell.id}
                      title={
                        cell.type === 'empty'
                          ? 'No live ServiceNow CIs loaded'
                          : `${cell.id + 1}% · ${
                              isVerified
                                ? 'Verified (owner, operational & linked)'
                                : isPartial
                                  ? 'Partial attributes'
                                  : 'Incomplete attributes'
                            }`
                      }
                      className={`w-5 h-5 sm:w-6 sm:h-6 rounded-xs transition-transform duration-150 ${
                        isVerified
                          ? 'bg-[#7c5cfc] border border-[#6947eb]'
                          : isPartial
                            ? 'border border-[#7c5cfc] bg-[repeating-linear-gradient(45deg,#7c5cfc_0,#7c5cfc_1.5px,transparent_1.5px,transparent_4.5px)] opacity-90'
                            : isIncomplete
                              ? 'border border-[var(--color-border-strong)] bg-white/70 dark:bg-white/10'
                              : 'border border-dashed border-[var(--color-border-default)] bg-white/30 dark:bg-white/5'
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--color-text-secondary)] font-medium pt-1">
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-xs bg-[#7c5cfc] border border-[#6947eb] shrink-0" />
                  <span>
                    Verified {bundleMetrics.total > 0 ? `${bundleMetrics.verifiedRaw} (${bundleMetrics.verifiedPct}%)` : '0'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-xs border border-[#7c5cfc] bg-[repeating-linear-gradient(45deg,#7c5cfc_0,#7c5cfc_1.5px,transparent_1.5px,transparent_4.5px)] shrink-0" />
                  <span>
                    Partial {bundleMetrics.total > 0 ? `${bundleMetrics.partialRaw} (${bundleMetrics.partialPct}%)` : '0'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-xs border border-[var(--color-border-strong)] bg-white/60 dark:bg-white/10 shrink-0" />
                  <span>
                    Incomplete {bundleMetrics.total > 0 ? `${bundleMetrics.incompleteRaw} (${bundleMetrics.incompletePct}%)` : '0'}
                  </span>
                </div>
              </div>
            </div>

            {/* Middle: Exact Live Metric or Disconnected State */}
            <div className="lg:col-span-3 flex flex-col justify-center items-start lg:items-center text-left lg:text-center py-2 lg:py-6">
              {bundleMetrics.total > 0 ? (
                <>
                  <div className="text-6xl sm:text-7xl md:text-8xl font-bold font-sans tracking-tight text-[var(--color-text-primary)] leading-none tabular-nums">
                    {bundleMetrics.verifiedPct}%
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--color-text-secondary)] mt-3 max-w-[240px] font-medium leading-relaxed">
                    {bundleMetrics.verifiedRaw.toLocaleString()} of {bundleMetrics.total.toLocaleString()} live CIs satisfy owner, operational status{activeBundle.key === 'csdm_foundation' ? ' and environment checks' : ' and dependency links'}.
                  </p>
                  <div className="mt-2 inline-flex items-center gap-2 text-[11px] font-mono font-bold text-[var(--color-link)]">
                    <span>GRADE {analysis.grade}</span>
                    <span>·</span>
                    <span>{analysis.ownerCoveragePct}% OWNED</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-6xl sm:text-7xl font-bold font-sans tracking-tight text-[var(--color-text-secondary)] leading-none">
                    —
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--color-text-secondary)] mt-3 max-w-[240px] font-medium leading-relaxed">
                    {isConnected
                      ? 'No live Configuration Items in this bundle matched the current scan.'
                      : 'Connect and scan a ServiceNow instance to measure live bundle verification.'}
                  </p>
                  {!isConnected && pdiConfig && (
                    <div className="mt-4 flex justify-center">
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
                </>
              )}
            </div>

            {/* Right: Live Dimension Breakdowns */}
            <div className="lg:col-span-4 flex flex-col space-y-5">
              {bundleMetrics.total > 0 && bundleMetrics.primaryGroup ? (
                <>
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--color-text-primary)] flex items-center justify-between">
                      <span>
                        {bundleMetrics.primaryGroup.label} · {bundleMetrics.primaryGroup.count.toLocaleString()} ({bundleMetrics.primaryGroup.percent}%)
                      </span>
                    </div>
                    <div className="inline-grid grid-cols-14 gap-1 p-2 rounded-lg bg-white/60 dark:bg-black/20 border border-[var(--color-border-default)]">
                      {Array.from({ length: 56 }).map((_, i) => (
                        <div
                          key={i}
                          className={`w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-xs ${
                            i < primaryFilledCells
                              ? 'bg-[#ff4624] border border-[#e03a1a]'
                              : 'bg-black/5 dark:bg-white/5'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {bundleMetrics.secondaryGroup && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-[var(--color-text-primary)] flex items-center justify-between">
                        <span>
                          {bundleMetrics.secondaryGroup.label} · {bundleMetrics.secondaryGroup.count.toLocaleString()} ({bundleMetrics.secondaryGroup.percent}%)
                        </span>
                      </div>
                      <div className="inline-grid grid-cols-14 gap-1 p-2 rounded-lg bg-white/60 dark:bg-black/20 border border-[var(--color-border-default)]">
                        {Array.from({ length: 56 }).map((_, i) => (
                          <div
                            key={i}
                            className={`w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-xs ${
                              i < secondaryFilledCells
                                ? 'bg-[#111827] dark:bg-white/90 border border-black/40 dark:border-white/40'
                                : 'bg-black/5 dark:bg-white/5'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {bundleMetrics.barItems.length > 0 && (
                    <div className="pt-2">
                      <div className="h-32 flex items-end gap-2 border-b border-[var(--color-border-strong)] pb-1 px-1">
                        {bundleMetrics.barItems.map((bar, idx) => (
                          <div key={idx} className="flex-1 flex flex-col items-center h-full justify-end">
                            <span className="text-[10px] font-mono font-bold text-[var(--color-text-primary)] mb-1">
                              {bar.percent}%
                            </span>
                            <div
                              style={{
                                height: `${Math.max(4, Math.round((bar.percent / 100) * 80))}%`,
                                backgroundColor: bar.color,
                              }}
                              className="w-full rounded-t-xs transition-all duration-300 shadow-xs"
                            />
                            <span className="text-[10px] font-mono text-[var(--color-text-secondary)] mt-1 truncate max-w-full" title={bar.label}>
                              {bar.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] bg-white/40 dark:bg-black/20 p-5 text-xs text-[var(--color-text-secondary)] space-y-1.5">
                  <div className="font-semibold text-[var(--color-text-primary)]">
                    No live dimension breakdown available
                  </div>
                  <p className="leading-relaxed">
                    Regional, environment and CSDM layer distributions are calculated directly from live scanned Configuration Items.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Divider, Source Summary and Data Table Toggle */}
          <div className="pt-4 border-t border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-xs font-mono font-bold tracking-wider text-[var(--color-text-secondary)] uppercase">
                {activeBundle.title}
              </div>
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                {activeBundle.subtitle}
              </p>
              <p className="text-[11px] font-mono text-[var(--color-text-secondary)] tabular-nums">
                {isConnected
                  ? `Source: Live ServiceNow telemetry${pdiConfig?.instanceUrl ? ` (${pdiConfig.instanceUrl})` : ''} · n = ${bundleMetrics.total.toLocaleString()} live CIs · ${bundleMetrics.totalLiveTableRows.toLocaleString()} synced rows across ${bundleMetrics.populatedTableCount}/${effectiveBundleTables.length} tables (${analysis.discoveredCustomTables.length} custom u_* · ${analysis.discoveredFoundationTables.length} foundation).`
                  : `Source: Reference ServiceNow schema catalog (${effectiveBundleTables.length} tables) · No live ServiceNow instance connected (n = 0).`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowDataTable(!showDataTable)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--color-border-strong)] bg-white/80 dark:bg-black/30 hover:bg-white dark:hover:bg-black/50 text-[var(--color-text-primary)] shadow-xs transition cursor-pointer self-start sm:self-auto shrink-0"
            >
              <Table2 className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              <span>{showDataTable ? 'Hide data table ↑' : 'Show data table ↓'}</span>
            </button>
          </div>

          {/* Expandable Data Table (ServiceNow CMDB & CSDM Tables) */}
          {showDataTable && (
            <div className="pt-4 border-t border-[var(--color-border-default)] space-y-3 animate-in fade-in duration-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/70 dark:bg-black/30 p-3 rounded-xl border border-[var(--color-border-default)]">
                <div className="flex items-center gap-2 flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] shrink-0" />
                  <input
                    type="search"
                    placeholder="Search table name, label or parent class..."
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    className="ui-input w-full text-xs py-1 px-2 rounded-lg"
                  />
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[var(--color-text-secondary)] font-medium">CSDM Stage:</span>
                  {(['all', 'Crawl', 'Walk', 'Run', 'Fly'] as const).map((stage) => (
                    <button
                      key={stage}
                      type="button"
                      onClick={() => setTableStageFilter(stage)}
                      className={`px-2 py-1 rounded text-[11px] font-semibold transition cursor-pointer ${
                        tableStageFilter === stage
                          ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                          : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                      }`}
                    >
                      {stage}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[var(--color-border-default)] bg-white/90 dark:bg-black/40 shadow-xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] text-[11px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">
                      <th className="py-2.5 px-3">ServiceNow Table</th>
                      <th className="py-2.5 px-3">Class &amp; Domain</th>
                      <th className="py-2.5 px-3">Parent Class</th>
                      <th className="py-2.5 px-3">CSDM Stage</th>
                      <th className="py-2.5 px-3">IRE Keys</th>
                      <th className="py-2.5 px-3 text-right">Discovered Rows</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border-default)]">
                    {filteredTables.map((table) => {
                      const ingested = tableMap.get(table.name.toLowerCase());
                      const wasScanned = Boolean(ingested && ingested.status !== 'pending');
                      const isError = ingested?.status === 'error';
                      const isAclRestricted =
                        isError && (ingested?.reachability === 'acl_restricted' || ingested?.httpStatus === 403);
                      const rowCount = ingested?.status === 'synced' ? ingested.recordCount : null;

                      return (
                        <tr
                          key={table.name}
                          className="hover:bg-[var(--color-bg-hover)] transition-colors group"
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-[var(--color-link)]">
                            {table.name}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-[var(--color-text-primary)]">
                            <div>{table.label}</div>
                            <div className="text-[10px] text-[var(--color-text-secondary)] line-clamp-1">
                              {table.description}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--color-text-secondary)]">
                            {table.parentClass}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide uppercase ${
                                table.csdmStage === 'Crawl'
                                  ? 'bg-[var(--color-action-primary)]/10 text-[var(--color-action-primary)]'
                                  : table.csdmStage === 'Walk'
                                    ? 'bg-[#0a76db]/10 text-[#0a76db] dark:text-[#6fb5f7]'
                                    : table.csdmStage === 'Run'
                                      ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {table.csdmStage}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] font-mono text-[var(--color-text-secondary)]">
                            {table.primaryKeyRules.join(', ')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[var(--color-text-primary)]">
                            {rowCount !== null ? rowCount.toLocaleString() : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {!isConnected || !wasScanned ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                                {isConnected ? 'Not scanned' : 'Not connected'}
                              </span>
                            ) : isAclRestricted ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                ACL Restricted
                              </span>
                            ) : isError ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/10 text-red-600 dark:text-red-400">
                                Unavailable
                              </span>
                            ) : rowCount && rowCount > 0 ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--color-action-primary)]/10 text-[var(--color-action-primary)]">
                                Populated
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                Empty (0 rows)
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--color-text-secondary)] px-1">
                <span>
                  Showing {filteredTables.length} of {effectiveBundleTables.length} tables in {activeBundle.shortTitle}
                </span>
                {onNavigateToVisualizer && (
                  <button
                    type="button"
                    onClick={onNavigateToVisualizer}
                    className="text-[var(--color-link)] hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <span>Inspect full CSDM dependency graph</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Strength & Weakness Analysis Card */}
        <section className="ui-surface rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--color-border-default)] pb-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                <span>CMDB &amp; CSDM Strength &amp; Weakness Analysis</span>
              </h2>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">{analysis.summary}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--color-text-secondary)]">
              <span>Grade: <strong className="text-[var(--color-text-primary)]">{analysis.grade}</strong></span>
              <span>Owned: <strong className="text-[var(--color-text-primary)]">{analysis.ownerCoveragePct}%</strong></span>
              <span>Operational: <strong className="text-[var(--color-text-primary)]">{analysis.operationalCoveragePct}%</strong></span>
              <span>Linked: <strong className="text-[var(--color-text-primary)]">{analysis.linkedCoveragePct}%</strong></span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-4 space-y-2.5">
              <div className="text-xs font-bold text-[var(--color-success-text)] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Verified Strengths ({analysis.strengths.length})</span>
              </div>
              {analysis.strengths.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Connect a ServiceNow instance to surface verified strengths across CMDB and CSDM tiers.
                </p>
              ) : (
                <div className="space-y-2">
                  {analysis.strengths.map((item) => (
                    <div
                      key={item.title}
                      className="rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--color-text-primary)]">{item.title}</span>
                        <span className="text-[11px] font-mono font-bold text-[var(--color-success-text)] tabular-nums">
                          {item.metric}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">{item.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-4 space-y-2.5">
              <div className="text-xs font-bold text-[var(--color-warning-text)] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                <span>Identified Weaknesses &amp; Remediation ({analysis.weaknesses.length})</span>
              </div>
              {analysis.weaknesses.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  No major CMDB or CSDM weaknesses detected in this bundle scope.
                </p>
              ) : (
                <div className="space-y-2">
                  {analysis.weaknesses.map((item) => (
                    <div
                      key={item.title}
                      className="rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--color-text-primary)]">{item.title}</span>
                        <span
                          className={`text-[11px] font-mono font-bold tabular-nums ${
                            item.severity === 'critical'
                              ? 'text-[var(--color-danger-text)]'
                              : 'text-[var(--color-warning-text)]'
                          }`}
                        >
                          {item.metric}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
                        <strong className="text-[var(--color-text-primary)]">Action: </strong>
                        {item.remediation}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
