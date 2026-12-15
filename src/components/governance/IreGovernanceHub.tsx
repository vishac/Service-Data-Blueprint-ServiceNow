import React, { useState, useMemo, useEffect } from 'react';
import {
  DeDuplicationTask,
  HealthIssueItem,
  DataManagerPolicy,
  UserRole,
  ConfigurationItem,
  CiRelationship,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import { INITIAL_PDI_CONFIG } from '../../data/cmdbGovernanceData';
import { CustomerTableExceptionRecord, EnterpriseUser } from '../../types/enterprise';
import { CustomerWithStats, reviewTableException } from '../../services/enterpriseApi';
import { computeCsdmKpis } from '../../services/csdmKpis';
import { remediateHealthIssueApi, remediateDedupTaskApi, evaluateLiveIrePayloadApi } from '../../services/api';
import {
  ShieldCheck,
  GitMerge,
  AlertTriangle,
  Settings,
  Layers,
  CheckCircle2,
  Play,
  Sparkles,
  Database,
  Table2,
  XCircle,
  GitBranch,
} from 'lucide-react';
import { CsdmBrutalReadinessView } from './CsdmBrutalReadinessView';
import { ROLE_PERMISSIONS_MATRIX } from '../../types/enterprise';
import type { SafeServiceNowInstance } from '../../services/platformApi';

interface IreGovernanceHubProps {
  userRole: UserRole;
  cis?: ConfigurationItem[];
  relationships?: CiRelationship[];
  pdiConfig?: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  connectingPdi?: boolean;
  operationalData?: PdiOperationalData;
  syncedDedupTasks?: DeDuplicationTask[];
  syncedDataPolicies?: DataManagerPolicy[];
  syncedHealthIssues?: HealthIssueItem[];
  tableExceptions?: CustomerTableExceptionRecord[];
  customers?: CustomerWithStats[];
  currentUser?: EnterpriseUser | null;
  onOpenPdiModal?: () => void;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
  onDataChanged?: () => Promise<void>;
}

export const IreGovernanceHub: React.FC<IreGovernanceHubProps> = ({
  cis = [],
  relationships = [],
  pdiConfig = INITIAL_PDI_CONFIG,
  activeInstance = null,
  connectingPdi = false,
  operationalData,
  syncedDedupTasks = [],
  syncedDataPolicies = [],
  syncedHealthIssues = [],
  tableExceptions = [],
  customers = [],
  currentUser,
  onOpenPdiModal,
  onTestOrConnect,
  onOpenAdminServiceNow,
  onDataChanged,
}) => {
  const [activeTab, setActiveTab] = useState<
    | 'staleness_orphans'
    | 'dedup'
    | 'ire_rules'
    | 'reconciliation'
    | 'data_manager'
    | 'table_exceptions'
    | 'csdm_readiness'
  >('staleness_orphans');

  const [dedupTasks, setDedupTasks] = useState<DeDuplicationTask[]>(syncedDedupTasks);
  const [healthIssues, setHealthIssues] = useState<HealthIssueItem[]>(syncedHealthIssues);
  const [dataPolicies, setDataPolicies] = useState<DataManagerPolicy[]>(syncedDataPolicies);

  const [healthFilterType, setHealthFilterType] = useState<
    'all' | 'staleness' | 'orphan' | 'completeness' | 'cross_module' | 'triaged'
  >('all');
  const [healthSearch, setHealthSearch] = useState('');
  const [healthPage, setHealthPage] = useState(1);
  const HEALTH_PAGE_SIZE = 50;

  const [selectedDedupTask, setSelectedDedupTask] = useState<DeDuplicationTask | null>(
    syncedDedupTasks[0] ?? null,
  );
  const [selectedMasterId, setSelectedMasterId] = useState<string>(
    syncedDedupTasks[0]?.duplicateGroup[0]?.id || '',
  );

  useEffect(() => {
    setDedupTasks(syncedDedupTasks);
    setSelectedDedupTask(syncedDedupTasks[0] ?? null);
    setSelectedMasterId(syncedDedupTasks[0]?.duplicateGroup[0]?.id || '');
  }, [syncedDedupTasks]);

  useEffect(() => {
    setDataPolicies(syncedDataPolicies);
  }, [syncedDataPolicies]);

  useEffect(() => {
    setHealthIssues(syncedHealthIssues);
    setHealthPage(1);
  }, [syncedHealthIssues]);

  const healthSummary = useMemo(() => {
    let detectedTotal = 0;
    let staleness = 0;
    let orphan = 0;
    let completeness = 0;
    let crossModule = 0;
    let triaged = 0;
    for (const h of healthIssues) {
      if (h.status === 'detected') {
        detectedTotal += 1;
        if (h.issueType === 'staleness') staleness += 1;
        else if (h.issueType === 'orphan') orphan += 1;
        else if (h.issueType === 'completeness') completeness += 1;
        else if (
          h.issueType === 'itsm_exposure' ||
          h.issueType === 'itom_alert' ||
          h.issueType === 'asset_gap' ||
          h.issueType === 'sam_gap' ||
          h.issueType === 'discovery_gap'
        ) {
          crossModule += 1;
        }
      } else {
        triaged += 1;
      }
    }
    return { detectedTotal, staleness, orphan, completeness, crossModule, triaged };
  }, [healthIssues]);

  const filteredHealthIssues = useMemo(() => {
    const q = healthSearch.trim().toLowerCase();
    return healthIssues.filter((h) => {
      if (healthFilterType === 'triaged') {
        if (h.status === 'detected') return false;
      } else if (healthFilterType === 'staleness') {
        if (h.status !== 'detected' || h.issueType !== 'staleness') return false;
      } else if (healthFilterType === 'orphan') {
        if (h.status !== 'detected' || h.issueType !== 'orphan') return false;
      } else if (healthFilterType === 'completeness') {
        if (h.status !== 'detected' || h.issueType !== 'completeness') return false;
      } else if (healthFilterType === 'cross_module') {
        if (
          h.status !== 'detected' ||
          !['itsm_exposure', 'itom_alert', 'asset_gap', 'sam_gap', 'discovery_gap'].includes(h.issueType)
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        h.ciName.toLowerCase().includes(q) ||
        (h.ciClass || '').toLowerCase().includes(q) ||
        (h.sourceTable || '').toLowerCase().includes(q) ||
        (h.recordNumber || '').toLowerCase().includes(q) ||
        h.description.toLowerCase().includes(q)
      );
    });
  }, [healthIssues, healthFilterType, healthSearch]);

  const totalHealthPages = Math.max(1, Math.ceil(filteredHealthIssues.length / HEALTH_PAGE_SIZE));
  const clampedHealthPage = Math.min(healthPage, totalHealthPages);
  const pagedHealthIssues = useMemo(() => {
    const start = (clampedHealthPage - 1) * HEALTH_PAGE_SIZE;
    return filteredHealthIssues.slice(start, start + HEALTH_PAGE_SIZE);
  }, [filteredHealthIssues, clampedHealthPage]);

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

  // Derive live CI class identifier coverage from synced PDI records
  const classIdentifierCoverage = useMemo(() => {
    const map = new Map<
      string,
      {
        ciClass: string;
        total: number;
        withSerial: number;
        withMac: number;
        withIp: number;
        withFqdn: number;
      }
    >();
    for (const ci of cis) {
      const cls = ci.ciClass || ci.category;
      const entry = map.get(cls) || {
        ciClass: cls,
        total: 0,
        withSerial: 0,
        withMac: 0,
        withIp: 0,
        withFqdn: 0,
      };
      entry.total += 1;
      if (ci.serialNumber) entry.withSerial += 1;
      if (ci.macAddress) entry.withMac += 1;
      if (ci.ipAddress) entry.withIp += 1;
      if (ci.attributes?.fqdn) entry.withFqdn += 1;
      map.set(cls, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [cis]);

  // Derive live discovery source distribution (prefer exact ServiceNow instance aggregates when present)
  const discoverySources = useMemo(() => {
    const aggCounts = operationalData?.liveAggregates?.discoverySourceCounts;
    const classBySrc = new Map<string, Set<string>>();
    for (const ci of cis) {
      const src = ci.discoverySource || '(empty)';
      const set = classBySrc.get(src) || new Set<string>();
      set.add(ci.ciClass || ci.category);
      classBySrc.set(src, set);
    }
    if (aggCounts && aggCounts.length > 0) {
      return aggCounts.map((item) => ({
        source: item.source === '(empty)' ? 'Unrecorded (discovery_source empty)' : item.source,
        count: item.count,
        classes: classBySrc.get(item.source) || new Set<string>(),
      }));
    }
    const counts = new Map<string, { source: string; count: number; classes: Set<string> }>();
    for (const ci of cis) {
      const src = ci.discoverySource || 'Unrecorded (discovery_source empty)';
      const entry = counts.get(src) || { source: src, count: 0, classes: new Set<string>() };
      entry.count += 1;
      entry.classes.add(ci.ciClass || ci.category);
      counts.set(src, entry);
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [cis, operationalData]);

  // Live Shadow IRE Payload Evaluator against real ServiceNow cmdb_identifier rules & live PDI CIs
  const [simPayload, setSimPayload] = useState({
    ciClass: 'cmdb_ci_server',
    serialNumber: '',
    macAddress: '',
    name: '',
    ipAddress: '',
  });
  const [simEvaluating, setSimEvaluating] = useState(false);
  const [simResult, setSimResult] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 4000);
  };

  const runIreEvaluation = async () => {
    const sn = simPayload.serialNumber.trim();
    const mac = simPayload.macAddress.trim();
    const nm = simPayload.name.trim();
    const ip = simPayload.ipAddress.trim();

    if (!sn && !mac && !nm && !ip) {
      setSimResult('Enter at least one identifier (Serial Number, MAC, Hostname/Name, or IP) to evaluate against live ServiceNow.');
      return;
    }

    setSimEvaluating(true);
    try {
      const res = await evaluateLiveIrePayloadApi({
        ciClass: simPayload.ciClass.trim() || 'cmdb_ci_server',
        serialNumber: sn,
        macAddress: mac,
        name: nm,
        ipAddress: ip,
      });
      if (res.success && res.message) {
        setSimResult(res.message);
      } else {
        setSimResult(res.message || 'Live ServiceNow IRE evaluation returned an error.');
      }
    } catch (err: any) {
      setSimResult(err?.message || 'Failed to query live ServiceNow IRE endpoint.');
    } finally {
      setSimEvaluating(false);
    }
  };

  const handleRemediateDedup = async (taskId: string, masterId: string) => {
    try {
      const res = await remediateDedupTaskApi(taskId, masterId);
      if (res.success && res.dedupTasks) {
        setDedupTasks(res.dedupTasks);
        const updated = res.dedupTasks.find((t) => t.id === taskId) || null;
        if (updated) setSelectedDedupTask(updated);
      }
    } catch {
      setDedupTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                state: 'remediated',
                selectedMasterId: masterId,
                remediatedDate: new Date().toISOString().replace('T', ' ').slice(0, 19),
                remediatedBy: 'CMDB Governance Operator',
              }
            : t,
        ),
      );
    }
    showNotice(`Task ${taskId} remediated. Master CI (${masterId}) retained.`);
  };

  const handleRemediateHealth = async (issueId: string, action: string) => {
    try {
      const res = await remediateHealthIssueApi(issueId, 'whitelisted');
      if (res.success && res.healthIssues) {
        setHealthIssues(res.healthIssues);
      }
    } catch {
      setHealthIssues((prev) =>
        prev.map((item) => (item.id === issueId ? { ...item, status: 'whitelisted' } : item)),
      );
    }
    showNotice(`Triage note recorded in workbench for "${action}". Fix in ServiceNow and re-scan PDI to verify.`);
  };

  const handleReviewPolicy = (policyId: string) => {
    showNotice(`Policy [${policyId}] reviewed in workbench. Policy execution & CI lifecycle runs inside ServiceNow CMDB Data Manager.`);
  };

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs">
      <div className="ui-page-container">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-border-default)]">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)] border border-[var(--color-border-strong)]">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-link)] font-bold">
              ServiceNow CMDB Governance (Live PDI)
            </span>
          </div>
          <h1 className="text-xl font-bold text-[var(--color-text-primary)]">
            Identification, Reconciliation &amp; Health Engine
          </h1>
          <p className="text-[var(--color-text-secondary)] text-xs mt-0.5">
            Live CMDB health findings, de-duplication tasks, Data Manager policies and identifier coverage from your connected PDI.
          </p>
        </div>

        <div className="ui-surface flex flex-wrap items-center gap-2 rounded-xl p-2 px-3 tabular-nums shrink-0">
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="w-2 h-2 rounded-full bg-[var(--color-action-primary)]" />
            <span className="text-[var(--color-text-secondary)]">Completeness:</span>
            <span className="text-[var(--color-text-primary)] font-bold">
              {kpis.completenessPercent}% Raw
              {kpis.exemptedTablesCount > 0 ? ` / ${kpis.completenessAdjustedPercent}% Adj` : ''}
            </span>
          </div>
          <div className="w-[1px] h-3.5 bg-[var(--color-border-strong)] mx-1" />
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="w-2 h-2 rounded-full bg-[var(--color-warning-text)]" />
            <span className="text-[var(--color-text-secondary)]">Correctness:</span>
            <span className="text-[var(--color-text-primary)] font-bold">{kpis.correctnessPercent}%</span>
          </div>
          <div className="w-[1px] h-3.5 bg-[var(--color-border-strong)] mx-1" />
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="text-[var(--color-text-secondary)]">Tables:</span>
            <span className="text-[var(--color-link)] font-bold">
              {kpis.tableReachabilityRawPercent !== null
                ? `${kpis.tableReachabilityRawPercent}% / ${kpis.tableReachabilityAdjustedPercent}%`
                : 'Not Scanned'}
            </span>
          </div>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-border-strong)] text-[var(--color-success-text)] flex items-center gap-2 shadow-sm">
          <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)] shrink-0" />
          <span className="font-semibold">{actionNotice}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="ui-surface flex flex-wrap items-center gap-1.5 rounded-xl p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('staleness_orphans')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
            activeTab === 'staleness_orphans'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <AlertTriangle
            className={`w-3.5 h-3.5 ${
              activeTab === 'staleness_orphans' ? '' : 'text-[var(--color-warning-text)]'
            }`}
          />
          <span>Health &amp; Actionables ({healthSummary.detectedTotal.toLocaleString()})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('dedup')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
            activeTab === 'dedup'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <GitMerge className="w-3.5 h-3.5" />
          <span>De-duplication Tasks ({dedupTasks.filter((t) => t.state === 'open').length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ire_rules')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
            activeTab === 'ire_rules'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>IRE Identifier Coverage</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('reconciliation')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
            activeTab === 'reconciliation'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Discovery Sources ({discoverySources.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('data_manager')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
            activeTab === 'data_manager'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Data Manager Policies ({dataPolicies.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('table_exceptions')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition whitespace-nowrap shrink-0 ${
            activeTab === 'table_exceptions'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <Table2 className="w-3.5 h-3.5" />
          <span>Table Reachability &amp; Exceptions ({tableExceptions.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('csdm_readiness')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition whitespace-nowrap shrink-0 ${
            activeTab === 'csdm_readiness'
              ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          <span>CSDM 4→5 &amp; Brutal Readiness</span>
        </button>
      </div>

      {/* TAB 1: DE-DUPLICATION TASKS */}
      {activeTab === 'dedup' &&
        (dedupTasks.length === 0 || !selectedDedupTask ? (
          <div className="ui-surface rounded-2xl p-8 text-center text-[var(--color-text-secondary)] space-y-2">
            <CheckCircle2 className="w-7 h-7 text-[var(--color-action-primary)] mx-auto" />
            <div className="text-sm font-bold text-[var(--color-text-primary)]">
              No De-duplication Tasks Found
            </div>
            <div className="text-xs text-[var(--color-text-secondary)]">
              0 records returned from{' '}
              <code className="text-[var(--color-link)] font-semibold">reconcile_duplicate_task</code> in your connected PDI.
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 space-y-3">
              <div className="text-xs font-bold text-[var(--color-text-secondary)] uppercase tracking-wider">
                PDI De-duplication Tasks:
              </div>
              <div className="space-y-2">
                {dedupTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      setSelectedDedupTask(task);
                      setSelectedMasterId(
                        task.selectedMasterId || task.duplicateGroup[0]?.id || '',
                      );
                    }}
                    className={`ui-interactive w-full text-left p-3.5 rounded-xl ${
                      selectedDedupTask.id === task.id
                        ? '!border-[var(--color-action-primary)] ring-2 ring-[var(--color-focus-ring)]/40 bg-[var(--color-bg-surface-raised)]'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[var(--color-link)] font-bold">{task.id}</span>
                      <span
                        className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded font-semibold ${
                          task.state === 'open'
                            ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                            : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                        }`}
                      >
                        {task.state}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--color-text-primary)] text-xs line-clamp-1 mb-1">
                      {task.shortDescription}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                      Class: <span className="text-[var(--color-text-primary)]">{task.ciClass}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-2 ui-surface rounded-2xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-border-default)]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[var(--color-text-primary)]">
                      Task {selectedDedupTask.id}
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded font-semibold ${
                        selectedDedupTask.state === 'open'
                          ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                          : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                      }`}
                    >
                      {selectedDedupTask.state}
                    </span>
                  </div>
                  <p className="text-[var(--color-text-secondary)] text-xs mt-1">
                    Matching Attribute:{' '}
                    <code className="text-[var(--color-link)] font-semibold">
                      {selectedDedupTask.matchingAttribute}
                    </code>
                  </p>
                </div>

                {selectedDedupTask.state === 'open' && (
                  <button
                    type="button"
                    onClick={() => handleRemediateDedup(selectedDedupTask.id, selectedMasterId)}
                    className="ui-btn-primary flex items-center gap-1.5 px-4 py-2 rounded-xl font-bold shrink-0"
                  >
                    <GitMerge className="w-4 h-4" />
                    <span>Record Master Election (Workbench)</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {selectedDedupTask.duplicateGroup.map((ci) => {
                  const isElectedMaster = selectedMasterId === ci.id;
                  return (
                    <button
                      key={ci.id}
                      type="button"
                      disabled={selectedDedupTask.state !== 'open'}
                      onClick={() =>
                        selectedDedupTask.state === 'open' && setSelectedMasterId(ci.id)
                      }
                      className={`ui-interactive text-left p-4 rounded-xl ${
                        isElectedMaster
                          ? 'bg-[var(--color-success-bg)] !border-[var(--color-action-primary)] ring-2 ring-[var(--color-focus-ring)]/40'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-[var(--color-text-primary)] text-xs">{ci.name}</span>
                        {isElectedMaster && (
                          <span className="bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] font-mono text-[9px] font-bold px-2 py-0.5 rounded-full uppercase">
                            Master
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 text-[11px] text-[var(--color-text-secondary)]">
                        <div>
                          Source: <span className="text-[var(--color-text-primary)] font-medium">{ci.discoverySource}</span>
                        </div>
                        {ci.serialNumber && (
                          <div className="font-mono text-[10px]">Serial: {ci.serialNumber}</div>
                        )}
                        {ci.macAddress && (
                          <div className="font-mono text-[10px]">MAC: {ci.macAddress}</div>
                        )}
                        {ci.ipAddress && (
                          <div className="font-mono text-[10px]">IP: {ci.ipAddress}</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ))}

      {/* TAB 2: STALENESS & ORPHANS REMEDIATION */}
      {activeTab === 'staleness_orphans' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <button
              type="button"
              onClick={() => {
                setHealthFilterType((prev) => (prev === 'staleness' ? 'all' : 'staleness'));
                setHealthPage(1);
              }}
              className={`ui-surface p-4 rounded-xl text-left transition cursor-pointer ${
                healthFilterType === 'staleness' ? 'ring-2 ring-[var(--color-action-primary)]' : ''
              }`}
            >
              <div className="text-[11px] text-[var(--color-text-secondary)] uppercase font-mono">Staleness Rule</div>
              <div className="text-base font-bold text-[var(--color-text-primary)] mt-1">Unupdated &gt; 90 Days</div>
              <div className="text-[10px] text-[var(--color-warning-text)] font-semibold mt-1">
                {healthSummary.staleness.toLocaleString()} CIs Pending Remediation
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setHealthFilterType((prev) => (prev === 'orphan' ? 'all' : 'orphan'));
                setHealthPage(1);
              }}
              className={`ui-surface p-4 rounded-xl text-left transition cursor-pointer ${
                healthFilterType === 'orphan' ? 'ring-2 ring-[var(--color-action-primary)]' : ''
              }`}
            >
              <div className="text-[11px] text-[var(--color-text-secondary)] uppercase font-mono">Orphan Rule</div>
              <div className="text-base font-bold text-[var(--color-text-primary)] mt-1">Zero CI Relationships</div>
              <div className="text-[10px] text-[var(--color-danger-text)] font-semibold mt-1">
                {healthSummary.orphan.toLocaleString()} CIs Missing Hierarchy
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setHealthFilterType((prev) => (prev === 'completeness' ? 'all' : 'completeness'));
                setHealthPage(1);
              }}
              className={`ui-surface p-4 rounded-xl text-left transition cursor-pointer ${
                healthFilterType === 'completeness' ? 'ring-2 ring-[var(--color-action-primary)]' : ''
              }`}
            >
              <div className="text-[11px] text-[var(--color-text-secondary)] uppercase font-mono">Completeness Rule</div>
              <div className="text-base font-bold text-[var(--color-text-primary)] mt-1">Mandatory Fields</div>
              <div className="text-[10px] text-[#0a76db] dark:text-[#6fb5f7] font-semibold mt-1">
                {healthSummary.completeness.toLocaleString()} CIs Missing Fields
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setHealthFilterType((prev) => (prev === 'cross_module' ? 'all' : 'cross_module'));
                setHealthPage(1);
              }}
              className={`ui-surface p-4 rounded-xl text-left transition cursor-pointer ${
                healthFilterType === 'cross_module' ? 'ring-2 ring-[var(--color-action-primary)]' : ''
              }`}
            >
              <div className="text-[11px] text-[var(--color-text-secondary)] uppercase font-mono">
                ITSM / ITOM / SAM / HAM
              </div>
              <div className="text-base font-bold text-[var(--color-text-primary)] mt-1">Cross-Module Gaps</div>
              <div className="text-[10px] text-[var(--color-link)] font-semibold mt-1">
                {healthSummary.crossModule.toLocaleString()} Scanned Findings
              </div>
            </button>
          </div>

          <div className="ui-surface rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-[var(--color-border-default)] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="font-bold text-[var(--color-text-primary)] text-xs">
                  Detected Health &amp; Governance Issues
                </div>
                <span className="text-[11px] text-[var(--color-text-secondary)] font-mono">
                  ({filteredHealthIssues.length.toLocaleString()} matching · {healthSummary.detectedTotal.toLocaleString()} active)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={healthSearch}
                  onChange={(e) => {
                    setHealthSearch(e.target.value);
                    setHealthPage(1);
                  }}
                  placeholder="Filter CI, table, record..."
                  className="ui-input rounded-lg px-2.5 py-1 text-[11px] w-48"
                />
                <select
                  value={healthFilterType}
                  onChange={(e) => {
                    setHealthFilterType(e.target.value as typeof healthFilterType);
                    setHealthPage(1);
                  }}
                  aria-label="Filter health issue category"
                  className="ui-input rounded-lg px-2.5 py-1 text-[11px]"
                >
                  <option value="all">All Issues ({healthIssues.length.toLocaleString()})</option>
                  <option value="staleness">Staleness ({healthSummary.staleness.toLocaleString()})</option>
                  <option value="orphan">Orphans ({healthSummary.orphan.toLocaleString()})</option>
                  <option value="completeness">Completeness ({healthSummary.completeness.toLocaleString()})</option>
                  <option value="cross_module">Cross-Module ({healthSummary.crossModule.toLocaleString()})</option>
                  <option value="triaged">Triaged ({healthSummary.triaged.toLocaleString()})</option>
                </select>
              </div>
            </div>

            <div className="divide-y divide-[var(--color-border-default)]">
              {pagedHealthIssues.length === 0 ? (
                <div className="p-8 text-center text-[var(--color-text-secondary)]">
                  No CMDB health issues match the active filter.
                </div>
              ) : (
                pagedHealthIssues.map((issue, idx) => (
                  <div
                    key={`${issue.id}-${idx}`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[var(--color-bg-hover)] transition"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-bold ${
                            issue.issueType === 'staleness'
                              ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                              : issue.issueType === 'orphan' || issue.issueType === 'itsm_exposure'
                                ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                : 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                          }`}
                        >
                          {issue.issueType.replace(/_/g, ' ')}
                        </span>
                        <span className="font-bold text-[var(--color-text-primary)] text-xs">{issue.ciName}</span>
                        <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                          ({issue.sourceTable || issue.ciClass})
                        </span>
                        {issue.recordNumber && (
                          <span className="text-[10px] font-mono text-[var(--color-link)] font-semibold">
                            {issue.recordNumber}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">{issue.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {issue.status === 'detected' ? (
                        <button
                          type="button"
                          onClick={() => handleRemediateHealth(issue.id, issue.recommendedAction)}
                          className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold"
                        >
                          {issue.recommendedAction}
                        </button>
                      ) : (
                        <span className="text-[11px] text-[var(--color-success-text)] font-mono flex items-center gap-1 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                          {issue.status === 'whitelisted' ? 'Triage Recorded (Workbench)' : 'Remediated'}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {filteredHealthIssues.length > HEALTH_PAGE_SIZE && (
              <div className="px-4 py-3 border-t border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums bg-[var(--color-bg-subtle)]/40">
                <span className="text-[var(--color-text-secondary)]">
                  Showing {((clampedHealthPage - 1) * HEALTH_PAGE_SIZE + 1).toLocaleString()}–
                  {Math.min(clampedHealthPage * HEALTH_PAGE_SIZE, filteredHealthIssues.length).toLocaleString()} of{' '}
                  {filteredHealthIssues.length.toLocaleString()} issues
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={clampedHealthPage <= 1}
                    onClick={() => setHealthPage((p) => Math.max(1, p - 1))}
                    className="ui-btn-secondary px-2.5 py-1 rounded-lg disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="text-[var(--color-text-primary)] font-semibold">
                    Page {clampedHealthPage} / {totalHealthPages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedHealthPage >= totalHealthPages}
                    onClick={() => setHealthPage((p) => Math.min(totalHealthPages, p + 1))}
                    className="ui-btn-secondary px-2.5 py-1 rounded-lg disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LIVE IRE IDENTIFIER COVERAGE & PAYLOAD EVALUATOR */}
      {activeTab === 'ire_rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            <div className="text-xs font-bold text-[var(--color-text-secondary)] uppercase tracking-wider">
              Live CI Class Identifier Coverage ({classIdentifierCoverage.length} classes in PDI):
            </div>

            {classIdentifierCoverage.length === 0 ? (
              <div className="ui-surface p-8 rounded-xl text-center text-[var(--color-text-secondary)]">
                No CI classes synced from PDI yet. Connect and Scan PDI to inspect identifier attribute population.
              </div>
            ) : (
              <div className="ui-surface rounded-2xl overflow-hidden">
                <div className="ui-table-scroll">
                  <table className="ui-table text-left text-[11px] font-mono">
                    <thead>
                      <tr className="uppercase text-[10px]">
                        <th className="is-pinned-left">CI Class</th>
                        <th>Total CIs</th>
                        <th>serial_number</th>
                        <th>mac_address</th>
                        <th>ip_address</th>
                        <th>fqdn</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {classIdentifierCoverage.map((row) => (
                        <tr key={row.ciClass}>
                          <td className="is-pinned-left text-[var(--color-link)] font-bold">{row.ciClass}</td>
                          <td>{row.total}</td>
                          <td>{row.withSerial}</td>
                          <td>{row.withMac}</td>
                          <td>{row.withIp}</td>
                          <td>{row.withFqdn}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Live Shadow IRE Lookup Evaluator */}
          <div className="ui-surface rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 pb-2 border-b border-[var(--color-border-default)]">
              <Sparkles className="w-4 h-4 text-[var(--color-action-primary)]" />
              <span className="font-bold text-[var(--color-text-primary)] text-xs">
                Live Shadow IRE Evaluator (ServiceNow Rules)
              </span>
            </div>
            <p className="text-[var(--color-text-secondary)] text-[11px]">
              Evaluates incoming CI attributes against {operationalData?.ireIdentifiers?.length ?? 0} live{' '}
              <code className="text-[var(--color-link)]">cmdb_identifier</code> rules and queries all{' '}
              {(operationalData?.liveAggregates?.totalCisInInstance ?? cis.length).toLocaleString()} live CIs in ServiceNow.
            </p>

            <div className="space-y-2.5">
              <div>
                <label className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono font-semibold">
                  Target CI Class:
                </label>
                <input
                  type="text"
                  value={simPayload.ciClass}
                  onChange={(e) => setSimPayload({ ...simPayload, ciClass: e.target.value })}
                  placeholder="cmdb_ci_server"
                  className="ui-input w-full rounded-lg p-2 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono font-semibold">
                  Serial Number:
                </label>
                <input
                  type="text"
                  value={simPayload.serialNumber}
                  onChange={(e) => setSimPayload({ ...simPayload, serialNumber: e.target.value })}
                  placeholder="Enter serial_number from PDI..."
                  className="ui-input w-full rounded-lg p-2 text-xs font-mono mt-1"
                />
              </div>

              <div>
                <label className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono font-semibold">
                  MAC Address:
                </label>
                <input
                  type="text"
                  value={simPayload.macAddress}
                  onChange={(e) => setSimPayload({ ...simPayload, macAddress: e.target.value })}
                  placeholder="Enter mac_address..."
                  className="ui-input w-full rounded-lg p-2 text-xs font-mono mt-1"
                />
              </div>

              <div>
                <label className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono font-semibold">
                  CI Name / FQDN:
                </label>
                <input
                  type="text"
                  value={simPayload.name}
                  onChange={(e) => setSimPayload({ ...simPayload, name: e.target.value })}
                  placeholder={cis[0]?.name || 'Enter CI name...'}
                  className="ui-input w-full rounded-lg p-2 text-xs mt-1"
                />
              </div>

              <div>
                <label className="text-[10px] text-[var(--color-text-secondary)] uppercase font-mono font-semibold">
                  IP Address:
                </label>
                <input
                  type="text"
                  value={simPayload.ipAddress}
                  onChange={(e) => setSimPayload({ ...simPayload, ipAddress: e.target.value })}
                  placeholder="Enter ip_address..."
                  className="ui-input w-full rounded-lg p-2 text-xs font-mono mt-1"
                />
              </div>

              <button
                type="button"
                disabled={simEvaluating}
                onClick={runIreEvaluation}
                className="ui-btn-primary w-full mt-2 py-2 rounded-xl font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{simEvaluating ? 'Querying Live PDI...' : 'Evaluate Against Live PDI'}</span>
              </button>
            </div>

            {simResult && (
              <div className="p-3 rounded-xl bg-[var(--color-info-bg)] border border-[#0a76db]/30 font-mono text-[11px] text-[var(--color-info-text)] leading-relaxed">
                {simResult}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: LIVE DISCOVERY SOURCES & RECONCILIATION DISTRIBUTION */}
      {activeTab === 'reconciliation' && (
        <div className="space-y-4">
          <div className="text-[var(--color-text-secondary)] text-xs">
            Actual <code className="text-[var(--color-link)] font-semibold">discovery_source</code> breakdown across{' '}
            {(operationalData?.liveAggregates?.totalCisInInstance ?? cis.length).toLocaleString()} live CIs in your ServiceNow PDI, plus{' '}
            <code className="text-[var(--color-link)] font-semibold">{operationalData?.reconciliationRules?.length ?? 0}</code> reconciliation rules.
          </div>

          {discoverySources.length === 0 ? (
            <div className="ui-surface rounded-2xl p-8 text-center text-[var(--color-text-secondary)]">
              No CIs synced from PDI yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 tabular-nums">
              {discoverySources.map((src) => (
                <div
                  key={src.source}
                  className="ui-surface rounded-2xl p-4 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-[var(--color-action-primary)] shrink-0" />
                      <span className="font-bold text-[var(--color-text-primary)] text-xs truncate">
                        {src.source}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {Array.from(src.classes)
                        .slice(0, 6)
                        .map((cls) => (
                          <span
                            key={cls}
                            className="text-[10px] font-mono bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)] px-1.5 py-0.5 rounded"
                          >
                            {cls}
                          </span>
                        ))}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-bold font-mono text-[var(--color-text-primary)]">{src.count}</div>
                    <div className="text-[10px] text-[var(--color-text-secondary)] font-mono">CIs</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: DATA MANAGER POLICIES */}
      {activeTab === 'data_manager' && (
        <div className="space-y-4">
          <div className="text-[var(--color-text-secondary)] text-xs">
            Lifecycle policies synced from{' '}
            <code className="text-[var(--color-link)] font-semibold">cmdb_data_management_policy</code> in your ServiceNow PDI.
          </div>

          {dataPolicies.length === 0 ? (
            <div className="ui-surface rounded-2xl p-8 text-center text-[var(--color-text-secondary)] space-y-2">
              <Layers className="w-7 h-7 text-[var(--color-text-secondary)] mx-auto" />
              <div className="text-sm font-bold text-[var(--color-text-primary)]">
                No Data Manager Policies Found
              </div>
              <div className="text-xs text-[var(--color-text-secondary)]">
                0 records returned from{' '}
                <code className="text-[var(--color-link)] font-semibold">cmdb_data_management_policy</code> in your PDI.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {dataPolicies.map((pol) => (
                <div
                  key={pol.id}
                  className="ui-surface rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span
                        className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded font-bold ${
                          pol.action === 'Retire'
                            ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                            : pol.action === 'Archive'
                              ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                              : pol.action === 'Purge'
                                ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                        }`}
                      >
                        Action: {pol.action}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--color-text-secondary)] font-semibold">
                        {pol.active ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <h3 className="font-bold text-[var(--color-text-primary)] text-xs mb-1">{pol.name}</h3>
                    <div className="text-[10px] font-mono text-[var(--color-text-secondary)] mb-2">
                      Target Class: <span className="text-[var(--color-link)] font-semibold">{pol.targetClass}</span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] font-mono text-[10px] text-[var(--color-text-secondary)] mb-3">
                      Condition: {pol.conditionDescription}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--color-border-default)] flex items-center justify-between">
                    <div className="text-[11px] text-[var(--color-text-secondary)] font-mono tabular-nums">
                      Eligible: <strong className="text-[var(--color-text-primary)]">{pol.eligibleCount}</strong> CIs
                    </div>

                    <button
                      type="button"
                      onClick={() => handleReviewPolicy(pol.id)}
                      className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold"
                    >
                      <Play className="w-3 h-3 text-[var(--color-action-primary)]" />
                      <span>Mark Reviewed</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: TABLE REACHABILITY GAPS & CUSTOMER EXCEPTIONS */}
      {activeTab === 'table_exceptions' && (
        <div className="space-y-5">
          <div className="ui-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                ServiceNow {kpis.activeCsdmVersion === 'csdm4' ? 'CSDM 4.0' : 'CSDM 5.0'} Table Reachability &amp; Customer Exception Register
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Unavailable, ACL-restricted, or empty tables discovered during PDI scan. Approved exceptions adjust KPI denominators transparently without hiding raw telemetry.
              </p>
            </div>
            {onOpenPdiModal && (
              <button
                type="button"
                onClick={onOpenPdiModal}
                className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0"
              >
                Open PDI Table Matrix &amp; Log Exception
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Unreachable / Empty Tables */}
            <div className="ui-surface rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex items-center justify-between">
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  Missing, ACL Restricted &amp; Empty Tables
                </span>
                <span className="font-mono text-[11px] text-[var(--color-warning-text)]">
                  {pdiConfig.ingestedTables.filter((t) => t.reachability && t.reachability !== 'reachable_populated').length} tables
                </span>
              </div>
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {pdiConfig.ingestedTables
                  .filter((t) => t.reachability && t.reachability !== 'reachable_populated')
                  .map((tbl) => (
                    <div key={tbl.name} className="px-4 py-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-[var(--color-link)] truncate">
                          {tbl.name}
                        </div>
                        <div className="text-[var(--color-text-secondary)] truncate">
                          {tbl.missingReason || tbl.label || tbl.module}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] shrink-0">
                        {tbl.reachability?.replace(/_/g, ' ')}
                      </span>
                    </div>
                  ))}
                {pdiConfig.ingestedTables.filter((t) => t.reachability && t.reachability !== 'reachable_populated').length === 0 && (
                  <div className="p-6 text-center text-[var(--color-text-secondary)]">
                    Run Scan PDI to classify reachability across all CSDM 4/5 tables.
                  </div>
                )}
              </div>
            </div>

            {/* Customer Table Exceptions Register */}
            <div className="ui-surface rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--color-border-default)] flex items-center justify-between">
                <span className="font-bold text-xs text-[var(--color-text-primary)]">
                  Logged Customer Table Exceptions ({tableExceptions.length})
                </span>
                <span className="font-mono text-[11px] text-[var(--color-link)]">
                  {kpis.exemptedTablesCount} approved
                </span>
              </div>
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {tableExceptions.length === 0 ? (
                  <div className="p-6 text-center text-[var(--color-text-secondary)]">
                    No table exceptions logged yet.
                  </div>
                ) : (
                  tableExceptions.map((ex) => {
                    const cust = customers.find((c) => c.id === ex.customerId);
                    return (
                      <div key={ex.id} className="p-3.5 space-y-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[var(--color-link)]">{ex.tableName}</span>
                            <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                              {cust ? cust.code : ex.customerId} · {ex.csdmVersion.toUpperCase()}
                            </span>
                          </div>
                          <span
                            className={`font-mono text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${
                              ex.status === 'approved'
                                ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                                : ex.status === 'rejected'
                                  ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                  : 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                            }`}
                          >
                            {ex.status}
                          </span>
                        </div>
                        <div className="text-[var(--color-text-primary)] font-semibold">{ex.reasonCategory}</div>
                        <div className="text-[var(--color-text-secondary)]">{ex.justification}</div>
                        {currentUser?.role === 'admin' && ex.status === 'pending' && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await reviewTableException(ex.id, { status: 'approved' });
                                if (onDataChanged) await onDataChanged();
                                showNotice(`Approved exception for ${ex.tableName}.`);
                              }}
                              className="ui-btn-primary px-2.5 py-1 rounded text-[10px] font-semibold flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await reviewTableException(ex.id, { status: 'rejected' });
                                if (onDataChanged) await onDataChanged();
                                showNotice(`Rejected exception for ${ex.tableName}.`);
                              }}
                              className="ui-btn-secondary px-2.5 py-1 rounded text-[10px] font-semibold text-[var(--color-danger-text)] flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Reject</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: CSDM 4->5 MIGRATION, DRIFT, OWNERSHIP INFERENCE & BACKLOG */}
      {activeTab === 'csdm_readiness' && (
        <CsdmBrutalReadinessView
          cis={cis}
          relationships={relationships}
          operationalData={operationalData}
          pdiConfig={pdiConfig}
          activeInstance={activeInstance}
          canConfigureServiceNow={Boolean(
            currentUser && ROLE_PERMISSIONS_MATRIX[currentUser.role]?.canConfigureServiceNowInstances,
          )}
          connectingPdi={connectingPdi}
          dedupTasks={dedupTasks}
          healthIssues={healthIssues}
          tableExceptions={tableExceptions}
          onTestOrConnect={onTestOrConnect}
          onOpenAdminServiceNow={onOpenAdminServiceNow}
        />
      )}
      </div>
    </div>
  );
};
