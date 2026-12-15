/**
 * Engagement portfolio: one internal, strategic read across every customer and project the caller
 * may see. The page, the PDF and the Excel workbook are all built from the object this file returns,
 * so the three can never disagree.
 *
 * Rules (also in docs/ENGAGEMENT-PORTFOLIO.md):
 * - Only records in the app's database, or figures computed from them. No benchmarks, no CMDB
 *   scores from other clients, no invented numbers. Where a figure does not exist (spend, SLA,
 *   capacity) the report says so instead of estimating it.
 * - Demo records (isDemo) keep a "Demo" label everywhere they appear.
 * - Two status columns: "Reported" is the project manager's own RAG (project.health); "Signals" is
 *   computed from the plan (overdue milestones, open risks, overdue actions, sprint progress). When
 *   the two disagree the gap is shown, because that gap is what leadership most needs to see.
 * - Pure functions: no I/O, no clock. The caller passes "today".
 */
import type {
  ActionPlanRecord,
  CustomerRecord,
  ProjectCharterRecord,
  ProjectMemberRecord,
  ProjectMilestoneRecord,
  ProjectRecord,
  ProjectRiskRecord,
  SprintRecord,
  StoryRecord,
  StoryStatus,
} from '../types/enterprise';

export type Rag = 'red' | 'amber' | 'green';
export type RiskBand = 'critical' | 'high' | 'medium' | 'low';
export const RAG_ORDER: Record<Rag, number> = { red: 0, amber: 1, green: 2 };
export const BAND_ORDER: Record<RiskBand, number> = { critical: 0, high: 1, medium: 2, low: 3 };
export const STORY_STATUSES: StoryStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done'];

/** Thresholds, named so the page, the docs and the tests use the same numbers. */
export const RULES = {
  /** Likelihood x impact (1-25). */
  criticalRisk: 20,
  highRisk: 12,
  mediumRisk: 6,
  /** A milestone this many days late turns the signal red. */
  milestoneRedDays: 14,
  /** Sprint is "behind" when elapsed time leads completed points by this many percentage points. */
  sprintBehindPts: 25,
  /** Window for "due soon". */
  dueSoonDays: 30,
} as const;

export interface PortfolioInput {
  customers: CustomerRecord[];
  projects: ProjectRecord[];
  members: ProjectMemberRecord[];
  charters: ProjectCharterRecord[];
  milestones: ProjectMilestoneRecord[];
  sprints: SprintRecord[];
  stories: StoryRecord[];
  risks: ProjectRiskRecord[];
  actions: ActionPlanRecord[];
  users: { id: string; fullName: string }[];
}

export type StatusFilter = 'open' | 'all' | ProjectRecord['status'];

export interface PortfolioFilters {
  customerId?: string;
  /** 'open' (default) = planning, active and on hold. */
  status?: StatusFilter;
  /** Matches the worse of reported and signal status. */
  rag?: Rag;
  includeDemo?: boolean;
}

export const PROJECT_STATUSES: ProjectRecord['status'][] = ['planning', 'active', 'on_hold', 'completed', 'archived'];

export interface PortfolioRisk {
  id: string;
  riskKey: string;
  title: string;
  category: string;
  likelihood: number;
  impact: number;
  score: number;
  band: RiskBand;
  status: ProjectRiskRecord['status'];
  owner: string;
  mitigationPlan: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  customerName: string;
  isDemo: boolean;
  ageDays: number;
}

export interface PortfolioMilestone {
  id: string;
  title: string;
  phaseNumber: number;
  startDate: string;
  dueDate: string;
  status: ProjectMilestoneRecord['status'];
  progressPct: number;
  owner: string;
  daysOverdue: number;
  projectId: string;
  projectCode: string;
  projectName: string;
  customerName: string;
  isDemo: boolean;
}

export interface SprintSnapshot {
  id: string;
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  committedPoints: number;
  donePoints: number;
  storyCount: number;
  doneStories: number;
  donePct: number;
  elapsedPct: number;
  behind: boolean;
}

