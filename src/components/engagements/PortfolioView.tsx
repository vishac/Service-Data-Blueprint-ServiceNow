import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Gavel,
  Kanban,
  Lock,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { CustomerRecord, ProjectPhaseView } from '../../types/enterprise';
import { downloadPortfolioExport, fetchPortfolio, type PortfolioQuery } from '../../services/enterpriseApi';
import {
  BAND_LABEL,
  INTERNAL_FOOTER,
  RAG_LABEL,
  RULES,
  STORY_STATUSES,
  daysBetween,
  type CustomerReport,
  type PortfolioReport,
  type ProjectRollup,
  type Rag,
  type RiskBand,
} from '../../services/portfolioReport';

/**
 * Engagements > Portfolio. The internal, strategic view across every customer and project the
 * signed-in admin or project manager may see. Read-only: nothing here saves or calls ServiceNow.
 *
 * Layout follows the reading order of a delivery head:
 *   60 seconds: headline tiles, worst-first engagement table (reported vs signals), decisions, top risks.
 *   Deep dive: per-customer service report, ranked risk register with heat grid, milestones and
 *   timeline, sprint/Kanban roll-up, team load and blockers; every row opens the project itself.
 * The PDF and Excel downloads are built on the server from the same data and the same filters.
 */

type Tab = 'overview' | 'customers' | 'risks' | 'milestones' | 'delivery' | 'team';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'customers', label: 'Customer reports' },
  { id: 'risks', label: 'Risks' },
  { id: 'milestones', label: 'Milestones & timeline' },
  { id: 'delivery', label: 'Scrum & Kanban' },
  { id: 'team', label: 'Team & blockers' },
];

const RAG_DOT: Record<Rag, string> = { red: 'bg-[#dc2626]', amber: 'bg-[#d97706]', green: 'bg-[#059669]' };
const RAG_CHIP: Record<Rag, string> = {
  red: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
  amber: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  green: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]',
};
const BAND_CHIP: Record<RiskBand, string> = {
  critical: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
  high: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  medium: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]',
  low: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]',
};
const card = 'ui-surface rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)]';
const th = 'text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] px-2.5 py-2 border-b border-[var(--color-border-default)]';
const td = 'px-2.5 py-2 align-top border-b border-[var(--color-border-default)]';
const select = 'ui-input rounded-lg px-2.5 py-1.5 text-xs';

