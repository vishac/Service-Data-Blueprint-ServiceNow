import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  CircleHelp,
  ClipboardCheck,
  Download,
  Landmark,
  LineChart,
  Lock,
  RefreshCw,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../../types/csdm';
import type { ActionPlanRecord, EnterpriseUser, ProjectRecord } from '../../types/enterprise';
import {
  AGENT_USE_CASES,
  CHECK_LABELS,
  CheckStatus,
  FixItem,
  GateStatus,
  INCIDENT_LINK_THRESHOLD,
  MIN_BENCHMARK_INSTANCES,
  NOT_CHECKABLE_FROM_CMDB,
  REGULATORY_CHECKS,
  SCORE_VERSION,
  computeAssurance,
  fixIdempotencyKey,
  type AssuranceResult,
  type AssuranceScoreRecord,
  type Benchmark,
} from '../../services/assurance';
import {
  createActionPlan,
  fetchAssuranceScores,
  fetchServiceNowWriteSettings,
  downloadEvidencePack,
  recordAssuranceScore,
  updateBenchmarkConsent,
  type BenchmarkConsentView,
} from '../../services/enterpriseApi';
import { fetchProjectScopedTopology } from '../../services/platformApi';
import { INITIAL_PDI_CONFIG } from '../../data/cmdbGovernanceData';

export interface AssuranceData {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig: PdiConfig;
}

export function useAssurance(data: AssuranceData): AssuranceResult {
  return useMemo(
    () =>
      computeAssurance({
        cis: data.cis,
        relationships: data.relationships,
        operationalData: data.operationalData,
        pdiConfig: data.pdiConfig,
      }),
    [data.cis, data.relationships, data.operationalData, data.pdiConfig],
  );
}

const fmtPct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