export interface ProjectRollup {
  id: string;
  code: string;
  name: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  isDemo: boolean;
  status: ProjectRecord['status'];
  methodology: ProjectRecord['methodology'];
  targetCsdmStage: ProjectRecord['targetCsdmStage'];
  manager: string;
  startDate: string;
  targetEndDate: string;
  budgetUsd: number;
  teamSize: number;
  charterStatus: ProjectCharterRecord['signoffStatus'] | 'none';
  sponsor: string;
  reported: Rag;
  signal: Rag;
  /** The worse of reported and signal. */
  overall: Rag;
  /** Reported better than signals ("watermelon"). */
  mismatch: boolean;
  reasons: string[];
  milestonesTotal: number;
  milestonesDone: number;
  milestonesOverdue: number;
  planProgressPct: number;
  nextMilestone: { title: string; dueDate: string; status: string } | null;
  openRisks: Record<RiskBand, number>;
  topRisk: { title: string; score: number; band: RiskBand; owner: string } | null;
  actionsOpen: number;
  actionsOverdue: number;
  storiesTotal: number;
  storiesDone: number;
  storiesOverdue: number;
  pointsTotal: number;
  pointsDone: number;
  kanban: Record<StoryStatus, number>;
  activeSprint: SprintSnapshot | null;
  sprintsCompleted: number;
  pastEndDate: boolean;
}

export interface Decision {
  kind: 'charter_signoff' | 'critical_risk' | 'past_end_date' | 'status_mismatch' | 'on_hold';
  title: string;
  detail: string;
  owner: string;
  projectId: string;
  projectCode: string;
  customerName: string;
  isDemo: boolean;
}

export interface BlockerItem {
  kind: 'milestone' | 'action' | 'story';
  title: string;
  priority: string;
  owner: string;
  dueDate: string;
  daysOverdue: number;
  projectId: string;
  projectCode: string;
  customerName: string;
  isDemo: boolean;
}

export interface TeamLoad {
  userId: string;
  name: string;
  projects: number;
  openStories: number;
  openPoints: number;
  overdueStories: number;
  openActions: number;
  overdueActions: number;
  risksOwned: number;
  criticalHighRisksOwned: number;
}

export interface CustomerReport {
  id: string;
  code: string;
  name: string;
  industry: string;
  region: string;
  tier: string;
  status: string;
  isDemo: boolean;
  primaryContactName: string;
  overall: Rag;
  projects: ProjectRollup[];
  summary: string;
  milestonesDone: number;
  milestonesTotal: number;
  milestonesOverdue: number;
  openRisks: Record<RiskBand, number>;
  actionsOpen: number;
  actionsOverdue: number;
  storiesDone: number;
  storiesTotal: number;
  topRisks: PortfolioRisk[];
  upcoming: PortfolioMilestone[];
}

export interface PortfolioReport {
  asOf: string;
  filters: Required<Pick<PortfolioFilters, 'status' | 'includeDemo'>> & Pick<PortfolioFilters, 'customerId' | 'rag'>;
  filterLabel: string;
  kpis: {
    customers: number;
    engagements: number;
    byStatus: Record<ProjectRecord['status'], number>;
    signal: Record<Rag, number>;
    reported: Record<Rag, number>;
    overall: Record<Rag, number>;
    mismatches: number;
    openRisks: Record<RiskBand, number>;
    milestonesTotal: number;
    milestonesDone: number;
    milestonesOverdue: number;
    milestonesDueSoon: number;
    actionsOpen: number;
    actionsOverdue: number;
    storiesTotal: number;
    storiesDone: number;
    pointsTotal: number;
    pointsDone: number;
    activeSprints: number;
    sprintsBehind: number;
    decisions: number;
    demoEngagements: number;
  };
  projects: ProjectRollup[];
  customers: CustomerReport[];
  risks: PortfolioRisk[];
  milestones: PortfolioMilestone[];
  decisions: Decision[];
  blockers: BlockerItem[];
  team: TeamLoad[];
  /** What the report cannot show because the data does not exist in the app. */
  notTracked: string[];
}