interface Props {
  customers: CustomerRecord[];
  canView: boolean;
  onOpenProject: (projectId: string, view: ProjectPhaseView) => void;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const RagChip: React.FC<{ rag: Rag; label?: string }> = ({ rag, label }) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${RAG_CHIP[rag]}`}>
    <span className={`w-1.5 h-1.5 rounded-full ${RAG_DOT[rag]}`} aria-hidden />
    {label ? `${label} ` : ''}
    {RAG_LABEL[rag]}
  </span>
);

const DemoTag: React.FC<{ show: boolean }> = ({ show }) =>
  show ? (
    <span className="ml-1 rounded px-1 py-px text-[9px] font-bold uppercase bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]">Demo</span>
  ) : null;

const Bar: React.FC<{ pct: number; marker?: number; tone?: 'ok' | 'warn'; label: string }> = ({ pct, marker, tone = 'ok', label }) => (
  <div className="relative h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-visible" role="img" aria-label={label} title={label}>
    <div className={`h-full rounded-full ${tone === 'warn' ? 'bg-[#d97706]' : 'bg-[var(--color-action-primary)]'}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    {marker !== undefined && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-[var(--color-text-primary)]" style={{ left: `${Math.min(100, marker)}%` }} />}
  </div>
);

const Tile: React.FC<{ label: string; value: React.ReactNode; note?: string; tone?: Rag | 'neutral'; onClick?: () => void }> = ({ label, value, note, tone = 'neutral', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!onClick}
    className={`${card} text-left p-3 min-w-0 transition-colors enabled:hover:bg-[var(--color-bg-hover)] disabled:cursor-default`}
  >
    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] truncate">{label}</div>
    <div className={`text-2xl font-bold mt-1 ${tone === 'red' ? 'text-[#dc2626]' : tone === 'amber' ? 'text-[#d97706]' : 'text-[var(--color-text-primary)]'}`}>{value}</div>
    {note && <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5 truncate">{note}</div>}
  </button>
);

const Section: React.FC<{ title: string; sub?: string; icon?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }> = ({ title, sub, icon, right, children }) => (
  <section className={`${card} p-4`}>
    <div className="flex items-start justify-between gap-3 mb-3">
      <div>
        <h3 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-1.5">
          {icon}
          {title}
        </h3>
        {sub && <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">{sub}</p>}
      </div>
      {right}
    </div>
    {children}
  </section>
);

const OpenMenu: React.FC<{ projectId: string; onOpen: Props['onOpenProject']; inline?: boolean }> = ({ projectId, onOpen, inline }) => (
  <div className={inline ? 'flex flex-wrap gap-1' : 'grid grid-cols-2 gap-1 w-[108px]'}>
    {(
      [
        ['project_overview', 'Project'],
        ['project_risks', 'Risks'],
        ['project_sdlc', 'Board'],
        ['project_timeline', 'Plan'],
      ] as [ProjectPhaseView, string][]
    ).map(([view, label]) => (
      <button
        key={view}
        type="button"
        onClick={() => onOpen(projectId, view)}
        className="rounded-md border border-[var(--color-border-default)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-link)] hover:bg-[var(--color-bg-hover)]"
      >
        {label}
      </button>
    ))}
  </div>
);

function sprintLine(p: ProjectRollup): string {
  if (p.activeSprint) return `${p.activeSprint.name}: ${p.activeSprint.donePoints}/${p.activeSprint.committedPoints} pts`;
  if (p.methodology === 'Kanban') return `Kanban: ${p.kanban.in_progress + p.kanban.in_review} in flight`;
  return 'No active sprint';
}

export const PortfolioView: React.FC<Props> = ({ customers, canView, onOpenProject }) => {
  const [tab, setTab] = useState<Tab>('overview');
  const [query, setQuery] = useState<PortfolioQuery>({ status: 'open', includeDemo: true });
  const [report, setReport] = useState<PortfolioReport | null>(null);
  const [demoLogin, setDemoLogin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(null);
  const [bandFilter, setBandFilter] = useState<RiskBand | 'all'>('all');

  const load = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPortfolio(query);
      setReport(res.data);
      setDemoLogin(res.meta.demoLogin);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [query, canView]);

  useEffect(() => {
    void load();
  }, [load]);

  const doExport = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    setExportMsg(null);
    try {
      const { blob, fileName } = await downloadPortfolioExport(format, query);
      saveBlob(blob, fileName);
      setExportMsg(`${format.toUpperCase()} downloaded with the current filters. The download is recorded in the audit log.`);
    } catch (e) {
      setExportMsg(`Download failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(null);
    }
  };

  if (!canView) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className={`${card} p-6 max-w-md text-center`}>
          <Lock className="w-6 h-6 mx-auto text-[var(--color-text-secondary)]" />
          <p className="mt-2 text-sm font-semibold text-[var(--color-text-primary)]">The engagement portfolio is for administrators and project managers.</p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">It holds internal delivery data across customers. Open your projects from Home or Customers &amp; Projects.</p>
        </div>
      </div>
    );
  }

  const k = report?.kpis;
  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1600px]">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold">Engagement portfolio</h1>
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
                <Lock className="w-3 h-3" /> {INTERNAL_FOOTER}
              </span>
            </div>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Every customer and project you can see, in one view. {report ? `As of ${report.asOf}.` : ''} Reported status comes from the project manager; signals are computed from the plan.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void load()} className="ui-btn-secondary rounded-lg px-2.5 py-1.5 text-xs inline-flex items-center gap-1.5" aria-label="Refresh">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button type="button" disabled={!report || exporting !== null} onClick={() => void doExport('pdf')} className="ui-btn-primary rounded-lg px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5" /> {exporting === 'pdf' ? 'Building PDF…' : 'Download PDF'}
            </button>
            <button type="button" disabled={!report || exporting !== null} onClick={() => void doExport('xlsx')} className="ui-btn-secondary rounded-lg px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5" /> {exporting === 'xlsx' ? 'Building Excel…' : 'Download Excel'}
            </button>
          </div>
        </div>

        {/* Filters (also applied to the downloads) */}
        <div className={`${card} px-3 py-2 flex flex-wrap items-center gap-2 text-xs`}>
          <span className="font-semibold text-[var(--color-text-secondary)]">Filters</span>
          <select aria-label="Customer" className={select} value={query.customerId || ''} onChange={(e) => setQuery((q) => ({ ...q, customerId: e.target.value || undefined }))}>
            <option value="">All customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select aria-label="Project status" className={select} value={query.status || 'open'} onChange={(e) => setQuery((q) => ({ ...q, status: e.target.value }))}>
            <option value="open">Open (planning, active, on hold)</option>
            <option value="active">Active only</option>
            <option value="planning">Planning only</option>
            <option value="on_hold">On hold only</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
            <option value="all">All statuses</option>
          </select>
          <select aria-label="RAG" className={select} value={query.rag || ''} onChange={(e) => setQuery((q) => ({ ...q, rag: e.target.value || undefined }))}>
            <option value="">Any RAG</option>
            <option value="red">Red only</option>
            <option value="amber">Amber only</option>
            <option value="green">Green only</option>
          </select>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={query.includeDemo !== false} onChange={(e) => setQuery((q) => ({ ...q, includeDemo: e.target.checked }))} />
            Include demo records
          </label>
          {report && <span className="ml-auto text-[11px] text-[var(--color-text-secondary)]">{report.filterLabel}</span>}
        </div>

        {exportMsg && <p className="text-[11px] text-[var(--color-text-secondary)]" role="status">{exportMsg}</p>}
        {error && <p className="text-xs text-[var(--color-danger-text)]" role="alert">{error}</p>}
        {report && k && (k.demoEngagements > 0 || demoLogin) && (
          <p className="text-[11px] rounded-lg px-3 py-2 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]">
            {k.demoEngagements > 0 ? `${k.demoEngagements} engagement(s) shown are fictional demo records, marked Demo. ` : ''}
            {demoLogin ? 'Demo sign-in is on in this environment, so records may be fictional sample data.' : ''}
          </p>
        )}

        {/* Tabs */}
        <div role="tablist" aria-label="Portfolio sections" className="flex flex-wrap gap-1 border-b border-[var(--color-border-default)]">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px transition-colors ${
                tab === t.id ? 'border-[var(--color-action-primary)] text-[var(--color-text-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!report ? (
          <p className="text-xs text-[var(--color-text-secondary)]">{loading ? 'Loading the portfolio…' : 'No data.'}</p>
        ) : (
          <>
            {tab === 'overview' && <Overview report={report} onOpen={onOpenProject} goto={setTab} openCustomer={(id) => { setSelectedCustomer(id); setTab('customers'); }} />}
            {tab === 'customers' && (
              <Customers report={report} selected={selectedCustomer} onSelect={setSelectedCustomer} onOpen={onOpenProject} />
            )}
            {tab === 'risks' && <Risks report={report} band={bandFilter} setBand={setBandFilter} onOpen={onOpenProject} />}
            {tab === 'milestones' && <Milestones report={report} onOpen={onOpenProject} />}
            {tab === 'delivery' && <Delivery report={report} onOpen={onOpenProject} />}
            {tab === 'team' && <TeamAndBlockers report={report} onOpen={onOpenProject} />}
            <p className="text-[10px] text-[var(--color-text-secondary)]">
              Not tracked here: {report.notTracked.join(' ')}
            </p>
          </>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Overview: the 60-second read
// ---------------------------------------------------------------------------------------------
const Overview: React.FC<{ report: PortfolioReport; onOpen: Props['onOpenProject']; goto: (t: Tab) => void; openCustomer: (id: string) => void }> = ({ report, onOpen, goto, openCustomer }) => {
  const k = report.kpis;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        <Tile label="Engagements" value={k.engagements} note={`${k.customers} customers · ${k.byStatus.active} active`} onClick={() => goto('customers')} />
        <Tile
          label="Red / Amber / Green"
          value={
            <span>
              <span className="text-[#dc2626]">{k.overall.red}</span> / <span className="text-[#d97706]">{k.overall.amber}</span> / <span className="text-[#059669]">{k.overall.green}</span>
            </span>
          }
          note="Worse of reported and signals"
        />
        <Tile label="Status gaps" value={k.mismatches} tone={k.mismatches ? 'amber' : 'neutral'} note="Reported better than signals" />
        <Tile label="Critical + high risks" value={k.openRisks.critical + k.openRisks.high} tone={k.openRisks.critical ? 'red' : 'neutral'} note={`${k.openRisks.critical} critical`} onClick={() => goto('risks')} />
        <Tile label="Milestones overdue" value={k.milestonesOverdue} tone={k.milestonesOverdue ? 'red' : 'neutral'} note={`${k.milestonesDueSoon} due in ${RULES.dueSoonDays} days`} onClick={() => goto('milestones')} />
        <Tile label="Sprints behind" value={`${k.sprintsBehind}/${k.activeSprints}`} tone={k.sprintsBehind ? 'amber' : 'neutral'} note="Active sprints behind plan" onClick={() => goto('delivery')} />
        <Tile label="Overdue actions" value={k.actionsOverdue} tone={k.actionsOverdue ? 'red' : 'neutral'} note={`${k.actionsOpen} open`} onClick={() => goto('team')} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <Section title="Engagement status, worst first" sub="Reported = the project manager's RAG. Signals = overdue milestones, open risks, overdue actions and sprint progress. A bold row means reported is better than signals.">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr>
                    <th className={th}>Engagement</th>
                    <th className={th}>Reported</th>
                    <th className={th}>Signals</th>
                    <th className={th}>Why</th>
                    <th className={th}>Plan</th>
                    <th className={th}>Next milestone</th>
                    <th className={th}>Open</th>
                  </tr>
                </thead>
                <tbody>
                  {report.projects.map((p) => (
                    <tr key={p.id} className={p.mismatch ? 'bg-[var(--color-warning-bg)]/40' : ''}>
                      <td className={td}>
                        <button type="button" onClick={() => openCustomer(p.customerId)} className="text-[10px] text-[var(--color-link)] hover:underline text-left">
                          {p.customerName}
                        </button>
                        <div className={`${p.mismatch ? 'font-bold' : 'font-semibold'} leading-snug`}>
                          {p.code} · {p.name}
                          <DemoTag show={p.isDemo && !/\[demo\]/i.test(p.name)} />
                        </div>
                        <div className="text-[10px] text-[var(--color-text-secondary)]">{p.status.replace('_', ' ')} · {p.manager} · ends {p.targetEndDate}</div>
                      </td>
                      <td className={td}><RagChip rag={p.reported} /></td>
                      <td className={td}><RagChip rag={p.signal} /></td>
                      <td className={`${td} text-[11px] text-[var(--color-text-secondary)] max-w-[260px]`}>{p.reasons.slice(0, 3).join('; ') || 'No warning signals'}</td>
                      <td className={`${td} w-24`}>
                        <div className="text-[11px] font-semibold">{p.planProgressPct}%</div>
                        <Bar pct={p.planProgressPct} label={`Plan progress ${p.planProgressPct}%`} />
                        <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">{p.milestonesDone}/{p.milestonesTotal} milestones</div>
                      </td>
                      <td className={`${td} text-[11px]`}>
                        {p.nextMilestone ? (
                          <>
                            <div className={p.nextMilestone.dueDate < report.asOf ? 'text-[#dc2626] font-semibold' : ''}>{p.nextMilestone.dueDate}</div>
                            <div className="text-[var(--color-text-secondary)]">{p.nextMilestone.title}</div>
                          </>
                        ) : (
                          '–'
                        )}
                      </td>
                      <td className={td}><OpenMenu projectId={p.id} onOpen={onOpen} /></td>
                    </tr>
                  ))}
                  {!report.projects.length && (
                    <tr>
                      <td className={td} colSpan={7}>No engagements match the filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
        <div className="space-y-4">
          <Section title="Decisions needed" icon={<Gavel className="w-4 h-4" />} sub="Taken from the data, most urgent first.">
            <ul className="space-y-2">
              {report.decisions.slice(0, 8).map((d, i) => (
                <li key={i} className="rounded-lg border border-[var(--color-border-default)] p-2">
                  <div className="text-xs font-semibold">{d.title}</div>
                  <div className="text-[11px] text-[var(--color-text-secondary)]">{d.detail}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-[var(--color-text-secondary)]">{d.projectCode} · owner {d.owner}<DemoTag show={d.isDemo} /></span>
                    <button type="button" className="text-[var(--color-link)] font-semibold inline-flex items-center" onClick={() => onOpen(d.projectId, d.kind === 'critical_risk' ? 'project_risks' : d.kind === 'charter_signoff' ? 'project_overview' : 'project_timeline')}>
                      Open <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                </li>
              ))}
              {!report.decisions.length && <li className="text-xs text-[var(--color-text-secondary)]">No decisions are waiting.</li>}
            </ul>
          </Section>
          <Section title="Top risks" icon={<AlertTriangle className="w-4 h-4" />} right={<button type="button" className="text-[11px] text-[var(--color-link)] font-semibold" onClick={() => goto('risks')}>All risks</button>}>
            <ul className="space-y-2">
              {report.risks.slice(0, 5).map((r) => (
                <li key={r.id} className="flex items-start gap-2">
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${BAND_CHIP[r.band]}`}>{r.score}</span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-snug">{r.title}</div>
                    <div className="text-[10px] text-[var(--color-text-secondary)]">{r.projectCode} · {r.owner} · {r.status}<DemoTag show={r.isDemo} /></div>
                  </div>
                </li>
              ))}
              {!report.risks.length && <li className="text-xs text-[var(--color-text-secondary)]">No open risks.</li>}
            </ul>
          </Section>
        </div>
      </div>
      <Timeline report={report} onOpen={onOpen} />
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Timeline (Gantt-style, plain HTML so it follows the theme)
// ---------------------------------------------------------------------------------------------
const Timeline: React.FC<{ report: PortfolioReport; onOpen: Props['onOpenProject'] }> = ({ report, onOpen }) => {
  const rows = report.projects.filter((p) => p.startDate && p.targetEndDate);
  const { min, span, months } = useMemo(() => {
    const starts = rows.map((p) => p.startDate).concat(report.asOf).sort();
    const ends = rows.map((p) => p.targetEndDate).concat(report.asOf).sort();
    const lo = starts[0];
    const hi = ends[ends.length - 1];
    const ms: string[] = [];
    const d = new Date(lo + 'T00:00:00Z');
    for (let m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); m.toISOString().slice(0, 10) <= hi; m.setUTCMonth(m.getUTCMonth() + 1)) ms.push(m.toISOString().slice(0, 10));
    return { min: lo, span: Math.max(1, daysBetween(lo, hi)), months: ms };
  }, [rows, report.asOf]);
  if (!rows.length) return null;
  const pos = (d: string) => `${(Math.min(Math.max(daysBetween(min, d), 0), span) / span) * 100}%`;
  return (
    <Section title="Delivery timeline" icon={<CalendarClock className="w-4 h-4" />} sub="Bars run from start to target end, coloured by overall status. Diamonds are milestones: filled = done, red = overdue. The dashed line is today.">
      <div className="space-y-1.5">
        <div className="relative ml-[200px] h-4 text-[9px] text-[var(--color-text-secondary)]">
          {months.map((m) => (
            <span key={m} className="absolute -translate-x-1/2" style={{ left: pos(m) }}>
              {m.slice(0, 7)}
            </span>
          ))}
        </div>
        {rows.map((p) => (
          <div key={p.id} className="flex items-center gap-2">
            <button type="button" onClick={() => onOpen(p.id, 'project_timeline')} className="w-[192px] shrink-0 truncate text-left text-[11px] hover:underline" title={`${p.code} · ${p.name}`}>
              {p.code}
              <DemoTag show={p.isDemo} />
            </button>
            <div className="relative flex-1 h-4">
              <div className="absolute inset-y-[5px] inset-x-0 rounded bg-[var(--color-bg-subtle)]" />
              <div
                className={`absolute inset-y-[4px] rounded ${RAG_DOT[p.overall]} opacity-80`}
                style={{ left: pos(p.startDate), width: `calc(${pos(p.targetEndDate)} - ${pos(p.startDate)})` }}
              />
              {report.milestones
                .filter((m) => m.projectId === p.id)
                .map((m) => (
                  <span
                    key={m.id}
                    title={`${m.dueDate} ${m.title} (${m.status.replace('_', ' ')})`}
                    className={`absolute top-[3px] w-2.5 h-2.5 rotate-45 -translate-x-1/2 border border-[var(--color-text-primary)] ${
                      m.status === 'completed' ? 'bg-[var(--color-text-primary)]' : m.daysOverdue ? 'bg-[#dc2626]' : 'bg-[var(--color-bg-surface)]'
                    }`}
                    style={{ left: pos(m.dueDate) }}
                  />
                ))}
              <div className="absolute -top-0.5 -bottom-0.5 border-l border-dashed border-[var(--color-cta-blue,#0a76db)]" style={{ left: pos(report.asOf) }} />
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
};

// ---------------------------------------------------------------------------------------------
// Customer service reports
// ---------------------------------------------------------------------------------------------
const Customers: React.FC<{ report: PortfolioReport; selected: string | null; onSelect: (id: string) => void; onOpen: Props['onOpenProject'] }> = ({ report, selected, onSelect, onOpen }) => {
  const current: CustomerReport | undefined = report.customers.find((c) => c.id === selected) || report.customers[0];
  if (!current) return <p className="text-xs text-[var(--color-text-secondary)]">No customers match the filters.</p>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
      <div className={`${card} p-2 h-fit`}>
        <ul>
          {report.customers.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onSelect(c.id)}
                className={`w-full text-left rounded-lg px-2.5 py-2 flex items-center gap-2 ${c.id === current.id ? 'bg-[var(--color-bg-hover)]' : 'hover:bg-[var(--color-bg-hover)]'}`}
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${RAG_DOT[c.overall]}`} aria-label={RAG_LABEL[c.overall]} />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold truncate">{c.name}</span>
                  <span className="block text-[10px] text-[var(--color-text-secondary)]">{c.projects.length} engagement(s) · {c.tier}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-4">
        <Section
          title={current.name}
          sub={`Customer service report · ${current.code} · ${current.industry} · ${current.region} · contact ${current.primaryContactName || 'not recorded'}`}
          right={<RagChip rag={current.overall} label="Overall" />}
        >
          <p className="text-xs mb-3">{current.summary}</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Tile label="Engagements" value={current.projects.length} />
            <Tile label="Milestones done" value={`${current.milestonesDone}/${current.milestonesTotal}`} tone={current.milestonesOverdue ? 'red' : 'neutral'} note={`${current.milestonesOverdue} overdue`} />
            <Tile label="Critical + high risks" value={current.openRisks.critical + current.openRisks.high} tone={current.openRisks.critical ? 'red' : 'neutral'} />
            <Tile label="Actions open" value={current.actionsOpen} note={`${current.actionsOverdue} overdue`} tone={current.actionsOverdue ? 'amber' : 'neutral'} />
            <Tile label="Stories done" value={`${current.storiesDone}/${current.storiesTotal}`} />
          </div>
        </Section>
        {current.projects.map((p) => (
          <div key={p.id} className={`${card} p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-sm font-bold">{p.code} · {p.name}</div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  {p.status.replace('_', ' ')} · {p.methodology} · target {p.targetCsdmStage} · {p.startDate} to {p.targetEndDate} · manager {p.manager} · charter {p.charterStatus.replace('_', ' ')}
                  {p.sponsor ? ` · sponsor ${p.sponsor}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <RagChip rag={p.reported} label="Reported" />
                <RagChip rag={p.signal} label="Signals" />
              </div>
            </div>
            <p className="mt-2 text-[11px] text-[var(--color-text-secondary)]">{p.reasons.join('; ') || 'No warning signals.'}</p>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
              <div>
                <div className="font-semibold mb-1">Plan</div>
                <Bar pct={p.planProgressPct} label={`Plan ${p.planProgressPct}%`} />
                <div className="mt-1 text-[var(--color-text-secondary)]">{p.planProgressPct}% · {p.milestonesDone}/{p.milestonesTotal} milestones · {p.milestonesOverdue} overdue</div>
              </div>
              <div>
                <div className="font-semibold mb-1">Delivery</div>
                {p.activeSprint ? (
                  <>
                    <Bar pct={p.activeSprint.donePct} marker={p.activeSprint.elapsedPct} tone={p.activeSprint.behind ? 'warn' : 'ok'} label={`${p.activeSprint.donePct}% of points done, ${p.activeSprint.elapsedPct}% of sprint elapsed`} />
                    <div className="mt-1 text-[var(--color-text-secondary)]">{sprintLine(p)} · {p.activeSprint.elapsedPct}% elapsed</div>
                  </>
                ) : (
                  <div className="text-[var(--color-text-secondary)]">{sprintLine(p)} · {p.storiesDone}/{p.storiesTotal} stories done</div>
                )}
              </div>
              <div>
                <div className="font-semibold mb-1">Risks and actions</div>
                <div className="flex flex-wrap gap-1">
                  {(['critical', 'high', 'medium', 'low'] as RiskBand[]).map((b) => (
                    <span key={b} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${BAND_CHIP[b]}`}>{p.openRisks[b]} {BAND_LABEL[b].toLowerCase()}</span>
                  ))}
                </div>
                <div className="mt-1 text-[var(--color-text-secondary)]">{p.actionsOpen} actions open, {p.actionsOverdue} overdue</div>
              </div>
            </div>
            <div className="mt-3"><OpenMenu projectId={p.id} onOpen={onOpen} inline /></div>
          </div>
        ))}
        <Section title="Next milestones">
          <MilestoneTable rows={current.upcoming} asOf={report.asOf} onOpen={onOpen} />
        </Section>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Risks
