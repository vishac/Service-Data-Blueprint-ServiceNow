import React, { useEffect, useState } from 'react';

interface BlueprintSummary {
  sys_id: string;
  name: string;
  csdm_stage: string;
  framework_family: string;
  target_table: string;
  active: boolean;
  last_compliance_pct: number;
}

interface ActionableTask {
  sys_id: string;
  ci_sys_id: string;
  ci_name: string;
  ci_class: string;
  severity: string;
  plain_english_title: string;
  recommended_fix: string;
  impact_score: number;
  status: string;
}

declare global {
  interface Window {
    g_ck?: string;
  }
}

async function snFetch(path: string, init?: RequestInit) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (window.g_ck) {
    headers['X-UserToken'] = window.g_ck;
  }
  const res = await fetch(`/api/x_1900530_ci_compa/compass${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: { ...headers, ...(init?.headers as Record<string, string>) },
  });
  if (!res.ok) {
    throw new Error(`ServiceNow API returned HTTP ${res.status}`);
  }
  return res.json();
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<'blueprints' | 'tasks'>('blueprints');
  const [blueprints, setBlueprints] = useState<BlueprintSummary[]>([]);
  const [tasks, setTasks] = useState<ActionableTask[]>([]);
  const [lastAuditNote, setLastAuditNote] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = async () => {
    setLoading(true);
    setError(null);
    try {
      const [bpJson, taskJson] = await Promise.all([snFetch('/blueprints'), snFetch('/tasks')]);
      setBlueprints(Array.isArray(bpJson?.result) ? bpJson.result : []);
      setTasks(Array.isArray(taskJson?.result) ? taskJson.result : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load ServiceNow workspace telemetry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
  }, []);

  const handleRunAudit = async (blueprintId: string) => {
    setBusyId(blueprintId);
    setError(null);
    try {
      const res = await snFetch('/audit/run', {
        method: 'POST',
        body: JSON.stringify({ blueprint_id: blueprintId }),
      });
      const r = res?.result;
      if (r) {
        setLastAuditNote(
          `Evaluated ${r.exact_universe_count} exact records (${r.db_profile}): ${r.compliance_pct}% compliant, blast radius ${r.blast_radius_score}.`,
        );
      }
      await loadWorkspace();
    } catch (err: any) {
      setError(err?.message || 'Audit execution failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePreviewFix = async (task: ActionableTask) => {
    setBusyId(task.sys_id);
    setError(null);
    try {
      const res = await snFetch('/remediate/preview', {
        method: 'POST',
        body: JSON.stringify({
          task_sys_id: task.sys_id,
          ci_sys_id: task.ci_sys_id,
          class_name: task.ci_class,
          values: {},
        }),
      });
      const locked = Boolean(res?.result?.assessment_mode_locked);
      setLastAuditNote(
        locked
          ? `IRE dry-run validated for ${task.ci_name}. Assessment Mode write lock is active.`
          : `IRE dry-run validated for ${task.ci_name}. Ready for owner approval.`,
      );
    } catch (err: any) {
      setError(err?.message || 'IRE preview failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="cic-shell">
      <header className="cic-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 18 }}>CI Compass · Service Data Blueprint</h1>
          <div style={{ fontSize: 12, color: 'var(--cic-text-secondary)', marginTop: 4 }}>
            Native GlideAggregate Audits · RaptorDB &amp; MariaDB Safe · User Profile Theme Inherited
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`cic-btn ${tab === 'blueprints' ? 'cic-btn-primary' : ''}`}
            onClick={() => setTab('blueprints')}
          >
            Blueprints &amp; Audits ({blueprints.length})
          </button>
          <button
            type="button"
            className={`cic-btn ${tab === 'tasks' ? 'cic-btn-primary' : ''}`}
            onClick={() => setTab('tasks')}
          >
            My Actionable CIs ({tasks.length})
          </button>
          <a href="/now/cmdb/home" className="cic-btn" style={{ textDecoration: 'none' }}>
            Open CMDB Workspace
          </a>
        </div>
      </header>

      {error && (
        <div className="cic-card" role="alert">
          {error}
        </div>
      )}

      {lastAuditNote && (
        <div className="cic-card" aria-live="polite">
          {lastAuditNote}
        </div>
      )}

      {loading ? (
        <div className="cic-card">Loading native ServiceNow blueprint telemetry...</div>
      ) : tab === 'blueprints' ? (
        <section className="cic-card">
          <table className="cic-table">
            <thead>
              <tr>
                <th>Blueprint</th>
                <th>CSDM Stage</th>
                <th>Framework</th>
                <th>Target Table</th>
                <th>Compliance</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {blueprints.length === 0 ? (
                <tr>
                  <td colSpan={6}>No blueprints configured yet in x_1900530_ci_compa_blueprint.</td>
                </tr>
              ) : (
                blueprints.map((bp) => (
                  <tr key={bp.sys_id}>
                    <td>{bp.name}</td>
                    <td>{bp.csdm_stage}</td>
                    <td>{bp.framework_family}</td>
                    <td>{bp.target_table}</td>
                    <td className="cic-num">{bp.last_compliance_pct}%</td>
                    <td>
                      <button
                        type="button"
                        className="cic-btn cic-btn-primary"
                        disabled={busyId === bp.sys_id}
                        onClick={() => void handleRunAudit(bp.sys_id)}
                      >
                        {busyId === bp.sys_id ? 'Running...' : 'Run Exact Audit'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <section className="cic-card">
          <table className="cic-table">
            <thead>
              <tr>
                <th>Actionable CI</th>
                <th>Class</th>
                <th>Severity</th>
                <th>Recommended Fix</th>
                <th>Impact Score</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={6}>Zero open actionable CIs assigned to your user or support groups.</td>
                </tr>
              ) : (
                tasks.map((t) => (
                  <tr key={t.sys_id}>
                    <td>{t.plain_english_title}</td>
                    <td>{t.ci_class}</td>
                    <td>{t.severity}</td>
                    <td>{t.recommended_fix}</td>
                    <td className="cic-num">{t.impact_score}</td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="cic-btn"
                        disabled={busyId === t.sys_id}
                        onClick={() => void handlePreviewFix(t)}
                      >
                        IRE Dry-Run
                      </button>
                      <a
                        href={`/cmdb_ci.do?sys_id=${encodeURIComponent(t.ci_sys_id)}`}
                        className="cic-btn"
                        style={{ textDecoration: 'none' }}
                      >
                        Open CI
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
};