export const NOT_TRACKED = [
  'Actual spend and burn: projects hold a budget figure as entered, no cost actuals.',
  'Contractual SLAs and incident service levels: the app holds delivery data, not service-desk data.',
  'Team capacity and hours: load is counted in items and story points, not utilisation.',
  'Trend over time: each report is a point-in-time snapshot.',
];

// ---------------------------------------------------------------------------------------------

export function riskBand(score: number): RiskBand {
  if (score >= RULES.criticalRisk) return 'critical';
  if (score >= RULES.highRisk) return 'high';
  if (score >= RULES.mediumRisk) return 'medium';
  return 'low';
}

const DAY = 86_400_000;
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function dayNum(iso: string): number {
  return Math.floor(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / DAY);
}
export function daysBetween(fromIso: string, toIso: string): number {
  return dayNum(toIso) - dayNum(fromIso);
}

const worst = (a: Rag, b: Rag): Rag => (RAG_ORDER[a] <= RAG_ORDER[b] ? a : b);
const emptyBands = (): Record<RiskBand, number> => ({ critical: 0, high: 0, medium: 0, low: 0 });
const emptyRag = (): Record<Rag, number> => ({ red: 0, amber: 0, green: 0 });
const isOpenProject = (s: ProjectRecord['status']) => s === 'planning' || s === 'active' || s === 'on_hold';

function matchesStatus(p: ProjectRecord, status: StatusFilter): boolean {
  if (status === 'all') return true;
  if (status === 'open') return isOpenProject(p.status);
  return p.status === status;
}

export function normaliseFilters(raw: Record<string, unknown>): PortfolioReport['filters'] {
  const s = typeof raw.status === 'string' ? raw.status : 'open';
  const status: StatusFilter =
    s === 'all' || s === 'open' || (PROJECT_STATUSES as string[]).includes(s) ? (s as StatusFilter) : 'open';
  const rag = raw.rag === 'red' || raw.rag === 'amber' || raw.rag === 'green' ? raw.rag : undefined;
  const customerId = typeof raw.customerId === 'string' && /^[\w-]{1,80}$/.test(raw.customerId) ? raw.customerId : undefined;
  const includeDemo = !(raw.includeDemo === false || raw.includeDemo === 'false' || raw.includeDemo === '0');
  return { status, includeDemo, ...(customerId ? { customerId } : {}), ...(rag ? { rag } : {}) };
}

const STATUS_LABEL: Record<StatusFilter, string> = {
  open: 'Open engagements (planning, active, on hold)',
  all: 'All engagements',
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  archived: 'Archived',
};

/**
 * Builds the portfolio. `input` must already be limited to what the caller may see; the server
 * does that (admins: everything; project managers: projects they manage, created or are on).
 */