const GATE_STYLE: Record<GateStatus, { label: string; cls: string; icon: React.ReactNode }> = {
  ready: { label: 'Ready', cls: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
  partial: { label: 'Partly ready', cls: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  blocked: { label: 'Blocked', cls: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]', icon: <ShieldAlert className="w-3.5 h-3.5" /> },
  unknown: {
    label: 'Cannot judge yet',
    cls: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] border border-[var(--color-border-default)]',
    icon: <CircleHelp className="w-3.5 h-3.5" />,
  },
};

const CELL: Record<CheckStatus, { label: string; cls: string }> = {
  pass: { label: 'Pass', cls: 'text-[var(--color-success-text)]' },
  fail: { label: 'Fail', cls: 'text-[var(--color-danger-text)] font-semibold' },
  not_checkable: { label: 'n/c', cls: 'text-[var(--color-text-secondary)]' },
};

const Badge: React.FC<{ status: GateStatus }> = ({ status }) => {
  const st = GATE_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}`}>
      {st.icon}
      {st.label}
    </span>
  );
};

/**
 * States the write mode truthfully. Assessment never writes; the app as a whole can write to
 * ServiceNow (provisioning, through IRE) when an admin has writes on, which is the default today.
 */
export const WriteModeNote: React.FC<{ className?: string }> = ({ className = '' }) => {
  const [mode, setMode] = useState<'assessment' | 'off' | 'on' | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchServiceNowWriteSettings()
      .then((r) => {
        if (cancelled) return;
        const s = r.settings;
        setMode(s?.assessmentMode ? 'assessment' : s?.writesEnabled ? 'on' : 'off');
      })
      .catch(() => !cancelled && setMode(null));
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <p className={`text-[10px] text-[var(--color-text-secondary)] flex items-start gap-1 ${className}`} data-testid="write-mode-note">
      <Lock className="w-3 h-3 shrink-0 mt-px" />
      <span>
        Assessment is read-only: scores and evidence are computed from data already loaded and never change the CMDB.{' '}
        {mode === 'assessment'
          ? 'This workspace is in assessment mode: ServiceNow writes and provisioning are locked off until an administrator turns it off (with a reason, audit-logged).'
          : mode === 'off'
          ? 'ServiceNow writes are OFF for this workspace, so CI Compass is fully read-only.'
          : mode === 'on'
          ? 'Separately, ServiceNow writes are ON for this workspace: provisioning only, through IRE, switchable by an admin, every change audit-logged. Not in assessment mode.'
          : 'ServiceNow writes exist only in provisioning, through IRE, behind an admin switch and every change is audit-logged.'}
      </span>
    </p>
  );
};

const Page: React.FC<{ title: string; icon: React.ReactNode; lead: string; children: React.ReactNode; testId: string }> = ({
  title,
  icon,
  lead,
  children,
  testId,
}) => (
  <div className="ui-page-scroll text-xs select-text bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]" data-testid={testId}>
    <div className="ui-page-container max-w-6xl">
      <header className="space-y-1">
        <h1 className="text-lg font-bold flex items-center gap-2">
          {icon}
          {title}
        </h1>
        <p className="text-[11px] text-[var(--color-text-secondary)] max-w-3xl leading-relaxed">{lead}</p>
        <WriteModeNote />
        <p className="text-[10px] text-[var(--color-text-secondary)]">Rule set {SCORE_VERSION}.</p>
      </header>
      {children}
    </div>
  </div>
);

export const TrustNote: React.FC<{ a: AssuranceResult }> = ({ a }) => {
  if (a.population.cis === 0) return null;
  const notes: string[] = [];
  if (!a.trust.live) notes.push('Not connected to a client instance: these results describe reference or offline-imported data.');
  if ((a.trust.demoLikePercent ?? 0) >= 10) notes.push(`${a.trust.demoLikePercent}% of CIs have demo or test style names.`);
  if (a.trust.sampledTables.length) notes.push(`Partly loaded tables (samples): ${a.trust.sampledTables.join(', ')}.`);
  if (!a.trust.datesKnown) notes.push('No update dates were loaded, so freshness checks cannot be judged.');
  if (!notes.length) return null;
  return (
    <div role="note" className="rounded-xl px-4 py-3 border bg-[var(--color-warning-bg)] border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)] text-[11px] space-y-0.5">
      <div className="font-semibold text-xs">Read these results with care</div>
      {notes.map((n) => (
        <div key={n}>{n}</div>
      ))}
    </div>
  );
};

// =====================================================================================
// AI-agent readiness gate
// =====================================================================================

export const AgentReadinessView: React.FC<AssuranceData & { onInspectCi: (ci: ConfigurationItem) => void; onOpenFixes: () => void }> = (props) => {
  const a = useAssurance(props);
  const [showAll, setShowAll] = useState(false);
  const ciById = useMemo(() => new Map(props.cis.map((c) => [c.id, c])), [props.cis]);
  const rows = useMemo(
    () =>
      [...a.services].sort(
        (x, y) =>
          Number(y.critical) - Number(x.critical) ||
          AGENT_USE_CASES.filter((u) => y.agent[u.id] === 'fail').length - AGENT_USE_CASES.filter((u) => x.agent[u.id] === 'fail').length ||
          x.name.localeCompare(y.name),
      ),
    [a.services],
  );
  const shown = showAll ? rows : rows.slice(0, 40);

  return (
    <Page
      testId="agent-readiness"
      title="AI-agent readiness gate"
      icon={<Bot className="w-5 h-5 text-[var(--color-action-primary)]" />}
      lead="For each kind of AI agent, which business services and applications can it safely act on? An agent that routes incidents needs an owner and a support group; one that judges change risk needs criticality, mapped infrastructure, owned dependencies and fresh records. ServiceNow's own readiness evaluation checks instance and table readiness; this checks the service context the agent will rely on."
    >
      <TrustNote a={a} />
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {a.gates.map((g) => (
          <article key={g.id} className="ui-surface rounded-xl p-4 flex flex-col gap-2" aria-labelledby={`gate-${g.id}`}>
            <div className="flex items-start justify-between gap-2">
              <h2 id={`gate-${g.id}`} className="text-xs font-semibold leading-snug">
                {g.label}
              </h2>
              <Badge status={g.status} />
            </div>
            <div className="text-2xl font-bold font-mono">{g.percent === null ? '—' : `${g.passing} of ${g.assessed}`}</div>
            <p className="text-[11px] text-[var(--color-text-secondary)]">{g.question}</p>
            {g.instanceBlocker && (
              <p className="text-[10px] px-2 py-1 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">{g.instanceBlocker}</p>
            )}
            {g.blockers.length > 0 && (
              <ul className="text-[11px] space-y-0.5 mt-auto pt-2 border-t border-[var(--color-border-default)]">
                {g.blockers.map((b) => (
                  <li key={b.check}>
                    <span className="font-semibold">{b.services}</span> fail <em>{CHECK_LABELS[b.check].label.toLowerCase()}</em>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </section>

      <section className="ui-surface rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-bold">Per service</h2>
          <button type="button" onClick={props.onOpenFixes} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1">
            Assign the fixes <ArrowRight className="w-3 h-3" />
          </button>
        </div>
        {rows.length === 0 ? (
          <p className="text-[11px] text-[var(--color-text-secondary)]">No business services or applications are loaded. Scan ServiceNow or import data first.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-left text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                  <th className="py-1.5 pr-3">Service or application</th>
                  <th className="py-1.5 pr-3">Owner</th>
                  {AGENT_USE_CASES.map((u) => (
                    <th key={u.id} className="py-1.5 pr-3">
                      {u.label.replace(' agents', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.ciId} className="border-b border-[var(--color-border-default)]/60">
                    <td className="py-1.5 pr-3">
                      <button
                        type="button"
                        className="font-semibold text-[var(--color-link)] hover:underline text-left"
                        onClick={() => {
                          const ci = ciById.get(s.ciId);
                          if (ci) props.onInspectCi(ci);
                        }}
                      >
                        {s.name}
                      </button>
                      <span className="text-[var(--color-text-secondary)]"> · {s.ciClass}{s.critical ? ' · critical' : ''}</span>
                    </td>
                    <td className="py-1.5 pr-3">{s.owner || <span className="text-[var(--color-danger-text)]">none</span>}</td>
                    {AGENT_USE_CASES.map((u) => {
                      const st = s.agent[u.id];
                      const why = u.checks.filter((c) => s.checks[c].status !== 'pass').map((c) => `${CHECK_LABELS[c].label}: ${s.checks[c].detail}`);
                      return (
                        <td key={u.id} className={`py-1.5 pr-3 ${CELL[st].cls}`} title={why.join('\n') || 'All checks pass'}>
                          {CELL[st].label}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > shown.length && (
              <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-[11px] font-semibold text-[var(--color-link)]">
                Show all {rows.length}
              </button>
            )}
          </div>
        )}
        <p className="text-[10px] text-[var(--color-text-secondary)] leading-relaxed">
          Rules: a use case is ready when at least 90% of services pass, partly ready from 60%. Incident agents also need at least {INCIDENT_LINK_THRESHOLD}% of
          loaded incidents to name a CI or service (now: {a.incidentLinkage.loaded ? `${a.incidentLinkage.percent}% of ${a.incidentLinkage.loaded}` : 'no incidents loaded'}).
          These thresholds are CI Compass's stated judgment, not ServiceNow requirements. n/c = the data cannot answer the check. Hover a cell for the reason.
        </p>
      </section>
    </Page>
  );
};

// =====================================================================================
// Regulatory evidence pack (DORA / NIS2)
// =====================================================================================

export const RegulatoryEvidenceView: React.FC<AssuranceData & { onOpenFixes: () => void; onSetScope: () => void }> = (props) => {
  const a = useAssurance(props);
  const scope = a.services.filter((s) => s.critical);
  const [fw, setFw] = useState<'DORA' | 'NIS2'>('DORA');
  const checks = a.regulatory.filter((r) => r.framework === fw);

  const [packNote, setPackNote] = useState<{ status: 'complete' | 'incomplete' | 'error'; text: string } | null>(null);
  // The pack is built, checked for completeness and hashed on the server and its issue is audited.
  const exportPack = async (format: 'csv' | 'json') => {
    setPackNote(null);
    try {
      const r = await downloadEvidencePack(format, fw);
      const url = URL.createObjectURL(r.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = r.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setPackNote(
        r.status === 'complete'
          ? { status: 'complete', text: `Complete pack issued. SHA-256 ${r.sha256.slice(0, 16)}… is in the audit log.` }
          : { status: 'incomplete', text: 'INCOMPLETE - not for submission. The file lists why (sample reads, no assessment mode, or not a client instance) and withholds the scores.' },
      );
    } catch (err: any) {
      setPackNote({ status: 'error', text: err?.message || 'Could not export the evidence pack.' });
    }
  };

  return (
    <Page
      testId="regulatory-evidence"
      title="Regulatory evidence pack"
      icon={<Landmark className="w-5 h-5 text-[var(--color-action-primary)]" />}
      lead="Checks the asset-inventory evidence that DORA Art. 8 and the register of information and the NIS2 Implementing Regulation 2024/2690 section 12, expect a firm to hold: each critical function identified with an owner, the ICT assets and dependencies that support it, the ICT provider named and records reviewed at least yearly. It is evidence preparation, not legal advice: have your compliance team confirm scope and wording before any submission."
    >
      <TrustNote a={a} />
      {a.regulatoryScope === 'none' ? (
        <section className="ui-surface rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-bold">Scope is not set</h2>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            No service or application has business criticality set, so the app cannot tell which ones support critical or important functions. That is a
            business decision for the client, not a data fix.
          </p>
          <button type="button" onClick={props.onSetScope} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold">
            Set criticality in the CI inspector
          </button>
        </section>
      ) : (
        <>
          <section className="ui-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div role="tablist" aria-label="Framework" className="inline-flex p-1 rounded-xl bg-[var(--color-bg-subtle)] gap-1">
                {(['DORA', 'NIS2'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    aria-selected={fw === f}
                    onClick={() => setFw(f)}
                    className={`px-3 py-1 rounded-lg font-semibold ${fw === f ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]' : 'text-[var(--color-text-secondary)]'}`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => exportPack('csv')} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1">
                  <Download className="w-3 h-3" /> Evidence CSV
                </button>
                <button type="button" onClick={() => exportPack('json')} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1">
                  <Download className="w-3 h-3" /> Evidence JSON
                </button>
              </div>
            </div>
            {packNote && (
              <p
                role="status"
                data-testid="evidence-pack-note"
                className={`text-[11px] p-2 rounded-lg ${
                  packNote.status === 'complete'
                    ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                    : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                }`}
              >
                {packNote.text}
              </p>
            )}
            <p className="text-[11px]">
              <strong>{fw === 'DORA' ? fmtPct(a.scores.dora) : fmtPct(a.scores.nis2)}</strong> of {scope.length} in-scope function(s) pass every {fw} check
              the CMDB can evidence.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-left text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                    <th className="py-1.5 pr-3">Check</th>
                    <th className="py-1.5 pr-3">Duty it supports</th>
                    <th className="py-1.5 pr-3">Pass</th>
                    <th className="py-1.5 pr-3">Fail</th>
                    <th className="py-1.5 pr-3">Cannot check</th>
                  </tr>
                </thead>
                <tbody>
                  {checks.map((c) => (
                    <tr key={c.id} className="border-b border-[var(--color-border-default)]/60">
                      <td className="py-1.5 pr-3 font-semibold">{c.label}</td>
                      <td className="py-1.5 pr-3 text-[var(--color-text-secondary)]">{c.reference}</td>
                      <td className="py-1.5 pr-3 text-[var(--color-success-text)]">{c.passing}</td>
                      <td className="py-1.5 pr-3 text-[var(--color-danger-text)] font-semibold">{c.failing}</td>
                      <td className="py-1.5 pr-3 text-[var(--color-text-secondary)]">{c.notCheckable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="ui-surface rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-bold">Functions in scope and their gaps</h2>
              <button type="button" onClick={props.onOpenFixes} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1">
                Assign the fixes <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <ul className="space-y-1.5">
              {scope.map((s) => {
                const gaps = REGULATORY_CHECKS.filter((r) => r.framework === fw && s.regulatory[r.id] === 'fail');
                return (
                  <li key={s.ciId} className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{s.name}</span>
                      <span className={gaps.length ? 'text-[var(--color-danger-text)] font-semibold' : 'text-[var(--color-success-text)]'}>
                        {gaps.length ? `${gaps.length} gap(s)` : 'Evidenced'}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--color-text-secondary)]">
                      Owner: {s.owner || 'none'} · Support group: {s.supportGroup || 'none'}
                    </div>
                    {gaps.length > 0 && (
                      <ul className="mt-1 text-[10px] list-disc pl-4">
                        {gaps.map((g) => (
                          <li key={g.id}>
                            {g.label}: {s.checks[g.check].detail}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}

      <section className="ui-surface rounded-xl p-4 space-y-1">
        <h2 className="text-sm font-bold">Not covered by the CMDB</h2>
        <p className="text-[11px] text-[var(--color-text-secondary)]">These duties need evidence from contracts, risk and testing records. This pack does not claim them.</p>
        <ul className="list-disc pl-4 text-[11px]">
          {NOT_CHECKABLE_FROM_CMDB.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        {!a.trust.providerFieldRead && (
          <p className="text-[10px] text-[var(--color-warning-text)]">The loaded data has no vendor field. Scan ServiceNow again so the ICT provider check can run.</p>
        )}
        <p className="text-[10px] text-[var(--color-text-secondary)]">
          Scope rule: services and applications with criticality mission critical or business critical. Replace with the client's list of critical or important functions.
        </p>
      </section>
    </Page>
  );
};

// =====================================================================================
// Fix work and owners
// =====================================================================================

export const FixWorkView: React.FC<
  AssuranceData & {
    projects: Pick<ProjectRecord, 'id' | 'name'>[];
    activeProjectId: string | null;
    users: EnterpriseUser[];
    actionPlans: ActionPlanRecord[];
    canAssign: boolean;
    onAssigned: () => void;
  }
> = (props) => {
  const [projectId, setProjectId] = useState(props.activeProjectId || props.projects[0]?.id || '');
  const [projectData, setProjectData] = useState<AssuranceData | null>(null);

  useEffect(() => {
    if (props.activeProjectId) setProjectId(props.activeProjectId);
  }, [props.activeProjectId]);

  useEffect(() => {
    if (!projectId) {
      setProjectData(null);
      return;
    }
    let cancelled = false;
    fetchProjectScopedTopology(projectId)
      .then((topo) => {
        if (cancelled) return;
        setProjectData({
          cis: topo.cis || [],
          relationships: topo.relationships || [],
          operationalData: topo.operationalData,
          pdiConfig: topo.pdiConfig || {
            ...INITIAL_PDI_CONFIG,
            connected: false,
            ingestedTables: [],
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setProjectData({
            cis: [],
            relationships: [],
            operationalData: undefined,
            pdiConfig: {
              ...INITIAL_PDI_CONFIG,
              connected: false,
              ingestedTables: [],
            },
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const effectiveAssuranceData: AssuranceData = useMemo(() => {
    if (projectId && projectData) {
      return projectData;
    }
    return props;
  }, [projectId, projectData, props]);

  const a = useAssurance(effectiveAssuranceData);
  const [assignee, setAssignee] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'regulatory' | 'agent' | 'unowned'>('all');

  const titleOf = (f: FixItem) => `[Fix] ${f.ciName}: ${f.checkLabel}`.slice(0, 300);
  const assigned = useMemo(() => {
    const m = new Map<string, ActionPlanRecord>();
    for (const p of props.actionPlans) if (p.projectId === projectId) m.set(p.title, p);
    return m;
  }, [props.actionPlans, projectId]);

  const fixes = a.fixes.filter((f) =>
    filter === 'all' ? true : filter === 'unowned' ? !f.accountable : f.pillars.includes(filter),
  );
  const unownedCount = a.fixes.filter((f) => !f.accountable).length;
  const assignedCount = a.fixes.filter((f) => assigned.has(titleOf(f))).length;

  const assign = useCallback(
    async (f: FixItem) => {
      if (!projectId) return;
      setBusy(f.key);
      setMessage(null);
      try {
        await createActionPlan(
          projectId,
          {
            title: titleOf(f),
            category: f.pillars.includes('regulatory') ? 'Regulatory Evidence' : 'AI Readiness',
            priority: f.severity === 'high' ? 'high' : 'medium',
            ownerId: assignee[f.key] || undefined,
            csdmTableRef: f.ciClass.slice(0, 80),
          },
          { idempotencyKey: fixIdempotencyKey(projectId, f.key) },
        );
        setMessage(`Assigned: ${f.ciName}, ${f.checkLabel}. It is now in the project's fix items.`);
        props.onAssigned();
      } catch (err: any) {
        setMessage(err?.message || 'Could not assign the fix.');
      } finally {
        setBusy(null);
      }
    },
    [projectId, assignee, props],
  );

  return (
    <Page
      testId="fix-work"
      title="Fix work and owners"
      icon={<ClipboardCheck className="w-5 h-5 text-[var(--color-action-primary)]" />}
      lead="Every failed check becomes a fix item. The accountable person comes from the CMDB (owner, else support group); the assignee is the person in this engagement who chases it. Assigning creates a fix item in the project. Nothing is written to ServiceNow: the client's own team makes the change in their instance."
    >
      <TrustNote a={a} />
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Fix items', value: String(a.fixes.length) },
          { label: 'High severity', value: String(a.fixes.filter((f) => f.severity === 'high').length) },
          { label: 'Nobody accountable in the CMDB', value: String(unownedCount) },
          { label: 'Assigned in this project', value: String(assignedCount) },
        ].map((k) => (
          <div key={k.label} className="ui-surface rounded-xl p-3">
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-text-secondary)] font-semibold">{k.label}</div>
            <div className="text-xl font-bold font-mono">{k.value}</div>
          </div>
        ))}
      </section>

      <section className="ui-surface rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <label className="flex items-center gap-2 text-[11px]">
            Project
            <select aria-label="Project for fix items" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="ui-input rounded px-2 py-1 text-[11px]">
              {props.projects.length === 0 && <option value="">No projects</option>}
              {props.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[11px]">
            Show
            <select aria-label="Filter fix items" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="ui-input rounded px-2 py-1 text-[11px]">
              <option value="all">All</option>
              <option value="regulatory">Regulatory evidence</option>
              <option value="agent">AI-agent readiness</option>
              <option value="unowned">Nobody accountable</option>
            </select>
          </label>
          {!props.canAssign && <span className="text-[10px] text-[var(--color-text-secondary)]">Your role can view fix items but not assign them.</span>}
        </div>
        {message && (
          <p role="status" className="text-[11px] px-2 py-1 rounded bg-[var(--color-info-bg)] text-[var(--color-info-text)]">
            {message}
          </p>
        )}
        {effectiveAssuranceData.cis.length === 0 ? (
          <div className="p-4 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] text-[11px] space-y-1">
            <p className="font-semibold text-[var(--color-text-primary)]">No CMDB records loaded for this project</p>
            <p className="text-[var(--color-text-secondary)]">
              No configuration items have been scanned or cached for this project. If an instance is registered, verify credentials and execute a scan in Registered ServiceNow Instances.
            </p>
          </div>
        ) : fixes.length === 0 ? (
          <p className="text-[11px] text-[var(--color-text-secondary)]">No fix items for this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-left text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                  <th className="py-1.5 pr-3">Service or application</th>
                  <th className="py-1.5 pr-3">What to fix</th>
                  <th className="py-1.5 pr-3">Accountable (CMDB)</th>
                  <th className="py-1.5 pr-3">For</th>
                  <th className="py-1.5 pr-3">Assignee</th>
                  <th className="py-1.5 pr-3" />
                </tr>
              </thead>
              <tbody>
                {fixes.slice(0, 200).map((f) => {
                  const done = assigned.get(titleOf(f));
                  return (
                    <tr key={f.key} className="border-b border-[var(--color-border-default)]/60 align-top">
                      <td className="py-1.5 pr-3">
                        <span className="font-semibold">{f.ciName}</span>
                        <div className="text-[10px] text-[var(--color-text-secondary)]">
                          {f.ciClass}
                          {f.critical ? ' · critical' : ''}
                        </div>
                      </td>
                      <td className="py-1.5 pr-3 max-w-md">
                        <div className="font-semibold">{f.checkLabel}</div>
                        <div className="text-[10px] text-[var(--color-text-secondary)]">{f.action}</div>
                      </td>
                      <td className="py-1.5 pr-3">
                        {f.accountable || (
                          <span className="inline-flex items-center gap-1 text-[var(--color-danger-text)] font-semibold">
                            <UserX className="w-3 h-3" /> nobody
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">{f.pillars.map((p) => (p === 'agent' ? 'AI agents' : 'Regulator')).join(', ')}</td>
                      <td className="py-1.5 pr-3">
                        {done ? (
                          <span>{props.users.find((u) => u.id === done.ownerId)?.fullName || 'Assigned'}</span>
                        ) : (
                          <select
                            aria-label={`Assignee for ${f.ciName}`}
                            value={assignee[f.key] || ''}
                            disabled={!props.canAssign}
                            onChange={(e) => setAssignee((m) => ({ ...m, [f.key]: e.target.value }))}
                            className="ui-input rounded px-1.5 py-0.5 text-[11px] max-w-[10rem]"
                          >
                            <option value="">Me</option>
                            {props.users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.fullName}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">
                        {done ? (
                          <span className="text-[var(--color-success-text)] font-semibold">{done.status === 'completed' ? 'Done' : 'Assigned'}</span>
                        ) : (
                          <button
                            type="button"
                            disabled={!props.canAssign || !projectId || busy === f.key}
                            onClick={() => assign(f)}
                            className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                          >
                            {busy === f.key ? 'Assigning…' : 'Assign'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {fixes.length > 200 && <p className="text-[10px] text-[var(--color-text-secondary)] mt-1">Showing the first 200 of {fixes.length}, highest severity first.</p>}
          </div>
        )}
      </section>
    </Page>
  );
};

// =====================================================================================
// Benchmarks and trend
// =====================================================================================

const TrendChart: React.FC<{ history: AssuranceScoreRecord[] }> = ({ history }) => {
  const pts = history.filter((h) => h.scores.overall !== null).slice(-24);
  if (pts.length < 2) {
    return (
      <p className="text-[11px] text-[var(--color-text-secondary)]">
        {pts.length === 1 ? 'One reading so far. ' : 'No readings yet. '}A trend needs at least two scans of the same instance.
      </p>
    );
  }
  const W = 560;
  const H = 140;
  const pad = 28;
  const x = (i: number) => pad + (i * (W - pad * 2)) / (pts.length - 1);
  const y = (v: number) => H - pad - (v / 100) * (H - pad * 2);
  const series: { key: 'overall' | 'agentOverall' | 'dora' | 'ownership'; label: string; cls: string }[] = [
    { key: 'overall', label: 'Overall', cls: 'stroke-[var(--color-action-primary)]' },
    { key: 'agentOverall', label: 'AI agents', cls: 'stroke-[var(--color-info-text)]' },
    { key: 'dora', label: 'DORA', cls: 'stroke-[var(--color-warning-text)]' },
    { key: 'ownership', label: 'Ownership', cls: 'stroke-[var(--color-text-secondary)]' },
  ];
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-2xl" role="img" aria-label="Assurance scores over time, 0 to 100 percent">
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={pad} x2={W - pad} y1={y(v)} y2={y(v)} className="stroke-[var(--color-border-default)]" strokeWidth={0.5} />
            <text x={4} y={y(v) + 3} className="fill-[var(--color-text-secondary)]" fontSize={9}>
              {v}%
            </text>
          </g>
        ))}
        {series.map((s) => {
          const d = pts
            .map((p, i) => ({ i, v: p.scores[s.key] }))
            .filter((p) => p.v !== null)
            .map((p, j) => `${j ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v as number).toFixed(1)}`)
            .join(' ');
          return d ? <path key={s.key} d={d} fill="none" strokeWidth={s.key === 'overall' ? 2.5 : 1.5} className={s.cls} /> : null;
        })}
        <text x={pad} y={H - 8} className="fill-[var(--color-text-secondary)]" fontSize={9}>
          {pts[0].takenAt.slice(0, 10)}
        </text>
        <text x={W - pad} y={H - 8} textAnchor="end" className="fill-[var(--color-text-secondary)]" fontSize={9}>
          {pts[pts.length - 1].takenAt.slice(0, 10)}
        </text>
      </svg>
      <figcaption className="flex gap-3 flex-wrap text-[10px] text-[var(--color-text-secondary)]">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1">
            <svg width="14" height="4" aria-hidden>
              <line x1="0" x2="14" y1="2" y2="2" strokeWidth={2.5} className={s.cls} />
            </svg>
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
};

export const BenchmarksView: React.FC<AssuranceData & { canRecord: boolean; canManageConsent?: boolean; refreshKey?: string }> = (props) => {
  const a = useAssurance(props);
  const [history, setHistory] = useState<AssuranceScoreRecord[]>([]);
  const [benchmark, setBenchmark] = useState<Benchmark | null>(null);
  const [instance, setInstance] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [consent, setConsentState] = useState<BenchmarkConsentView | null>(null);
  const [contractRef, setContractRef] = useState('');

  const load = useCallback(() => {
    fetchAssuranceScores()
      .then((r) => {
        setHistory(r.history);
        setBenchmark(r.benchmark);
        setInstance(r.instance);
        setConsentState(r.consent || null);
        setContractRef(r.consent?.contractReference || '');
        setError(null);
      })
      .catch((err) => setError(err?.message || 'Could not load score history.'));
  }, []);
  useEffect(() => {
    load();
  }, [load, props.refreshKey]);

  const record = async () => {
    setSaving(true);
    try {
      await recordAssuranceScore();
      load();
    } catch (err: any) {
      setError(err?.message || 'Could not save a reading.');
    } finally {
      setSaving(false);
    }
  };

  const saveConsent = async (pooling: boolean) => {
    setSaving(true);
    try {
      await updateBenchmarkConsent(pooling, contractRef);
      load();
    } catch (err: any) {
      setError(err?.message || 'Could not save consent.');
    } finally {
      setSaving(false);
    }
  };

  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const delta = (k: 'overall' | 'agentOverall' | 'dora' | 'nis2' | 'ownership') =>
    last && prev && last.scores[k] !== null && prev.scores[k] !== null ? Math.round((last.scores[k] as number) - (prev.scores[k] as number)) : null;

  return (
    <Page
      testId="benchmarks"
      title="Benchmarks and trend"
      icon={<LineChart className="w-5 h-5 text-[var(--color-action-primary)]" />}
      lead="A score record is saved after every scan, sync and import: counts and percentages only, never CI names, owners or ids. That gives a real trend for this instance and, across clients whose contracts allow it, an anonymised benchmark. Peers are shown only as Peer 1, Peer 2; their instance names never leave the server."
    >
      <TrustNote a={a} />
      {error && <p className="text-[11px] text-[var(--color-danger-text)]">{error}</p>}
      <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {(
          [
            ['Overall', a.scores.overall, 'overall'],
            ['AI agents', a.scores.agentOverall, 'agentOverall'],
            ['DORA', a.scores.dora, 'dora'],
            ['NIS2', a.scores.nis2, 'nis2'],
            ['Ownership', a.scores.ownership, 'ownership'],
          ] as const
        ).map(([label, v, k]) => {
          const d = delta(k);
          return (
            <div key={label} className="ui-surface rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wide text-[var(--color-text-secondary)] font-semibold">{label}</div>
              <div className="text-xl font-bold font-mono">{fmtPct(v)}</div>
              <div className="text-[10px] text-[var(--color-text-secondary)]">{d === null ? 'no earlier reading' : `${d >= 0 ? '+' : ''}${d} pts since last reading`}</div>
            </div>
          );
        })}
      </section>

      <section className="ui-surface rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-bold">Trend for {instance === 'reference-data' ? 'reference data' : instance || 'this instance'}</h2>
          <button
            type="button"
            onClick={record}
            disabled={!props.canRecord || saving}
            className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
            title={props.canRecord ? 'Save a reading of the data loaded now' : 'Your role cannot save readings'}
          >
            <RefreshCw className="w-3 h-3" /> {saving ? 'Saving…' : 'Save a reading now'}
          </button>
        </div>
        <TrendChart history={history} />
        <p className="text-[10px] text-[var(--color-text-secondary)]">{history.length} reading(s) saved. Scores are only comparable within one rule set ({SCORE_VERSION}).</p>
      </section>

      <section className="ui-surface rounded-xl p-4 space-y-2">
        <h2 className="text-sm font-bold">Benchmark across instances</h2>
        <div className="rounded-lg border border-[var(--color-border-default)] p-3 space-y-2" data-testid="pooling-consent">
          <p className="text-[11px]">
            <span className="font-semibold">Pooling consent: </span>
            {instance === 'reference-data'
              ? 'reference data is never pooled.'
              : consent?.pooling
                ? `allowed for this client (contract reference: ${consent.contractReference}, recorded ${consent.recordedAt.slice(0, 10)}).`
                : 'not recorded. This client\'s scores stay out of every benchmark and it sees no peers.'}
          </p>
          {props.canManageConsent && instance !== 'reference-data' && (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                value={contractRef}
                onChange={(e) => setContractRef(e.target.value)}
                placeholder="Contract clause that allows pooling"
                aria-label="Contract reference"
                className="ui-input px-2 py-1 rounded-lg text-[11px] w-64"
              />
              {consent?.pooling ? (
                <button type="button" disabled={saving} onClick={() => saveConsent(false)} className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-50">
                  Withdraw consent
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving || contractRef.trim().length < 3}
                  onClick={() => saveConsent(true)}
                  className="ui-btn-secondary px-3 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                >
                  Record consent
                </button>
              )}
            </div>
          )}
        </div>
        {!benchmark || benchmark.hiddenReason === 'no_consent' ? (
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Peers are shown only to clients who have consented to pooling their own anonymised scores.
          </p>
        ) : benchmark.hiddenReason === 'cohort_too_small' ? (
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            {benchmark.instances} consenting live instance(s) so far. Peer scores and a percentile are shown from {MIN_BENCHMARK_INSTANCES}; with fewer, a peer could be recognised.
          </p>
        ) : (
          <>
            <p className="text-[11px]">
              {benchmark.instances} consenting live instance(s) scored with this rule set.{' '}
              {benchmark.percentile !== null ? `Your instance scores at or above ${Math.round(benchmark.percentile)}% of them.` : ''}
            </p>
            <ul className="space-y-1">
              {benchmark.peers.map((p) => (
                <li key={p.label} className="flex items-center gap-2">
                  <span className={`w-24 shrink-0 ${p.isYou ? 'font-bold' : ''}`}>{p.label}</span>
                  <div className="flex-1 h-2.5 rounded bg-[var(--color-bg-subtle)] overflow-hidden">
                    <div
                      className={p.isYou ? 'h-full bg-[var(--color-action-primary)]' : 'h-full bg-[var(--color-text-secondary)]/40'}
                      style={{ width: `${p.overall ?? 0}%` }}
                    />
                  </div>
                  <span className="w-10 text-right font-mono">{fmtPct(p.overall)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-[10px] text-[var(--color-text-secondary)]">
          Pooled: overall score and reading date only, latest reading per instance, no CI names, owners or instance names. Reference and demo data never enter the pool.
        </p>
      </section>
    </Page>
  );
};
