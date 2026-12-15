import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  Filter,
  Layers,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { PdiConfig, PdiIngestedTable } from '../../types/csdm';
import { CSDM_5_HIERARCHY_SPEC, CsdmHierarchyRow } from '../../data/csdmHierarchyData';

interface CsdmHierarchyMatrixProps {
  pdiConfig: PdiConfig;
  onInspectTable?: (tableName: string) => void;
}

type LevelFilter = 'all' | 0 | 1 | 2 | 3 | 4 | 5 | 6;
type StatusFilter = 'all' | 'populated' | 'empty' | 'not_scanned' | 'acl_restricted' | 'missing';

export const CsdmHierarchyMatrix: React.FC<CsdmHierarchyMatrixProps> = ({
  pdiConfig,
  onInspectTable,
}) => {
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRowIndex, setExpandedRowIndex] = useState<number | null>(null);

  // Map ingested tables by name for quick O(1) lookup
  const tableMap = useMemo(() => {
    const map = new Map<string, PdiIngestedTable>();
    for (const t of pdiConfig.ingestedTables) {
      map.set(t.name.toLowerCase(), t);
    }
    return map;
  }, [pdiConfig.ingestedTables]);

  // Evaluate each hierarchy row's live PDI status
  const evaluatedRows = useMemo(() => {
    return CSDM_5_HIERARCHY_SPEC.map((row, index) => {
      let totalRows = 0;
      let hasPopulated = false;
      let hasEmpty = false;
      let hasNotScanned = false;
      let hasAclRestricted = false;
      let hasUnavailable = false;
      let firstHttpStatus: number | undefined;

      const tableDetails = row.tableNames.map((tableName) => {
        const found = tableMap.get(tableName.toLowerCase());
        if (!found) {
          hasNotScanned = true;
          return {
            tableName,
            status: 'not_scanned' as const,
            recordCount: 0,
            httpStatus: undefined as number | undefined,
            errorMessage: 'Not queried yet — run Scan / Sync Live PDI to probe this table.',
            sampleRecords: [],
          };
        }
        if (found.status === 'pending') {
          hasNotScanned = true;
          return {
            tableName,
            status: 'not_scanned' as const,
            recordCount: 0,
            httpStatus: undefined as number | undefined,
            errorMessage: 'Pending PDI synchronization.',
            sampleRecords: [],
          };
        }
        if (found.status === 'error') {
          if (found.reachability === 'acl_restricted' || found.httpStatus === 403) {
            hasAclRestricted = true;
            firstHttpStatus = firstHttpStatus ?? found.httpStatus ?? 403;
            return {
              tableName,
              status: 'acl_restricted' as const,
              recordCount: 0,
              httpStatus: found.httpStatus ?? 403,
              errorMessage: found.missingReason || found.errorMessage || 'HTTP 403: ACL restricted for current ServiceNow user.',
              sampleRecords: [],
            };
          }
          hasUnavailable = true;
          firstHttpStatus = firstHttpStatus ?? found.httpStatus;
          return {
            tableName,
            status: found.reachability === 'table_unavailable' || found.httpStatus === 400 || found.httpStatus === 404
              ? ('unavailable' as const)
              : ('error' as const),
            recordCount: 0,
            httpStatus: found.httpStatus,
            errorMessage: found.missingReason || found.errorMessage || 'Table unavailable or query failed in PDI',
            sampleRecords: [],
          };
        }
        totalRows += found.recordCount;
        if (found.recordCount > 0) {
          hasPopulated = true;
        } else {
          hasEmpty = true;
        }
        return {
          tableName,
          status: found.recordCount > 0 ? ('populated' as const) : ('empty' as const),
          recordCount: found.recordCount,
          httpStatus: found.httpStatus ?? 200,
          errorMessage: found.errorMessage,
          sampleRecords: found.sampleRecords || [],
        };
      });

      let overallStatus: 'populated' | 'empty' | 'not_scanned' | 'acl_restricted' | 'missing';
      if (hasPopulated) {
        overallStatus = 'populated';
      } else if (hasEmpty) {
        overallStatus = 'empty';
      } else if (hasAclRestricted) {
        overallStatus = 'acl_restricted';
      } else if (hasUnavailable) {
        overallStatus = 'missing';
      } else if (hasNotScanned) {
        overallStatus = 'not_scanned';
      } else {
        overallStatus = 'missing';
      }

      return {
        ...row,
        index,
        tableDetails,
        totalRows,
        overallStatus,
        firstHttpStatus,
      };
    });
  }, [tableMap]);

  // Aggregate statistics
  const stats = useMemo(() => {
    let populatedCount = 0;
    let emptyCount = 0;
    let notScannedCount = 0;
    let aclRestrictedCount = 0;
    let missingCount = 0;
    let totalLiveRows = 0;

    for (const row of evaluatedRows) {
      if (row.overallStatus === 'populated') populatedCount++;
      else if (row.overallStatus === 'empty') emptyCount++;
      else if (row.overallStatus === 'not_scanned') notScannedCount++;
      else if (row.overallStatus === 'acl_restricted') aclRestrictedCount++;
      else missingCount++;
      totalLiveRows += row.totalRows;
    }

    return {
      totalEntities: evaluatedRows.length,
      populatedCount,
      emptyCount,
      notScannedCount,
      aclRestrictedCount,
      missingCount,
      totalLiveRows,
    };
  }, [evaluatedRows]);

  // Filter rows
  const filteredRows = useMemo(() => {
    return evaluatedRows.filter((row) => {
      if (levelFilter !== 'all' && row.levelNumber !== levelFilter) return false;
      if (statusFilter !== 'all' && row.overallStatus !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesEntity = row.entityName.toLowerCase().includes(q);
        const matchesDomain = row.domain.toLowerCase().includes(q);
        const matchesExpr = row.tableExpression.toLowerCase().includes(q);
        const matchesParent = row.parentTable.toLowerCase().includes(q);
        const matchesAnyTable = row.tableNames.some((t) => t.toLowerCase().includes(q));
        if (!matchesEntity && !matchesDomain && !matchesExpr && !matchesParent && !matchesAnyTable) {
          return false;
        }
      }
      return true;
    });
  }, [evaluatedRows, levelFilter, statusFilter, searchQuery]);

  const levelBadges: Record<number, string> = {
    0: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-border-strong)]',
    1: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[#0a76db]/30',
    2: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[#0a76db]/40',
    3: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)]/40',
    4: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-[var(--color-warning-text)]/30',
    5: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[#0a76db]/30',
    6: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border-[var(--color-border-default)]',
  };

  return (
    <div className="space-y-4">
      {/* Top Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
        <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3">
          <div className="text-[11px] text-[var(--color-text-secondary)]">Total CSDM 5 Entities</div>
          <div className="text-lg font-bold font-mono text-[var(--color-text-primary)] mt-0.5">
            {stats.totalEntities} Classes
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-0.5">Levels 0 through 6</div>
        </div>

        <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3">
          <div className="text-[11px] text-[var(--color-text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--color-action-primary)]"></span>
            Populated in PDI
          </div>
          <div className="text-lg font-bold font-mono text-[var(--color-action-primary)] mt-0.5">
            {stats.populatedCount} / {stats.totalEntities}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-0.5">
            {stats.totalLiveRows.toLocaleString()} total live rows
          </div>
        </div>

        <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3">
          <div className="text-[11px] text-[var(--color-text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--color-warning-text)]"></span>
            0 Rows (Empty in PDI)
          </div>
          <div className="text-lg font-bold font-mono text-[var(--color-warning-text)] mt-0.5">
            {stats.emptyCount} Classes
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-0.5">
            Schema exists, awaiting ingestion
          </div>
        </div>

        <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3">
          <div className="text-[11px] text-[var(--color-text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--color-danger-text)]"></span>
            Unavailable / ACL / Unscanned
          </div>
          <div className="text-lg font-bold font-mono text-[var(--color-danger-text)] mt-0.5">
            {stats.missingCount + stats.aclRestrictedCount + stats.notScannedCount} Classes
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-0.5">
            {stats.missingCount} plugin/400 · {stats.aclRestrictedCount} ACL · {stats.notScannedCount} unscanned
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] mr-1 flex items-center gap-1">
            <Filter className="w-3 h-3 text-[var(--color-action-primary)]" /> Level:
          </span>
          <button
            type="button"
            onClick={() => setLevelFilter('all')}
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition ${
              levelFilter === 'all'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            All (0-6)
          </button>
          {[0, 1, 2, 3, 4, 5, 6].map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setLevelFilter(lvl as LevelFilter)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition ${
                levelFilter === lvl
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              L{lvl}
            </button>
          ))}

          <span className="text-[var(--color-border-strong)] mx-1">|</span>

          <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] mr-1">Status:</span>
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'populated', label: 'Populated' },
              { id: 'empty', label: 'Empty' },
              { id: 'not_scanned', label: 'Unscanned' },
              { id: 'acl_restricted', label: 'ACL (403)' },
              { id: 'missing', label: 'Unavailable' },
            ] as { id: StatusFilter; label: string }[]
          ).map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStatusFilter(st.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition ${
                statusFilter === st.id
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search hierarchy, table, domain..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="ui-input w-full rounded-md pl-8 pr-3 py-1 text-[11px]"
          />
        </div>
      </div>

      {/* Authoritative Hierarchy Table */}
      <div className="ui-surface rounded-xl overflow-hidden">
        <div className="ui-table-scroll">
          <table className="ui-table text-left text-[11px]">
            <thead>
              <tr className="text-[10px] font-mono uppercase tracking-wider">
                <th className="is-pinned-left whitespace-nowrap">Entity / Class Name</th>
                <th className="whitespace-nowrap">Hierarchy Level</th>
                <th className="whitespace-nowrap">CSDM 5 Domain</th>
                <th className="whitespace-nowrap">ServiceNow Table Name</th>
                <th className="whitespace-nowrap">Live PDI Status</th>
                <th className="whitespace-nowrap">Parent Table</th>
              </tr>
            </thead>
            <tbody className="font-sans">
              {filteredRows.map((row) => {
                const isExpanded = expandedRowIndex === row.index;
                const badgeClass = levelBadges[row.levelNumber] || levelBadges[6];

                return (
                  <React.Fragment key={row.index}>
                    <tr
                      onClick={() => setExpandedRowIndex(isExpanded ? null : row.index)}
                      className={`cursor-pointer transition ${
                        isExpanded ? 'bg-[var(--color-bg-hover)]' : ''
                      }`}
                    >
                      {/* Pinned Entity / Class Name */}
                      <td className="is-pinned-left text-[var(--color-text-primary)] font-bold align-top">
                        <div className="flex items-center gap-1.5">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-secondary)] shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-[var(--color-text-secondary)] shrink-0" />
                          )}
                          <span>{row.entityName}</span>
                        </div>
                      </td>

                      {/* Hierarchy Level */}
                      <td className="whitespace-nowrap align-top">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono border font-semibold ${badgeClass}`}
                        >
                          {row.level}
                        </span>
                      </td>

                      {/* CSDM 5 Domain */}
                      <td className="text-[var(--color-text-secondary)] whitespace-nowrap align-top font-medium">
                        {row.domain}
                      </td>

                      {/* ServiceNow Table Name */}
                      <td className="font-mono text-[11px] text-[var(--color-link)] align-top max-w-[280px] break-words">
                        {row.tableExpression}
                      </td>

                      {/* Live PDI Status */}
                      <td className="align-top whitespace-nowrap font-mono text-[10px]">
                        {row.overallStatus === 'populated' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--color-success-bg)] text-[var(--color-success-text)] border border-[var(--color-border-strong)] font-semibold">
                            <CheckCircle2 className="w-3 h-3 text-[var(--color-action-primary)]" />
                            {row.totalRows.toLocaleString()} rows
                          </span>
                        ) : row.overallStatus === 'empty' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-[var(--color-warning-text)]/30 font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            0 rows (Empty)
                          </span>
                        ) : row.overallStatus === 'not_scanned' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)] font-semibold">
                            <Info className="w-3 h-3" />
                            Not Scanned Yet
                          </span>
                        ) : row.overallStatus === 'acl_restricted' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-[var(--color-warning-text)]/30 font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            ACL Restricted (403)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-[var(--color-danger-text)]/30 font-semibold">
                            <XCircle className="w-3 h-3" />
                            Plugin Inactive / {row.firstHttpStatus || 404}
                          </span>
                        )}
                      </td>

                      {/* Parent Table */}
                      <td className="font-mono text-[11px] text-[var(--color-text-secondary)] align-top whitespace-nowrap">
                        {row.parentTable}
                      </td>
                    </tr>

                    {/* Expanded Detail Tray */}
                    {isExpanded && (
                      <tr className="bg-[var(--color-bg-subtle)]">
                        <td colSpan={6} className="p-3 border-t border-[var(--color-border-default)]">
                          <div className="space-y-2.5 pl-6">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-[var(--color-text-primary)]">
                                Underlying ServiceNow Table Breakdown ({row.tableNames.length} mapped):
                              </span>
                              <span className="text-[var(--color-text-secondary)] font-mono text-[10px]">
                                Parent: {row.parentTable}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                              {row.tableDetails.map((detail) => (
                                <div
                                  key={detail.tableName}
                                  className="p-2.5 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] flex flex-col justify-between"
                                >
                                  <div className="flex items-center justify-between font-mono text-[11px] gap-2">
                                    <span className="font-semibold text-[var(--color-text-primary)] truncate">
                                      {detail.tableName}
                                    </span>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {detail.status === 'populated' ? (
                                        <span className="text-[var(--color-success-text)] font-bold">
                                          {detail.recordCount.toLocaleString()} rows
                                        </span>
                                      ) : detail.status === 'empty' ? (
                                        <span className="text-[var(--color-warning-text)]">0 rows</span>
                                      ) : detail.status === 'not_scanned' ? (
                                        <span className="text-[var(--color-text-secondary)] text-[10px]">
                                          Not Scanned
                                        </span>
                                      ) : detail.status === 'acl_restricted' ? (
                                        <span className="text-[var(--color-warning-text)] text-[10px]">
                                          403 ACL
                                        </span>
                                      ) : (
                                        <span className="text-[var(--color-danger-text)] text-[10px]">
                                          {detail.httpStatus || 404} / Unavailable
                                        </span>
                                      )}
                                      {onInspectTable && detail.status !== 'not_scanned' && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onInspectTable(detail.tableName);
                                          }}
                                          className="text-[var(--color-link)] hover:underline"
                                          title="Inspect table rows"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {detail.errorMessage && (
                                    <div
                                      className={`text-[10px] mt-1 font-sans ${
                                        detail.status === 'not_scanned'
                                          ? 'text-[var(--color-text-secondary)]'
                                          : detail.status === 'acl_restricted'
                                            ? 'text-[var(--color-warning-text)]'
                                            : 'text-[var(--color-danger-text)]'
                                      }`}
                                    >
                                      {detail.errorMessage}
                                    </div>
                                  )}

                                  {detail.sampleRecords.length > 0 && (
                                    <div className="mt-2 pt-1.5 border-t border-[var(--color-border-default)] text-[10px] text-[var(--color-text-secondary)]">
                                      Sample keys: {Object.keys(detail.sampleRecords[0]).slice(0, 4).join(', ')}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
