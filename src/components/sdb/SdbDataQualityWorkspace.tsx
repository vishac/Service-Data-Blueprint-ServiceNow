import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, Search, ShieldAlert } from 'lucide-react';
import type { SdbAuditTask } from '../../types/sdb';
import { fetchSdbTasks, updateSdbTaskStatus } from '../../services/sdbApi';

interface SdbDataQualityWorkspaceProps {
  projectId?: string | null;
  pdiInstanceUrl?: string;
  onOpenBlueprints: () => void;
}

const STATUS_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Tasks' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'deferred', label: 'Deferred' },
];

export const SdbDataQualityWorkspace: React.FC<SdbDataQualityWorkspaceProps> = ({
  projectId,
  pdiInstanceUrl,
  onOpenBlueprints,
}) => {
  const [tasks, setTasks] = useState<SdbAuditTask[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [ownerSearch, setOwnerSearch] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assessmentLocked, setAssessmentLocked] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSdbTasks({ projectId });
      setTasks(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load actionable CI tasks.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const filteredTasks = useMemo(() => {
    const q = ownerSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ciName.toLowerCase().includes(q) ||
        t.ciClass.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.supportGroup.toLowerCase().includes(q) ||
        t.plainEnglishTitle.toLowerCase().includes(q)
      );
    });
  }, [tasks, statusFilter, ownerSearch]);

  const handleStatusChange = async (taskId: string, nextStatus: SdbAuditTask['status']) => {
    setBusyId(taskId);
    setErrorMsg(null);
    try {
      const res = await updateSdbTaskStatus(taskId, nextStatus);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      setAssessmentLocked(res.assessmentModeLocked);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update task status.');
    } finally {
      setBusyId(null);
    }
  };

  const cleanHost = pdiInstanceUrl ? pdiInstanceUrl.replace(/\/$/, '') : '';
  const openCount = tasks.filter((t) => t.status === 'open').length;
  const resolvedCount = tasks.filter((t) => t.status === 'resolved').length;

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--color-border)]">
        <div className="space-y-1 max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight">My Actionable CIs · Data Quality Workspace</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Stakeholder remediation queue translated into plain-English ownership actions sorted by downstream Business Service blast radius.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)] pt-1 tabular-nums">
            <span>{openCount.toLocaleString()} open</span>
            <span aria-hidden="true">·</span>
            <span>{resolvedCount.toLocaleString()} resolved</span>
            <span aria-hidden="true">·</span>
            <span>{tasks.length.toLocaleString()} total prioritized items</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenBlueprints}
          className="px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-xs font-medium hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
        >
          Back to Blueprints
        </button>
      </div>

      {assessmentLocked && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            Task status saved in CI Compass. Live writes back to ServiceNow remain paused while Assessment Mode is enabled.
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === tab.id
                  ? 'bg-[var(--color-action-primary)] text-white'
                  : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={ownerSearch}
            onChange={(e) => setOwnerSearch(e.target.value)}
            placeholder="Filter by CI, owner, support group or issue"
            className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] pl-9 pr-3 py-2 text-xs"
          />
        </div>
      </div>

      {loading ? (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-8 text-sm text-[var(--color-text-muted)]">
          Loading prioritized CI remediation tasks...
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-8 text-center space-y-3">
          <div className="text-sm font-medium">No actionable CI tasks match the current filter</div>
          <p className="text-xs text-[var(--color-text-muted)] max-w-md mx-auto">
            Run an audit from Service Data Blueprint &amp; ROI to generate plain-English stakeholder fixes across your CMDB universe.
          </p>
          <button
            type="button"
            onClick={onOpenBlueprints}
            className="px-4 py-2 rounded-lg bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)]"
          >
            Open Service Data Blueprints
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--color-border)] text-[var(--color-text-muted)]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Configuration Item</th>
                <th className="py-2.5 px-3 font-medium">Owner & Group</th>
                <th className="py-2.5 px-3 font-medium">Plain-English Action</th>
                <th className="py-2.5 px-3 font-medium text-right">Impact Score</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {filteredTasks.map((task) => (
                <tr key={task.id} className="hover:bg-[var(--color-bg-subtle)]/40 align-top">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-[var(--color-text-primary)]">{task.ciName}</div>
                    <div className="text-[11px] font-mono text-[var(--color-text-muted)] mt-0.5">
                      {task.ciClass} · {task.severity}
                    </div>
                    {cleanHost && (
                      <a
                        href={`${cleanHost}/cmdb_ci.do?sys_id=${encodeURIComponent(task.ciId)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--color-action-primary)] hover:underline mt-1"
                      >
                        Open CI in ServiceNow <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </td>
                  <td className="py-3 px-3">
                    <div className="text-[var(--color-text-primary)]">{task.ownerName}</div>
                    <div className="text-[11px] text-[var(--color-text-muted)] mt-0.5">{task.supportGroup}</div>
                  </td>
                  <td className="py-3 px-3 max-w-md">
                    <div className="font-medium text-[var(--color-text-primary)]">{task.plainEnglishTitle}</div>
                    <div className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">{task.recommendedFix}</div>
                    {task.missingFieldsOrLinks.length > 0 && (
                      <div className="text-[11px] text-[var(--color-text-muted)] mt-1">
                        Required: {task.missingFieldsOrLinks.join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums">
                    <div className="font-semibold">{task.impactScore}</div>
                    <div className="text-[11px] text-[var(--color-text-muted)]">
                      {task.impactedServicesCount} services
                    </div>
                  </td>
                  <td className="py-3 px-3 capitalize text-[var(--color-text-secondary)]">
                    {task.status.replace('_', ' ')}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {task.status !== 'resolved' ? (
                        <>
                          {task.status === 'open' && (
                            <button
                              type="button"
                              disabled={busyId === task.id}
                              onClick={() => void handleStatusChange(task.id, 'in_progress')}
                              className="px-2 py-1 rounded border border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]"
                            >
                              Start
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            onClick={() => void handleStatusChange(task.id, 'resolved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--color-action-primary)] text-white hover:bg-[var(--color-action-hover)]"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Mark Fixed
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          onClick={() => void handleStatusChange(task.id, 'open')}
                          className="px-2.5 py-1 rounded border border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]"
                        >
                          Reopen
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