export function buildPortfolio(input: PortfolioInput, rawFilters: PortfolioFilters, today: string): PortfolioReport {
  const filters = normaliseFilters(rawFilters as Record<string, unknown>);
  const userName = new Map(input.users.map((u) => [u.id, u.fullName]));
  const nameOf = (id: string | null | undefined) => (id && userName.get(id)) || (id ? 'Unknown user' : 'Unassigned');
  const customerById = new Map(input.customers.map((c) => [c.id, c]));

  // 1. Every project the caller may see is rolled up first, then filtered (RAG filter needs the rollup).
  const rollups: ProjectRollup[] = [];
  for (const p of input.projects) {
    const customer = customerById.get(p.customerId);
    if (!customer) continue;
    const isDemo = Boolean(p.isDemo || customer.isDemo);
    if (!filters.includeDemo && isDemo) continue;
    if (filters.customerId && p.customerId !== filters.customerId) continue;
    if (!matchesStatus(p, filters.status)) continue;
    rollups.push(rollupProject(p, customer, isDemo, input, today, nameOf));
  }
  const projects = rollups
    .filter((r) => !filters.rag || r.overall === filters.rag)
    .sort(
      (a, b) =>
        RAG_ORDER[a.overall] - RAG_ORDER[b.overall] ||
        Number(b.mismatch) - Number(a.mismatch) ||
        b.reasons.length - a.reasons.length ||
        a.customerName.localeCompare(b.customerName) ||
        a.code.localeCompare(b.code),
    );
  const inScope = new Map(projects.map((p) => [p.id, p]));

  // 2. Risk register across projects, ranked by severity, then oldest first.
  const risks: PortfolioRisk[] = input.risks
    .filter((r) => inScope.has(r.projectId) && r.status !== 'closed')
    .map((r) => {
      const p = inScope.get(r.projectId)!;
      const score = r.severityScore || r.likelihood * r.impact;
      return {
        id: r.id,
        riskKey: r.riskKey,
        title: r.title,
        category: r.category,
        likelihood: r.likelihood,
        impact: r.impact,
        score,
        band: riskBand(score),
        status: r.status,
        owner: nameOf(r.ownerId),
        mitigationPlan: r.mitigationPlan,
        projectId: p.id,
        projectCode: p.code,
        projectName: p.name,
        customerName: p.customerName,
        isDemo: p.isDemo,
        ageDays: r.createdAt ? Math.max(0, daysBetween(r.createdAt, today)) : 0,
      };
    })
    .sort((a, b) => b.score - a.score || (a.status === 'open' ? -1 : 1) - (b.status === 'open' ? -1 : 1) || b.ageDays - a.ageDays);

  // 3. Milestones, by due date.
  const milestones: PortfolioMilestone[] = input.milestones
    .filter((m) => inScope.has(m.projectId))
    .map((m) => {
      const p = inScope.get(m.projectId)!;
      const late = m.status !== 'completed' && m.dueDate < today ? daysBetween(m.dueDate, today) : 0;
      return {
        id: m.id,
        title: m.title,
        phaseNumber: m.phaseNumber,
        startDate: m.startDate,
        dueDate: m.dueDate,
        status: m.status,
        progressPct: m.progressPct,
        owner: nameOf(m.ownerId),
        daysOverdue: late,
        projectId: p.id,
        projectCode: p.code,
        projectName: p.name,
        customerName: p.customerName,
        isDemo: p.isDemo,
      };
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.projectCode.localeCompare(b.projectCode));

  // 4. Blockers: everything overdue, worst first.
  const blockers: BlockerItem[] = [];
  for (const m of milestones) {
    if (m.daysOverdue > 0) {
      blockers.push({ kind: 'milestone', title: m.title, priority: m.status === 'at_risk' ? 'at risk' : 'milestone', owner: m.owner, dueDate: m.dueDate, daysOverdue: m.daysOverdue, projectId: m.projectId, projectCode: m.projectCode, customerName: m.customerName, isDemo: m.isDemo });
    }
  }
  for (const a of input.actions) {
    const p = inScope.get(a.projectId);
    if (!p || a.status === 'completed' || !a.dueDate || a.dueDate >= today) continue;
    blockers.push({ kind: 'action', title: a.title, priority: a.priority, owner: nameOf(a.ownerId), dueDate: a.dueDate, daysOverdue: daysBetween(a.dueDate, today), projectId: p.id, projectCode: p.code, customerName: p.customerName, isDemo: p.isDemo });
  }
  for (const s of input.stories) {
    const p = inScope.get(s.projectId);
    if (!p || s.status === 'done' || !s.dueDate || s.dueDate >= today) continue;
    blockers.push({ kind: 'story', title: `${s.storyKey} ${s.title}`, priority: s.priority, owner: nameOf(s.assigneeId), dueDate: s.dueDate, daysOverdue: daysBetween(s.dueDate, today), projectId: p.id, projectCode: p.code, customerName: p.customerName, isDemo: p.isDemo });
  }
  const PRI: Record<string, number> = { 'at risk': 0, critical: 0, milestone: 1, high: 1, medium: 2, low: 3 };
  blockers.sort((a, b) => (PRI[a.priority] ?? 4) - (PRI[b.priority] ?? 4) || b.daysOverdue - a.daysOverdue);

  // 5. Decisions leadership has to take.
  const decisions: Decision[] = [];
  for (const p of projects) {
    const base = { projectId: p.id, projectCode: p.code, customerName: p.customerName, isDemo: p.isDemo };
    if (p.charterStatus === 'in_review') {
      decisions.push({ ...base, kind: 'charter_signoff', title: 'Charter waiting for sign-off', detail: `${p.name}: charter is in review.`, owner: p.sponsor || 'Sponsor not recorded' });
    }
    if (p.pastEndDate) {
      decisions.push({ ...base, kind: 'past_end_date', title: 'Past target end date', detail: `Target end ${p.targetEndDate}, status ${p.status.replace('_', ' ')}. Re-baseline or close.`, owner: p.manager });
    }
    if (p.mismatch && p.reported === 'green' && p.signal === 'red') {
      decisions.push({ ...base, kind: 'status_mismatch', title: 'Reported green, signals red', detail: p.reasons.slice(0, 2).join('; '), owner: p.manager });
    }
    if (p.status === 'on_hold') {
      decisions.push({ ...base, kind: 'on_hold', title: 'On hold: restart or stop', detail: `${p.name} is on hold.`, owner: p.manager });
    }
  }
  for (const r of risks) {
    if (r.band === 'critical' && r.status === 'open') {
      decisions.push({ projectId: r.projectId, projectCode: r.projectCode, customerName: r.customerName, isDemo: r.isDemo, kind: 'critical_risk', title: `Critical risk without mitigation started: ${r.riskKey}`, detail: `${r.title} (score ${r.score}).`, owner: r.owner });
    }
  }
  const DEC: Record<Decision['kind'], number> = { critical_risk: 0, status_mismatch: 1, past_end_date: 2, charter_signoff: 3, on_hold: 4 };
  decisions.sort((a, b) => DEC[a.kind] - DEC[b.kind]);

  // 6. Team load across the projects in scope.
  const team = new Map<string, TeamLoad>();
  const load = (uid: string | null | undefined): TeamLoad | null => {
    if (!uid) return null;
    let t = team.get(uid);
    if (!t) {
      t = { userId: uid, name: nameOf(uid), projects: 0, openStories: 0, openPoints: 0, overdueStories: 0, openActions: 0, overdueActions: 0, risksOwned: 0, criticalHighRisksOwned: 0 };
      team.set(uid, t);
    }
    return t;
  };
  const projectsOf = new Map<string, Set<string>>();
  const addProject = (uid: string | null | undefined, pid: string) => {
    if (!uid) return;
    load(uid);
    (projectsOf.get(uid) || projectsOf.set(uid, new Set()).get(uid)!).add(pid);
  };
  for (const p of input.projects) if (inScope.has(p.id)) addProject(p.managerId, p.id);
  for (const m of input.members) if (inScope.has(m.projectId)) addProject(m.userId, m.projectId);
  for (const s of input.stories) {
    if (!inScope.has(s.projectId) || s.status === 'done') continue;
    const t = load(s.assigneeId);
    if (!t) continue;
    t.openStories++;
    t.openPoints += s.storyPoints || 0;
    if (s.dueDate && s.dueDate < today) t.overdueStories++;
  }
  for (const a of input.actions) {
    if (!inScope.has(a.projectId) || a.status === 'completed') continue;
    const t = load(a.ownerId);
    if (!t) continue;
    t.openActions++;
    if (a.dueDate && a.dueDate < today) t.overdueActions++;
  }
  for (const r of input.risks) {
    if (!inScope.has(r.projectId) || r.status === 'closed') continue;
    const t = load(r.ownerId);
    if (!t) continue;
    t.risksOwned++;
    if ((r.severityScore || r.likelihood * r.impact) >= RULES.highRisk) t.criticalHighRisksOwned++;
  }
  for (const [uid, set] of projectsOf) team.get(uid)!.projects = set.size;
  const teamList = [...team.values()]
    .filter((t) => t.projects + t.openStories + t.openActions + t.risksOwned > 0)
    .sort((a, b) => b.overdueStories + b.overdueActions - (a.overdueStories + a.overdueActions) || b.openPoints - a.openPoints || a.name.localeCompare(b.name));

  // 7. Customer service reports.
  const customers: CustomerReport[] = [];
  const customerIds = [...new Set(projects.map((p) => p.customerId))];
  for (const cid of customerIds) {
    const c = customerById.get(cid)!;
    const ps = projects.filter((p) => p.customerId === cid);
    const bands = emptyBands();
    for (const p of ps) for (const b of Object.keys(bands) as RiskBand[]) bands[b] += p.openRisks[b];
    const overall = ps.reduce<Rag>((acc, p) => worst(acc, p.overall), 'green');
    const report: CustomerReport = {
      id: c.id,
      code: c.code,
      name: c.name,
      industry: c.industry,
      region: c.region,
      tier: c.tier,
      status: c.status,
      isDemo: Boolean(c.isDemo || ps.some((p) => p.isDemo)),
      primaryContactName: c.primaryContactName,
      overall,
      projects: ps,
      summary: '',
      milestonesDone: sum(ps, 'milestonesDone'),
      milestonesTotal: sum(ps, 'milestonesTotal'),
      milestonesOverdue: sum(ps, 'milestonesOverdue'),
      openRisks: bands,
      actionsOpen: sum(ps, 'actionsOpen'),
      actionsOverdue: sum(ps, 'actionsOverdue'),
      storiesDone: sum(ps, 'storiesDone'),
      storiesTotal: sum(ps, 'storiesTotal'),
      topRisks: risks.filter((r) => ps.some((p) => p.id === r.projectId)).slice(0, 5),
      upcoming: milestones.filter((m) => ps.some((p) => p.id === m.projectId) && m.status !== 'completed').slice(0, 6),
    };
    report.summary = customerSummary(report);
    customers.push(report);
  }
  customers.sort((a, b) => RAG_ORDER[a.overall] - RAG_ORDER[b.overall] || a.name.localeCompare(b.name));

  // 8. Headline figures.
  const byStatus = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])) as Record<ProjectRecord['status'], number>;
  const signal = emptyRag();
  const reported = emptyRag();
  const overall = emptyRag();
  const openRisks = emptyBands();
  for (const p of projects) {
    byStatus[p.status]++;
    signal[p.signal]++;
    reported[p.reported]++;
    overall[p.overall]++;
  }
  for (const r of risks) openRisks[r.band]++;
  const soonLimit = isoDay(new Date(Date.parse(today + 'T00:00:00Z') + RULES.dueSoonDays * DAY));

  return {
    asOf: today,
    filters,
    filterLabel: filterLabel(filters, input.customers),
    kpis: {
      customers: customers.length,
      engagements: projects.length,
      byStatus,
      signal,
      reported,
      overall,
      mismatches: projects.filter((p) => p.mismatch).length,
      openRisks,
      milestonesTotal: milestones.length,
      milestonesDone: milestones.filter((m) => m.status === 'completed').length,
      milestonesOverdue: milestones.filter((m) => m.daysOverdue > 0).length,
      milestonesDueSoon: milestones.filter((m) => m.status !== 'completed' && m.dueDate >= today && m.dueDate <= soonLimit).length,
      actionsOpen: sum(projects, 'actionsOpen'),
      actionsOverdue: sum(projects, 'actionsOverdue'),
      storiesTotal: sum(projects, 'storiesTotal'),
      storiesDone: sum(projects, 'storiesDone'),
      pointsTotal: sum(projects, 'pointsTotal'),
      pointsDone: sum(projects, 'pointsDone'),
      activeSprints: projects.filter((p) => p.activeSprint).length,
      sprintsBehind: projects.filter((p) => p.activeSprint?.behind).length,
      decisions: decisions.length,
      demoEngagements: projects.filter((p) => p.isDemo).length,
    },
    projects,
    customers,
    risks,
    milestones,
    decisions,
    blockers,
    team: teamList,
    notTracked: NOT_TRACKED,
  };
}

