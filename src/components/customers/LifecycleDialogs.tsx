import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Trash2, X } from 'lucide-react';
import type { CustomerScenarioRecord } from '../../types/enterprise';
import {
  ApiError,
  ClonePart,
  CustomerWithStats,
  DeleteImpact,
  ProjectSummary,
  cloneCustomerScenarios,
  cloneProjectPlan,
  deleteCustomer,
  deleteProject,
  fetchCustomerDeleteImpact,
  fetchProjectDeleteImpact,
} from '../../services/enterpriseApi';

const COUNT_LABELS: Record<string, string> = {
  project_members: 'team members',
  project_charters: 'charters',
  project_milestones: 'milestones',
  sprints: 'sprints',
  stories: 'stories',
  project_risks: 'risks',
  action_plans: 'action items',
  cmdb_snapshots: 'CMDB snapshots',
  project_value_cases: 'Value & ROI cases',
  customer_scenarios: 'scenarios',
  customer_table_exceptions: 'table exception requests',
  ci_overrides: 'CI inspector edits',
};

const Shell: React.FC<{ label: string; onClose: () => void; children: React.ReactNode }> = ({ label, onClose, children }) => (
  <div
    className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
    role="dialog"
    aria-modal="true"
    aria-label={label}
  >
    <div className="ui-surface rounded-2xl w-full max-w-lg p-6 max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-base font-bold text-[var(--color-text-primary)]">{label}</h3>
        <button type="button" onClick={onClose} className="ui-btn-secondary p-1.5 rounded-lg" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

/**
 * Delete a customer (with all its projects) or one project. Shows what will be removed and
 * needs the record's code typed in; the server checks the same code and the owner/admin rule.
 */
export const DeleteRecordDialog: React.FC<{
  kind: 'customer' | 'project';
  id: string;
  onClose: () => void;
  onDeleted: () => void;
}> = ({ kind, id, onClose, onDeleted }) => {
  const [impact, setImpact] = useState<DeleteImpact | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const load = kind === 'customer' ? fetchCustomerDeleteImpact : fetchProjectDeleteImpact;
    load(id)
      .then((r) => setImpact(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [kind, id]);

  const rec = impact ? (kind === 'customer' ? impact.customer : impact.project) : null;
  const code = rec?.code || '';
  const counts = (Object.entries(impact?.counts || {}) as [string, number][]).filter(([, n]) => n > 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (kind === 'customer') await deleteCustomer(id, typed);
      else await deleteProject(id, typed);
      onDeleted();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell label={kind === 'customer' ? 'Delete customer' : 'Delete project'} onClose={onClose}>
      {!impact && !error && <p className="text-xs text-[var(--color-text-secondary)]">Checking what would be removed…</p>}
      {impact && rec && (
        <div className="space-y-3 text-xs text-[var(--color-text-primary)]">
          <div className="p-3 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              This permanently deletes <strong>{rec.name}</strong> ({rec.code}) from this app's database. It cannot be undone.
              Nothing is deleted in ServiceNow.
            </div>
          </div>
          {kind === 'customer' && (impact.projects?.length || 0) > 0 && (
            <div>
              <div className="font-semibold mb-1">Projects that will be deleted with it ({impact.projects!.length}):</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {impact.projects!.map((p) => (
                  <li key={p.id}>
                    {p.name} <span className="font-mono text-[var(--color-text-secondary)]">({p.code})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <div className="font-semibold mb-1">Also removed:</div>
            {counts.length === 0 ? (
              <div className="text-[var(--color-text-secondary)]">No other records.</div>
            ) : (
              <ul className="list-disc pl-5 space-y-0.5" data-testid="delete-impact">
                {counts.map(([k, n]) => (
                  <li key={k}>
                    {n} {COUNT_LABELS[k] || k}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!impact.canDelete ? (
            <div className="text-[var(--color-warning-text)]">
              Only an administrator or the person who created this {kind} can delete it. You can set its status to archived instead.
            </div>
          ) : (
            <label className="block">
              <span className="block font-semibold mb-1">
                Type <span className="font-mono">{code}</span> to confirm
              </span>
              <input
                className="ui-input w-full rounded-lg px-3 py-2 font-mono"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-label="Confirmation code"
                autoFocus
              />
            </label>
          )}
        </div>
      )}
      {error && <div className="mt-3 text-xs text-[var(--color-danger-text)]" role="alert">{error}</div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="ui-btn-secondary px-3 py-2 rounded-lg text-xs font-semibold">
          Cancel
        </button>
        {impact?.canDelete && (
          <button
            type="button"
            disabled={busy || typed.trim().toUpperCase() !== code.toUpperCase()}
            onClick={submit}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[var(--color-danger-text)] text-white disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete permanently
          </button>
        )}
      </div>
    </Shell>
  );
};

const PART_LABELS: Record<ClonePart, string> = {
  charter: 'Charter (summary, business case, objectives, scope, success criteria; not the sponsor)',
  milestones: 'Milestones (titles and deliverables; progress reset)',
  sprints: 'Sprints (names and goals; dates set to this project)',
  stories: 'Stories (backlog; no assignees, no sprint links)',
  risks: 'Risks (reopened, owned by you)',
  actionPlans: 'Action items (reopened, owned by you)',
};

/** Copy plan content from another project the user can see into this one. */
export const ClonePlanDialog: React.FC<{
  target: ProjectSummary;
  projects: ProjectSummary[];
  onClose: () => void;
  onDone: (summary: string) => void;
}> = ({ target, projects, onClose, onDone }) => {
  const sources = useMemo(() => projects.filter((p) => p.id !== target.id), [projects, target.id]);
  const [sourceId, setSourceId] = useState(sources[0]?.id || '');
  const [parts, setParts] = useState<ClonePart[]>(['charter', 'milestones', 'stories', 'risks', 'actionPlans']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (p: ClonePart) => setParts((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await cloneProjectPlan(target.id, sourceId, parts);
      const c = r.data.counts;
      onDone(Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', '));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell label={`Copy a plan into ${target.name}`} onClose={onClose}>
      <div className="space-y-3 text-xs text-[var(--color-text-primary)]">
        <p className="text-[var(--color-text-secondary)]">
          Copies are added to this project; nothing already here is removed. A copied charter replaces this project's charter text.
          People, sponsors, ServiceNow details and progress are never copied.
        </p>
        <label className="block">
          <span className="block font-semibold mb-1">Copy from</span>
          <select className="ui-input w-full rounded-lg px-3 py-2" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            {sources.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code}) · {p.customerName}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="space-y-1.5">
          <legend className="font-semibold mb-1">What to copy</legend>
          {(Object.keys(PART_LABELS) as ClonePart[]).map((p) => (
            <label key={p} className="flex items-start gap-2">
              <input type="checkbox" checked={parts.includes(p)} onChange={() => toggle(p)} className="mt-0.5" />
              <span>{PART_LABELS[p]}</span>
            </label>
          ))}
        </fieldset>
      </div>
      {error && <div className="mt-3 text-xs text-[var(--color-danger-text)]" role="alert">{error}</div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="ui-btn-secondary px-3 py-2 rounded-lg text-xs font-semibold">
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !sourceId || parts.length === 0}
          onClick={submit}
          className="ui-btn-primary px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <Copy className="w-3.5 h-3.5" /> Copy into this project
        </button>
      </div>
    </Shell>
  );
};

/** Copy scenarios from any customer the user can see into this customer. */
export const CloneScenariosDialog: React.FC<{
  target: CustomerWithStats;
  customers: CustomerWithStats[];
  scenarios: CustomerScenarioRecord[];
  onClose: () => void;
  onDone: (count: number) => void;
}> = ({ target, customers, scenarios, onClose, onDone }) => {
  const candidates = scenarios.filter((s) => s.customerId !== target.id);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => customers.find((c) => c.id === id)?.name || id;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await cloneCustomerScenarios(target.id, picked);
      onDone(r.data.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell label={`Copy scenarios into ${target.name}`} onClose={onClose}>
      <p className="text-xs text-[var(--color-text-secondary)] mb-3">
        Copies start as planned, are not linked to a project and leave the primary service blank for you to fill in.
      </p>
      {candidates.length === 0 ? (
        <div className="text-xs text-[var(--color-text-secondary)]">No scenarios from other customers to copy.</div>
      ) : (
        <div className="space-y-1.5 text-xs max-h-72 overflow-y-auto">
          {candidates.map((s) => (
            <label key={s.id} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={picked.includes(s.id)}
                onChange={() => setPicked((cur) => (cur.includes(s.id) ? cur.filter((x) => x !== s.id) : [...cur, s.id]))}
              />
              <span>
                <strong>{s.title}</strong>{' '}
                <span className="text-[var(--color-text-secondary)]">
                  · {nameOf(s.customerId)} · CSDM {s.targetStage}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {error && <div className="mt-3 text-xs text-[var(--color-danger-text)]" role="alert">{error}</div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="ui-btn-secondary px-3 py-2 rounded-lg text-xs font-semibold">
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || picked.length === 0}
          onClick={submit}
          className="ui-btn-primary px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <Copy className="w-3.5 h-3.5" /> Copy {picked.length || ''} scenario{picked.length === 1 ? '' : 's'}
        </button>
      </div>
    </Shell>
  );
};