// ---------------------------------------------------------------------------------------------
const Risks: React.FC<{ report: PortfolioReport; band: RiskBand | 'all'; setBand: (b: RiskBand | 'all') => void; onOpen: Props['onOpenProject'] }> = ({ report, band, setBand, onOpen }) => {
  const grid = useMemo(() => {
    const g: number[][] = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    for (const r of report.risks) g[5 - r.likelihood][r.impact - 1]++;
    return g;
  }, [report.risks]);
  const rows = band === 'all' ? report.risks : report.risks.filter((r) => r.band === band);
  const cellTone = (l: number, i: number) => {
    const s = l * i;
    return s >= RULES.criticalRisk ? 'bg-[#dc2626]/80 text-white' : s >= RULES.highRisk ? 'bg-[#d97706]/70 text-white' : s >= RULES.mediumRisk ? 'bg-[var(--color-warning-bg)]' : 'bg-[var(--color-bg-subtle)]';
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[260px_1fr] gap-4">
      <Section title="Heat grid" sub="Open and mitigating risks by likelihood (rows) and impact (columns).">
        <div className="grid grid-cols-[16px_repeat(5,1fr)] gap-1 text-[10px]">
          {grid.map((row, ri) => (
            <React.Fragment key={ri}>
              <span className="self-center text-[var(--color-text-secondary)]">{5 - ri}</span>
              {row.map((n, ci) => (
                <div key={ci} className={`aspect-square rounded flex items-center justify-center font-bold ${cellTone(5 - ri, ci + 1)}`}>{n || ''}</div>
              ))}
            </React.Fragment>
          ))}
          <span />
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="text-center text-[var(--color-text-secondary)]">{i}</span>
          ))}
        </div>
        <p className="mt-2 text-[10px] text-[var(--color-text-secondary)]">Score = likelihood × impact. Critical {RULES.criticalRisk}+, high {RULES.highRisk}+, medium {RULES.mediumRisk}+.</p>
      </Section>
      <Section
        title={`Risk register across engagements (${rows.length})`}
        sub="Ranked by severity, then open before mitigating, then oldest first."
        right={
          <div className="flex gap-1">
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((b) => (
              <button key={b} type="button" onClick={() => setBand(b)} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${band === b ? 'border-[var(--color-action-primary)] bg-[var(--color-bg-hover)]' : 'border-[var(--color-border-default)]'}`}>
                {b === 'all' ? 'All' : `${BAND_LABEL[b]} (${report.kpis.openRisks[b]})`}
              </button>
            ))}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr>
                {['Score', 'Risk', 'Engagement', 'Status', 'Owner', 'Age', 'Mitigation', ''].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={td}><span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${BAND_CHIP[r.band]}`}>{r.score} {BAND_LABEL[r.band]}</span></td>
                  <td className={td}><div className="font-semibold">{r.riskKey} {r.title}</div><div className="text-[10px] text-[var(--color-text-secondary)]">{r.category} · L{r.likelihood} × I{r.impact}</div></td>
                  <td className={`${td} text-[11px]`}>{r.projectCode}<DemoTag show={r.isDemo} /><div className="text-[10px] text-[var(--color-text-secondary)]">{r.customerName}</div></td>
                  <td className={td}>{r.status}</td>
                  <td className={td}>{r.owner}</td>
                  <td className={td}>{r.ageDays}d</td>
                  <td className={`${td} text-[11px] text-[var(--color-text-secondary)] max-w-[320px]`}>{r.mitigationPlan}</td>
                  <td className={td}><button type="button" className="text-[11px] font-semibold text-[var(--color-link)]" onClick={() => onOpen(r.projectId, 'project_risks')}>Register</button></td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td className={td} colSpan={8}>No open risks.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------------------------
const MilestoneTable: React.FC<{ rows: PortfolioReport['milestones']; asOf: string; onOpen: Props['onOpenProject'] }> = ({ rows, onOpen }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-xs">
      <thead>
        <tr>
          {['Due', 'Milestone', 'Engagement', 'Status', 'Progress', 'Owner', ''].map((h) => (
            <th key={h} className={th}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.id}>
            <td className={`${td} whitespace-nowrap ${m.daysOverdue ? 'text-[#dc2626] font-semibold' : ''}`}>{m.dueDate}{m.daysOverdue ? <div className="text-[10px]">{m.daysOverdue}d late</div> : null}</td>
            <td className={td}>{m.title}<div className="text-[10px] text-[var(--color-text-secondary)]">Phase {m.phaseNumber}</div></td>
            <td className={`${td} text-[11px]`}>{m.projectCode}<DemoTag show={m.isDemo} /><div className="text-[10px] text-[var(--color-text-secondary)]">{m.customerName}</div></td>
            <td className={td}>{m.status.replace('_', ' ')}</td>
            <td className={`${td} w-24`}><Bar pct={m.status === 'completed' ? 100 : m.progressPct} label={`${m.progressPct}%`} /><span className="text-[10px]">{m.progressPct}%</span></td>
            <td className={td}>{m.owner}</td>
            <td className={td}><button type="button" className="text-[11px] font-semibold text-[var(--color-link)]" onClick={() => onOpen(m.projectId, 'project_timeline')}>Plan</button></td>
          </tr>
        ))}
        {!rows.length && (
          <tr><td className={td} colSpan={7}>No milestones.</td></tr>
        )}
      </tbody>
    </table>
  </div>
);

const Milestones: React.FC<{ report: PortfolioReport; onOpen: Props['onOpenProject'] }> = ({ report, onOpen }) => {
  const overdue = report.milestones.filter((m) => m.daysOverdue > 0);
  const open = report.milestones.filter((m) => m.status !== 'completed' && !m.daysOverdue);
  const done = report.milestones.filter((m) => m.status === 'completed');
  return (
    <div className="space-y-4">
      <Timeline report={report} onOpen={onOpen} />
      <Section title={`Overdue (${overdue.length})`}><MilestoneTable rows={overdue} asOf={report.asOf} onOpen={onOpen} /></Section>
      <Section title={`Coming up (${open.length})`}><MilestoneTable rows={open} asOf={report.asOf} onOpen={onOpen} /></Section>
      <Section title={`Completed (${done.length})`}><MilestoneTable rows={done} asOf={report.asOf} onOpen={onOpen} /></Section>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Scrum & Kanban roll-up
// ---------------------------------------------------------------------------------------------
const Delivery: React.FC<{ report: PortfolioReport; onOpen: Props['onOpenProject'] }> = ({ report, onOpen }) => {
  const k = report.kpis;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Tile label="Active sprints" value={k.activeSprints} />
        <Tile label="Sprints behind" value={k.sprintsBehind} tone={k.sprintsBehind ? 'amber' : 'neutral'} note={`Elapsed leads done by ${RULES.sprintBehindPts}+ pts`} />
        <Tile label="Stories done" value={`${k.storiesDone}/${k.storiesTotal}`} />
        <Tile label="Story points done" value={`${k.pointsDone}/${k.pointsTotal}`} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
        {report.projects.map((p) => {
          const total = Math.max(1, STORY_STATUSES.reduce((n, s) => n + p.kanban[s], 0));
          return (
            <div key={p.id} className={`${card} p-4`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] text-[var(--color-text-secondary)] truncate">{p.customerName}</div>
                  <div className="text-xs font-bold truncate" title={p.name}>{p.code} · {p.name}</div>
                </div>
                <span className="text-[10px] rounded px-1.5 py-0.5 bg-[var(--color-bg-subtle)] font-semibold">{p.methodology}</span>
              </div>
              {p.activeSprint ? (
                <div className="mt-3">
                  <div className="flex justify-between text-[11px]">
                    <span className="font-semibold truncate">{p.activeSprint.name}</span>
                    {p.activeSprint.behind && <span className="text-[#d97706] font-bold">Behind</span>}
                  </div>
                  <Bar pct={p.activeSprint.donePct} marker={p.activeSprint.elapsedPct} tone={p.activeSprint.behind ? 'warn' : 'ok'} label={`${p.activeSprint.donePct}% done, ${p.activeSprint.elapsedPct}% elapsed`} />
                  <div className="text-[10px] text-[var(--color-text-secondary)] mt-1">
                    {p.activeSprint.donePoints}/{p.activeSprint.committedPoints} pts done · {p.activeSprint.elapsedPct}% of time used · ends {p.activeSprint.endDate}
                  </div>
                </div>
              ) : (
                <div className="mt-3 text-[11px] text-[var(--color-text-secondary)]">{sprintLine(p)}</div>
              )}
              <div className="mt-3">
                <div className="flex h-2 rounded overflow-hidden" role="img" aria-label="Stories by status">
                  {STORY_STATUSES.map((s, i) => (
                    <div key={s} style={{ width: `${(p.kanban[s] / total) * 100}%`, opacity: 0.35 + i * 0.16 }} className="bg-[var(--color-action-primary)]" />
                  ))}
                </div>
                <div className="mt-1.5 grid grid-cols-5 gap-1 text-center text-[10px]">
                  {STORY_STATUSES.map((s) => (
                    <div key={s}>
                      <div className="font-bold">{p.kanban[s]}</div>
                      <div className="text-[var(--color-text-secondary)]">{s.replace('_', ' ')}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-[10px] text-[var(--color-text-secondary)]">{p.storiesOverdue} overdue stor{p.storiesOverdue === 1 ? 'y' : 'ies'} · {p.sprintsCompleted} sprint(s) completed</span>
                <button type="button" onClick={() => onOpen(p.id, 'project_sdlc')} className="text-[11px] font-semibold text-[var(--color-link)] inline-flex items-center gap-1">
                  <Kanban className="w-3.5 h-3.5" /> Open board
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Team load and blockers
// ---------------------------------------------------------------------------------------------
const TeamAndBlockers: React.FC<{ report: PortfolioReport; onOpen: Props['onOpenProject'] }> = ({ report, onOpen }) => (
  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
    <Section title="Team load" icon={<Users className="w-4 h-4" />} sub="Counted in open items and story points across the engagements shown. The app holds no capacity or hours.">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr>
              {['Person', 'Engagements', 'Open stories', 'Open pts', 'Overdue', 'Actions', 'Risks owned'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.team.map((t) => (
              <tr key={t.userId}>
                <td className={`${td} font-semibold`}>{t.name}</td>
                <td className={td}>{t.projects}</td>
                <td className={td}>{t.openStories}</td>
                <td className={td}>{t.openPoints}</td>
                <td className={`${td} ${t.overdueStories + t.overdueActions ? 'text-[#dc2626] font-bold' : ''}`}>{t.overdueStories + t.overdueActions}</td>
                <td className={td}>{t.openActions}</td>
                <td className={td}>{t.risksOwned}{t.criticalHighRisksOwned ? <span className="text-[10px] text-[var(--color-text-secondary)]"> ({t.criticalHighRisksOwned} crit/high)</span> : null}</td>
              </tr>
            ))}
            {!report.team.length && (
              <tr><td className={td} colSpan={7}>No one is assigned yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Section>
    <Section title={`Blockers and overdue (${report.blockers.length})`} icon={<AlertTriangle className="w-4 h-4" />} sub="Overdue milestones, actions and stories, worst first.">
      <ul className="space-y-2">
        {report.blockers.map((b, i) => (
          <li key={i} className="flex items-start justify-between gap-2 rounded-lg border border-[var(--color-border-default)] p-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold">{b.title}</div>
              <div className="text-[10px] text-[var(--color-text-secondary)]">{b.kind} · {b.priority} · {b.projectCode} · {b.owner}<DemoTag show={b.isDemo} /></div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-xs font-bold text-[#dc2626]">{b.daysOverdue}d late</div>
              <button type="button" className="text-[10px] font-semibold text-[var(--color-link)]" onClick={() => onOpen(b.projectId, b.kind === 'story' ? 'project_sdlc' : b.kind === 'action' ? 'project_action_plan' : 'project_timeline')}>Open</button>
            </div>
          </li>
        ))}
        {!report.blockers.length && <li className="text-xs text-[var(--color-text-secondary)]">Nothing is overdue.</li>}
      </ul>
    </Section>
  </div>
);

export default PortfolioView;