function sum<T>(rows: T[], key: keyof T): number {
  return rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);
}

function filterLabel(f: PortfolioReport['filters'], customers: CustomerRecord[]): string {
  const parts = [STATUS_LABEL[f.status]];
  if (f.customerId) parts.push(`customer: ${customers.find((c) => c.id === f.customerId)?.name || 'unknown'}`);
  if (f.rag) parts.push(`status: ${f.rag.toUpperCase()} only`);
  parts.push(f.includeDemo ? 'demo records included (labelled Demo)' : 'demo records excluded');
  return parts.join(' · ');
}

function customerSummary(c: CustomerReport): string {
  const n = c.projects.length;
  const red = c.projects.filter((p) => p.overall === 'red').length;
  const amber = c.projects.filter((p) => p.overall === 'amber').length;
  const parts = [`${n} engagement${n === 1 ? '' : 's'} in scope`];
  if (red || amber) parts.push(`${red} red, ${amber} amber`);
  else parts.push('all green');
  parts.push(`${c.milestonesDone}/${c.milestonesTotal} milestones done${c.milestonesOverdue ? `, ${c.milestonesOverdue} overdue` : ''}`);
  const crit = c.openRisks.critical + c.openRisks.high;
  parts.push(`${crit} critical/high open risk${crit === 1 ? '' : 's'}`);
  if (c.actionsOverdue) parts.push(`${c.actionsOverdue} overdue action${c.actionsOverdue === 1 ? '' : 's'}`);
  return parts.join('; ') + '.';
}

