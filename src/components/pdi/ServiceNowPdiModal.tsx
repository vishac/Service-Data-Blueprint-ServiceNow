import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  Radar,
  RefreshCw,
  Server,
  Table2,
  X,
  Zap,
} from 'lucide-react';
import type {
  CsdmVersion,
  PdiConfig,
  PdiIngestedTable,
  TableReachabilityStatus,
  ZeroCopySnapshotResponse,
} from '../../types/csdm';
import {
  CustomerTableExceptionRecord,
  EnterpriseUser,
  ExceptionReasonCategory,
  ROLE_PERMISSIONS_MATRIX,
} from '../../types/enterprise';
import {
  confirmPdiCsdmFramework,
  runZeroCopyQuery,
  scanServiceNowPdi,
  syncServiceNowTables,
  type PdiSyncResponse,
} from '../../services/api';
import { CustomerWithStats, createTableException } from '../../services/enterpriseApi';
import { ServiceNowConnectionBadge } from './ServiceNowConnectionBadge';

interface ServiceNowPdiModalProps {
  pdiConfig: PdiConfig;
  currentUser?: EnterpriseUser | null;
  customers?: CustomerWithStats[];
  tableExceptions?: CustomerTableExceptionRecord[];
  connectingPdi?: boolean;
  onClose: () => void;
  onPdiSynced: (res: PdiSyncResponse) => void;
  onZeroCopyCompleted?: (res: ZeroCopySnapshotResponse) => void;
  onExceptionsChanged?: () => Promise<void>;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

export const ServiceNowPdiModal: React.FC<ServiceNowPdiModalProps> = ({
  pdiConfig,
  currentUser,
  customers = [],
  tableExceptions = [],
  connectingPdi = false,
  onClose,
  onPdiSynced,
  onZeroCopyCompleted,
  onExceptionsChanged,
  onTestOrConnect,
  onOpenAdminServiceNow,
}) => {
  const [syncingTables, setSyncingTables] = useState(false);
  const [scanningTables, setScanningTables] = useState(false);
  const [runningZeroCopyProbe, setRunningZeroCopyProbe] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [expandedTable, setExpandedTable] = useState<string | null>(null);

  const [confirmingVersion, setConfirmingVersion] = useState<CsdmVersion | null>(null);
  const [tableVersionFilter, setTableVersionFilter] = useState<'all' | CsdmVersion>('all');
  const [reachabilityFilter, setReachabilityFilter] = useState<'all' | TableReachabilityStatus>('all');
  const [exceptionTargetTable, setExceptionTargetTable] = useState<PdiIngestedTable | null>(null);
  const [exCustomerId, setExCustomerId] = useState<string>(customers[0]?.id || '');
  const [exReasonCat, setExReasonCat] = useState<ExceptionReasonCategory>('Plugin Not Licensed');
  const [exJustification, setExJustification] = useState<string>('');
  const [exAutoApprove, setExAutoApprove] = useState<boolean>(currentUser?.role === 'admin');
  const [savingException, setSavingException] = useState(false);

  const perms = currentUser ? ROLE_PERMISSIONS_MATRIX[currentUser.role] : null;
  const canConfigure = Boolean(perms?.canConfigureServiceNowInstances);
  const canRunPdi = Boolean(perms?.canManageCmdbAndPdi);
  const canRequestException = perms ? perms.canRequestTableExceptions : true;
  const canApproveException = perms ? perms.canApproveTableExceptions : false;

  const syncedTablesCount = pdiConfig.ingestedTables.filter((t) => t.status === 'synced').length;
  const totalSyncedRecords = pdiConfig.ingestedTables.reduce((sum, t) => sum + t.recordCount, 0);
  const fw = pdiConfig.frameworkDetection;

  const handleResyncTables = async () => {
    setSyncingTables(true);
    setScanFeedback(null);
    try {
      const res = await syncServiceNowTables('replace');
      if (res.success) {
        onPdiSynced(res);
        setScanFeedback({
          ok: true,
          text: `Re-synchronized ${res.pdiConfig?.ingestedTables.filter((t) => t.status === 'synced').length || 0} core CMDB tables from ${res.pdiConfig?.instanceUrl}.`,
        });
      } else {
        setScanFeedback({ ok: false, text: res.message || 'Failed to re-sync tables.' });
      }
    } catch (err: any) {
      setScanFeedback({ ok: false, text: err?.message || 'Failed to re-sync tables.' });
    } finally {
      setSyncingTables(false);
    }
  };

  const handleScanNewTables = async () => {
    setScanningTables(true);
    setScanFeedback(null);
    try {
      const res = await scanServiceNowPdi('replace');
      if (res.success) {
        onPdiSynced(res);
        setScanFeedback({
          ok: true,
          text: res.message || `Scan completed: expanded to ${res.pdiConfig?.ingestedTables.length || 0} ServiceNow tables.`,
        });
      } else {
        setScanFeedback({ ok: false, text: res.message || 'Failed to scan ServiceNow tables.' });
      }
    } catch (err: any) {
      setScanFeedback({ ok: false, text: err?.message || 'Failed to scan PDI.' });
    } finally {
      setScanningTables(false);
    }
  };

  const handleRunZeroCopyProbe = async () => {
    setRunningZeroCopyProbe(true);
    setScanFeedback(null);
    try {
      const res = await runZeroCopyQuery();
      if (res.success) {
        onZeroCopyCompleted?.(res);
        setScanFeedback({
          ok: true,
          text: res.message || `Stateless Zero-Copy completed in ${res.benchmark.durationMs} ms (${res.benchmark.apiCallsCount} API calls, 0 cached rows).`,
        });
      } else {
        setScanFeedback({ ok: false, text: res.message || 'Stateless Zero-Copy query failed.' });
      }
    } catch (err: any) {
      setScanFeedback({ ok: false, text: err?.message || 'Stateless Zero-Copy query failed.' });
    } finally {
      setRunningZeroCopyProbe(false);
    }
  };

  const handleConfirmFramework = async (version: CsdmVersion) => {
    setConfirmingVersion(version);
    setScanFeedback(null);
    try {
      const res = await confirmPdiCsdmFramework(version, currentUser?.email || 'Administrator');
      if (res.success) {
        onPdiSynced(res);
        setScanFeedback({
          ok: true,
          text: res.message || `Confirmed ${version.toUpperCase()} governance framework for ${pdiConfig.instanceUrl}.`,
        });
      } else {
        setScanFeedback({ ok: false, text: res.message || 'Failed to confirm CSDM version.' });
      }
    } catch (err: any) {
      setScanFeedback({ ok: false, text: err?.message || 'Error confirming framework.' });
    } finally {
      setConfirmingVersion(null);
    }
  };

  const handleSubmitTableException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exceptionTargetTable) return;
    setSavingException(true);
    setScanFeedback(null);
    try {
      const reach =
        exceptionTargetTable.reachability && exceptionTargetTable.reachability !== 'reachable_populated'
          ? exceptionTargetTable.reachability
          : exceptionTargetTable.status === 'error'
            ? 'table_unavailable'
            : 'reachable_empty';
      const csdmVer =
        exceptionTargetTable.csdmVersions && exceptionTargetTable.csdmVersions.length === 1
          ? exceptionTargetTable.csdmVersions[0]
          : 'both';
      const targetCustomerId = exCustomerId || customers[0]?.id || '';
      if (!targetCustomerId) {
        setScanFeedback({ ok: false, text: 'Select or create a customer organization before logging an exception.' });
        setSavingException(false);
        return;
      }
      await createTableException({
        customerId: targetCustomerId,
        tableName: exceptionTargetTable.name,
        reachabilityStatus: reach,
        csdmVersion: csdmVer,
        reasonCategory: exReasonCat,
        justification:
          exJustification.trim() ||
          `Customer governance exception logged for ${exceptionTargetTable.name} (${exceptionTargetTable.missingReason || reach}).`,
        autoApprove: canApproveException && exAutoApprove,
      });
      if (onExceptionsChanged) await onExceptionsChanged();
      setScanFeedback({
        ok: true,
        text: `Logged table exception for ${exceptionTargetTable.name} (${
          canApproveException && exAutoApprove ? 'Approved immediately' : 'Pending Admin approval'
        }).`,
      });
      setExceptionTargetTable(null);
      setExJustification('');
    } catch (err: any) {
      setScanFeedback({ ok: false, text: err?.message || 'Failed to log table exception.' });
    } finally {
      setSavingException(false);
    }
  };

  const approvedExSet = new Set(tableExceptions.filter((e) => e.status === 'approved').map((e) => e.tableName));
  const pendingExSet = new Set(tableExceptions.filter((e) => e.status === 'pending').map((e) => e.tableName));
  const versionFilteredTables = pdiConfig.ingestedTables.filter((t) => {
    if (tableVersionFilter === 'all') return true;
    const vers = t.csdmVersions || ['csdm4', 'csdm5'];
    return vers.includes(tableVersionFilter);
  });
  const countsByReach = {
    reachable_populated: versionFilteredTables.filter(
      (t) => t.reachability === 'reachable_populated' || (t.status === 'synced' && t.recordCount > 0),
    ).length,
    reachable_empty: versionFilteredTables.filter(
      (t) => t.reachability === 'reachable_empty' || (t.status === 'synced' && t.recordCount === 0),
    ).length,
    acl_restricted: versionFilteredTables.filter((t) => t.reachability === 'acl_restricted').length,
    table_unavailable: versionFilteredTables.filter(
      (t) => t.reachability === 'table_unavailable' || t.reachability === 'error' || t.status === 'error',
    ).length,
  };
  const displayedTables = versionFilteredTables.filter((t) => {
    if (reachabilityFilter === 'all') return true;
    const r =
      t.reachability ||
      (t.status === 'error' ? 'table_unavailable' : t.recordCount > 0 ? 'reachable_populated' : 'reachable_empty');
    if (reachabilityFilter === 'table_unavailable') return r === 'table_unavailable' || r === 'error';
    return r === reachabilityFilter;
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdi-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="ui-surface rounded-2xl w-full max-w-4xl max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] flex flex-col overflow-hidden text-xs">
        <div className="p-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-3 bg-[var(--color-bg-surface-raised)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 text-[var(--color-success-text)] shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="pdi-modal-title" className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2 flex-wrap">
                <span>ServiceNow Table Reachability &amp; Exceptions</span>
                <span className="text-[11px] font-mono text-[var(--color-text-secondary)] font-normal">
                  {syncedTablesCount}/{pdiConfig.ingestedTables.length} synced · {totalSyncedRecords.toLocaleString()} rows
                </span>
              </h2>
              <p className="text-[var(--color-text-secondary)] text-[11px]">
                Inspect CSDM 4/5 table reachability and log denominator exceptions. Instance credentials are managed in Admin › ServiceNow Setup.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ServiceNowConnectionBadge
              pdiConfig={pdiConfig}
              canConfigure={canConfigure}
              busy={connectingPdi}
              compact
              onTestConnection={onTestOrConnect}
              onConnect={onTestOrConnect}
              onOpenAdminServiceNow={() => {
                onClose();
                onOpenAdminServiceNow?.();
              }}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Table Reachability Matrix"
              className="ui-btn-secondary p-1.5 rounded-lg shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {fw && (
          <div className="px-5 py-3 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
                <span>
                  {fw.needsUserConfirmation
                    ? `Framework Detected: ${fw.detectedVersion.toUpperCase()}`
                    : `Confirmed Governance Standard: ${(fw.confirmedVersion || fw.detectedVersion).toUpperCase()}`}
                </span>
                <span className="font-mono text-[11px] text-[var(--color-text-secondary)] font-normal tabular-nums">
                  CSDM 4: {fw.csdm4ReachableCount}/{fw.csdm4TotalCount} · CSDM 5: {fw.csdm5ReachableCount}/{fw.csdm5TotalCount}
                </span>
              </div>
              <div className="text-[11px] text-[var(--color-text-secondary)] truncate">
                {fw.csdm5IndicatorsFound.length > 0
                  ? `CSDM 5 indicators active: ${fw.csdm5IndicatorsFound.join(', ')}`
                  : 'CSDM 4 baseline compatible.'}
                {fw.confirmedBy && ` · Confirmed by ${fw.confirmedBy}`}
              </div>
            </div>
            {canConfigure && (
              <div className="flex items-center gap-2 shrink-0">
                {(['csdm4', 'csdm5'] as const).map((ver) => (
                  <button
                    key={ver}
                    type="button"
                    disabled={confirmingVersion !== null}
                    onClick={() => handleConfirmFramework(ver)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                      fw.confirmedVersion === ver ? 'ui-btn-primary' : 'ui-btn-secondary'
                    }`}
                  >
                    {confirmingVersion === ver
                      ? 'Confirming...'
                      : fw.confirmedVersion === ver
                        ? `${ver.toUpperCase()} Confirmed`
                        : `Confirm ${ver.toUpperCase()}`}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              {pdiConfig.connected
                ? `Connected to ${pdiConfig.instanceUrl} (${pdiConfig.version || 'Live'}) · Last synced: ${pdiConfig.lastSyncTimestamp}`
                : 'Instance disconnected. Use Connect above or ask an Administrator to configure credentials.'}
            </div>
            {pdiConfig.connected && canRunPdi && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={scanningTables || syncingTables || runningZeroCopyProbe}
                  onClick={handleScanNewTables}
                  className="ui-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap"
                >
                  <Radar className={`w-3.5 h-3.5 ${scanningTables ? 'animate-spin' : ''}`} />
                  <span>{scanningTables ? 'Scanning PDI...' : 'Scan All Catalog Tables'}</span>
                </button>
                <button
                  type="button"
                  disabled={scanningTables || syncingTables || runningZeroCopyProbe}
                  onClick={handleRunZeroCopyProbe}
                  className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap"
                >
                  <Zap className={`w-3.5 h-3.5 text-[var(--color-action-primary)] ${runningZeroCopyProbe ? 'animate-pulse' : ''}`} />
                  <span>{runningZeroCopyProbe ? 'Querying Live...' : 'Zero-Copy (Count-Only)'}</span>
                </button>
                <button
                  type="button"
                  disabled={syncingTables || scanningTables || runningZeroCopyProbe}
                  onClick={handleResyncTables}
                  className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingTables ? 'animate-spin' : ''}`} />
                  <span>{syncingTables ? 'Syncing...' : 'Re-sync Core'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="flex items-center gap-1">
              {(['all', 'csdm4', 'csdm5'] as const).map((ver) => (
                <button
                  key={ver}
                  type="button"
                  onClick={() => setTableVersionFilter(ver)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    tableVersionFilter === ver
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {ver === 'all' ? 'All Frameworks' : ver.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 tabular-nums">
              {([
                ['all', `All (${versionFilteredTables.length})`],
                ['reachable_populated', `Populated (${countsByReach.reachable_populated})`],
                ['reachable_empty', `Empty (${countsByReach.reachable_empty})`],
                ['acl_restricted', `ACL 403 (${countsByReach.acl_restricted})`],
                ['table_unavailable', `Unavailable (${countsByReach.table_unavailable})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setReachabilityFilter(key)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    reachabilityFilter === key
                      ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-action-primary)]'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {scanFeedback && (
            <div
              className={`p-3 rounded-xl border text-[11px] ${
                scanFeedback.ok
                  ? 'bg-[var(--color-success-bg)] border-[var(--color-action-primary)]/40 text-[var(--color-success-text)]'
                  : 'bg-[var(--color-danger-bg)] border-red-500/40 text-[var(--color-danger-text)]'
              }`}
            >
              {scanFeedback.text}
            </div>
          )}

          {exceptionTargetTable && (
            <form onSubmit={handleSubmitTableException} className="p-4 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-action-primary)]/50 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-xs text-[var(--color-text-primary)]">
                  Log Customer Table Exception: <span className="font-mono text-[var(--color-link)]">{exceptionTargetTable.name}</span>
                </div>
                <button type="button" onClick={() => setExceptionTargetTable(null)} className="text-[11px] text-[var(--color-text-secondary)]">
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select value={exCustomerId} onChange={(e) => setExCustomerId(e.target.value)} className="ui-input rounded-lg px-2.5 py-1.5 text-xs">
                  {customers.length === 0 ? (
                    <option value="">Select customer organization...</option>
                  ) : (
                    customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                    ))
                  )}
                </select>
                <select value={exReasonCat} onChange={(e) => setExReasonCat(e.target.value as ExceptionReasonCategory)} className="ui-input rounded-lg px-2.5 py-1.5 text-xs">
                  <option value="Plugin Not Licensed">Plugin Not Licensed</option>
                  <option value="ACL Restricted">ACL Restricted</option>
                  <option value="Out of Phase Scope">Out of Phase Scope</option>
                  <option value="Custom Architecture">Custom Architecture</option>
                  <option value="Decommissioned">Decommissioned</option>
                </select>
              </div>
              <textarea
                rows={2}
                required
                value={exJustification}
                onChange={(e) => setExJustification(e.target.value)}
                placeholder={`Explain why ${exceptionTargetTable.name} should be exempted...`}
                className="ui-input w-full rounded-lg px-2.5 py-1.5 text-xs resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canApproveException ? (
                  <label className="flex items-center gap-2 text-[11px] font-medium">
                    <input type="checkbox" checked={exAutoApprove} onChange={(e) => setExAutoApprove(e.target.checked)} className="accent-[var(--color-action-primary)]" />
                    <span>Approve exception immediately (Admin privilege)</span>
                  </label>
                ) : (
                  <span className="text-[11px] text-[var(--color-text-secondary)]">Submitted as Pending for Administrator approval.</span>
                )}
                <button type="submit" disabled={savingException || customers.length === 0} className="ui-btn-primary px-3.5 py-1.5 rounded-lg font-semibold disabled:opacity-50">
                  {savingException ? 'Saving...' : 'Submit Exception'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {displayedTables.map((tbl: PdiIngestedTable) => {
              const isExpanded = expandedTable === tbl.name;
              const rows = tbl.sampleRecords || [];
              const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
              const reach =
                tbl.reachability ||
                (tbl.status === 'error' ? 'table_unavailable' : tbl.recordCount > 0 ? 'reachable_populated' : 'reachable_empty');
              const isExemptApproved = approvedExSet.has(tbl.name);
              const isExemptPending = pendingExSet.has(tbl.name);
              const reachBadgeClass =
                reach === 'reachable_populated'
                  ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                  : reach === 'reachable_empty'
                    ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                    : reach === 'acl_restricted'
                      ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                      : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]';
              const reachLabel =
                reach === 'reachable_populated'
                  ? 'REACHABLE · POPULATED'
                  : reach === 'reachable_empty'
                    ? 'REACHABLE · EMPTY (0)'
                    : reach === 'acl_restricted'
                      ? `ACL RESTRICTED${tbl.httpStatus ? ` (${tbl.httpStatus})` : ''}`
                      : `UNAVAILABLE${tbl.httpStatus ? ` (${tbl.httpStatus})` : ''}`;

              return (
                <div key={tbl.name} className="ui-surface rounded-xl overflow-hidden">
                  <div className="p-3 flex items-center justify-between gap-3">
                    <button type="button" onClick={() => setExpandedTable(isExpanded ? null : tbl.name)} className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer">
                      {isExpanded ? <ChevronDown className="w-4 h-4 shrink-0" /> : <ChevronRight className="w-4 h-4 shrink-0" />}
                      <Database className="w-4 h-4 text-[#0a76db] dark:text-[#6fb5f7] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-mono text-xs flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{tbl.name}</span>
                          {tbl.label && <span className="font-sans text-[10px] text-[var(--color-text-secondary)]">({tbl.label})</span>}
                        </div>
                        <div className="text-[10px] text-[var(--color-text-secondary)] tabular-nums">
                          Rows: <strong>{tbl.recordCount}</strong>
                          {tbl.missingReason && <span className="ml-2 text-[var(--color-warning-text)]">· {tbl.missingReason}</span>}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {isExemptApproved && <span className="font-mono text-[10px] font-semibold text-[var(--color-success-text)]">EXEMPTED</span>}
                      {!isExemptApproved && isExemptPending && <span className="font-mono text-[10px] font-semibold text-[var(--color-warning-text)]">PENDING</span>}
                      {reach !== 'reachable_populated' && canRequestException && !isExemptApproved && (
                        <button
                          type="button"
                          onClick={() => {
                            setExceptionTargetTable(tbl);
                            setExReasonCat(reach === 'acl_restricted' ? 'ACL Restricted' : 'Plugin Not Licensed');
                          }}
                          className="ui-btn-secondary px-2 py-1 rounded-md text-[10px] font-semibold"
                        >
                          Log Exception
                        </button>
                      )}
                      <span className={`font-mono text-[10px] px-2 py-0.5 rounded font-semibold whitespace-nowrap ${reachBadgeClass}`}>{reachLabel}</span>
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="border-t border-[var(--color-border-default)] bg-[var(--color-bg-canvas)] p-3">
                      {rows.length === 0 ? (
                        <div className="text-[var(--color-text-secondary)] text-[11px] italic flex items-center gap-1.5">
                          <Table2 className="w-3.5 h-3.5" />
                          <span>{tbl.errorMessage || tbl.missingReason || '0 records returned on the connected instance.'}</span>
                        </div>
                      ) : (
                        <div className="ui-surface ui-table-scroll max-h-48 rounded-lg">
                          <table className="ui-table text-left text-[11px] font-mono">
                            <thead className="uppercase text-[10px]">
                              <tr>{columns.map((c, idx) => <th key={c} className={idx === 0 ? 'is-pinned-left' : ''}>{c}</th>)}</tr>
                            </thead>
                            <tbody>
                              {rows.map((row, rIdx) => (
                                <tr key={rIdx}>{columns.map((c, idx) => <td key={c} className={idx === 0 ? 'is-pinned-left font-semibold' : ''}>{row[c] || '-'}</td>)}</tr>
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
        </div>
      </div>
    </div>
  );
};