function rollupProject(
  p: ProjectRecord,
  customer: CustomerRecord,
  isDemo: boolean,
  input: PortfolioInput,
  today: string,
  nameOf: (id: string | null | undefined) => string,
): ProjectRollup {
  const ms = input.milestones.filter((m) => m.projectId === p.id);
  const risks = input.risks.filter((r) => r.projectId === p.id && r.status !== 'closed');
  const actions = input.actions.filter((a) => a.projectId === p.id);
  const stories = input.stories.filter((s) => s.projectId === p.id);
  const sprints = input.sprints.filter((s) => s.projectId === p.id);
  const charter = input.charters.find((c) => c.projectId === p.id);
  const open = isOpenProject(p.status);

  const overdueMs = ms.filter((m) => m.status !== 'completed' && m.dueDate < today);
  const actionsOpen = actions.filter((a) => a.status !== 'completed');
  const actionsOverdue = actionsOpen.filter((a) => a.dueDate && a.dueDate < today);
  const storiesOverdue = stories.filter((s) => s.status !== 'done' && s.dueDate && s.dueDate < today);
  const bands = emptyBands();
  for (const r of risks) bands[riskBand(r.severityScore || r.likelihood * r.impact)]++;
  const kanban = Object.fromEntries(STORY_STATUSES.map((s) => [s, 0])) as Record<StoryStatus, number>;
  for (const s of stories) kanban[s.status] = (kanban[s.status] || 0) + 1;

  const active = sprints.filter((s) => s.status === 'active').sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  let activeSprint: SprintSnapshot | null = null;
  if (active) {
    const inSprint = stories.filter((s) => s.sprintId === active.id);
    const committed = inSprint.reduce((n, s) => n + (s.storyPoints || 0), 0);
    const done = inSprint.filter((s) => s.status === 'done').reduce((n, s) => n + (s.storyPoints || 0), 0);
    const span = Math.max(1, daysBetween(active.startDate, active.endDate));
    const elapsedPct = Math.round(Math.min(100, Math.max(0, (daysBetween(active.startDate, today) / span) * 100)));
    const donePct = committed ? Math.round((done / committed) * 100) : 0;
    activeSprint = {
      id: active.id,
      name: active.name,
      goal: active.goal,
      startDate: active.startDate,
      endDate: active.endDate,
      committedPoints: committed,
      donePoints: done,
      storyCount: inSprint.length,
      doneStories: inSprint.filter((s) => s.status === 'done').length,
      donePct,
      elapsedPct,
      behind: committed > 0 && elapsedPct - donePct >= RULES.sprintBehindPts,
    };
  }
  const pastEndDate = open && Boolean(p.targetEndDate) && p.targetEndDate < today;

  // Signals, from the plan only. Each reason names the record so a reader can check it.
  const red: string[] = [];
  const amber: string[] = [];
  if (open) {
    if (pastEndDate) red.push(`Past target end date (${p.targetEndDate})`);
    const longLate = overdueMs.filter((m) => daysBetween(m.dueDate, today) > RULES.milestoneRedDays);
    if (longLate.length) red.push(`${longLate.length} milestone${longLate.length === 1 ? '' : 's'} more than ${RULES.milestoneRedDays} days late`);
    if (bands.critical) red.push(`${bands.critical} critical open risk${bands.critical === 1 ? '' : 's'}`);
    const shortLate = overdueMs.length - longLate.length;
    if (shortLate > 0) amber.push(`${shortLate} milestone${shortLate === 1 ? '' : 's'} overdue`);
    const atRisk = ms.filter((m) => m.status === 'at_risk').length;
    if (atRisk) amber.push(`${atRisk} milestone${atRisk === 1 ? '' : 's'} marked at risk`);
    if (bands.high) amber.push(`${bands.high} high open risk${bands.high === 1 ? '' : 's'}`);
    if (actionsOverdue.length) amber.push(`${actionsOverdue.length} overdue action${actionsOverdue.length === 1 ? '' : 's'}`);
    if (storiesOverdue.length) amber.push(`${storiesOverdue.length} overdue stor${storiesOverdue.length === 1 ? 'y' : 'ies'}`);
    if (activeSprint?.behind) amber.push(`${activeSprint.name}: ${activeSprint.donePct}% of points done at ${activeSprint.elapsedPct}% of the sprint`);
    if (p.status === 'active' && charter && charter.signoffStatus !== 'approved') amber.push(`Charter not signed off (${charter.signoffStatus.replace('_', ' ')})`);
  }
  const signal: Rag = red.length ? 'red' : amber.length ? 'amber' : 'green';
  const reported: Rag = p.health;
  const top = [...risks].sort((a, b) => (b.severityScore || 0) - (a.severityScore || 0))[0];
  const next = ms.filter((m) => m.status !== 'completed').sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const members = new Set(input.members.filter((m) => m.projectId === p.id).map((m) => m.userId));
  if (p.managerId) members.add(p.managerId);

  return {
    id: p.id,
    code: p.code,
    name: p.name,
    customerId: customer.id,
    customerName: customer.name,
    customerCode: customer.code,
    isDemo,
    status: p.status,
    methodology: p.methodology,
    targetCsdmStage: p.targetCsdmStage,
    manager: nameOf(p.managerId),
    startDate: p.startDate,
    targetEndDate: p.targetEndDate,
    budgetUsd: p.budgetUsd || 0,
    teamSize: members.size,
    charterStatus: charter?.signoffStatus || 'none',
    sponsor: charter?.sponsorName || '',
    reported,
    signal,
    overall: worst(reported, signal),
    mismatch: open && RAG_ORDER[reported] > RAG_ORDER[signal],
    reasons: [...red, ...amber],
    milestonesTotal: ms.length,
    milestonesDone: ms.filter((m) => m.status === 'completed').length,
    milestonesOverdue: overdueMs.length,
    planProgressPct: ms.length ? Math.round(ms.reduce((n, m) => n + (m.status === 'completed' ? 100 : m.progressPct || 0), 0) / ms.length) : 0,
    nextMilestone: next ? { title: next.title, dueDate: next.dueDate, status: next.status } : null,
    openRisks: bands,
    topRisk: top ? { title: top.title, score: top.severityScore || top.likelihood * top.impact, band: riskBand(top.severityScore || top.likelihood * top.impact), owner: nameOf(top.ownerId) } : null,
    actionsOpen: actionsOpen.length,
    actionsOverdue: actionsOverdue.length,
    storiesTotal: stories.length,
    storiesDone: kanban.done,
    storiesOverdue: storiesOverdue.length,
    pointsTotal: stories.reduce((n, s) => n + (s.storyPoints || 0), 0),
    pointsDone: stories.filter((s) => s.status === 'done').reduce((n, s) => n + (s.storyPoints || 0), 0),
    kanban,
    activeSprint,
    sprintsCompleted: sprints.filter((s) => s.status === 'completed').length,
    pastEndDate,
  };
}

export const RAG_LABEL: Record<Rag, string> = { red: 'Red', amber: 'Amber', green: 'Green' };
export const BAND_LABEL: Record<RiskBand, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
export const INTERNAL_FOOTER = 'Internal – not for client distribution';
