/**
 * Engagement portfolio: roll-up rules, filters, permissions, the PDF and Excel files (opened and
 * read back) and the rule that the project workspace only exists for a selected project.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { PDFParse } from 'pdf-parse';
import { ROLE_PERMISSIONS_MATRIX, type EnterpriseRole } from '../src/types/enterprise.ts';
import type {
  ActionPlanRecord,
  CustomerRecord,
  ProjectCharterRecord,
  ProjectMilestoneRecord,
  ProjectRecord,
  ProjectRiskRecord,
  SprintRecord,
  StoryRecord,
} from '../src/types/enterprise.ts';
import { buildPortfolio, riskBand, type PortfolioInput } from '../src/services/portfolioReport.ts';
import { buildPortfolioPdf, buildPortfolioXlsx } from '../src/server/portfolioExport.ts';
import {
  buildHeaderBreadcrumbs,
  parseRoute,
  PROJECT_VIEW_TITLES,
  PROJECT_VIEWS,
  resolveRoute,
  showProjectNav,
  projectHash,
  WORKSPACE_VIEW_TITLES,
  WORKSPACE_VIEWS,
  workspaceHash,
} from '../src/services/navRoute.ts';

const TODAY = '2026-12-05';
const T = '2026-11-01T00:00:00.000Z';

function customer(id: string, name: string, extra: Partial<CustomerRecord> = {}): CustomerRecord {
  return { id, code: id.toUpperCase(), name, industry: 'Banking', region: 'EU', tier: 'Strategic', primaryContactName: 'Contact', primaryContactEmail: '', servicenowInstanceUrl: '', status: 'active', createdBy: 'u-admin', createdAt: T, updatedAt: T, ...extra };
}
function project(id: string, customerId: string, extra: Partial<ProjectRecord> = {}): ProjectRecord {
  return { id, customerId, code: id.toUpperCase(), name: `Project ${id}`, description: '', methodology: 'Scrum', status: 'active', targetCsdmStage: 'Walk', health: 'green', startDate: '2026-09-01', targetEndDate: '2027-03-31', budgetUsd: 0, managerId: 'u-pm', createdBy: 'u-pm', createdAt: T, updatedAt: T, ...extra };
}
function milestone(id: string, projectId: string, dueDate: string, status: ProjectMilestoneRecord['status'], progressPct = 0): ProjectMilestoneRecord {
  return { id, projectId, phaseNumber: 1, title: `Milestone ${id}`, description: '', ownerId: 'u-con', startDate: '2026-09-01', dueDate, progressPct, status, deliverablesSummary: '' };
}
function risk(id: string, projectId: string, l: number, i: number, status: ProjectRiskRecord['status'] = 'open'): ProjectRiskRecord {
  return { id, projectId, riskKey: id.toUpperCase(), title: `Risk ${id}`, category: 'Architecture', likelihood: l as 1, impact: i as 1, severityScore: l * i, mitigationPlan: `Mitigate ${id}`, ownerId: 'u-con', status, createdAt: '2026-11-05T00:00:00.000Z' };
}
function story(id: string, projectId: string, sprintId: string | null, status: StoryRecord['status'], points: number, extra: Partial<StoryRecord> = {}): StoryRecord {
  return { id, projectId, sprintId, epic: '', storyKey: id.toUpperCase(), title: `Story ${id}`, description: '', type: 'story', status, priority: 'high', storyPoints: points, assigneeId: 'u-con', acceptanceCriteria: [], csdmDomain: '', dueDate: null, createdBy: 'u-pm', createdAt: T, updatedAt: T, ...extra };
}
function action(id: string, projectId: string, dueDate: string, status: ActionPlanRecord['status'] = 'open'): ActionPlanRecord {
  return { id, projectId, title: `Action ${id}`, category: 'IRE Governance', priority: 'critical', ownerId: 'u-con', dueDate, status, csdmTableRef: '', createdAt: T };
}
function sprint(id: string, projectId: string, startDate: string, endDate: string, status: SprintRecord['status'] = 'active'): SprintRecord {
  return { id, projectId, name: `Sprint ${id}`, goal: '', startDate, endDate, status, velocityTarget: 20, createdAt: T };
}
function charter(projectId: string, signoffStatus: ProjectCharterRecord['signoffStatus']): ProjectCharterRecord {
  return { id: `ch-${projectId}`, projectId, executiveSummary: '', businessCase: '', objectives: [], inScope: [], outOfScope: [], successCriteria: [], sponsorName: 'Sponsor Sam', signoffStatus, signedOffAt: null, updatedBy: 'u-pm', updatedAt: T };
}

/**
 * p1 (Acme): reported GREEN, but a milestone 20 days late, a critical open risk and a sprint behind
 *     plan -> signals RED, status gap, decisions.
 * p2 (Acme): past its end date -> RED; charter in review.
 * p3 (Demo customer): demo record; one high risk -> AMBER.
 * p4 (Acme): completed; excluded from the default "open" filter.
 */
function fixture(): PortfolioInput {
  return {
    customers: [customer('c1', 'Acme Bank'), customer('c2', '[Demo] Fictional Co (fictional)', { isDemo: true })],
    projects: [
      project('p1', 'c1', { health: 'green', budgetUsd: 120000 }),
      project('p2', 'c1', { health: 'amber', startDate: '2026-06-01', targetEndDate: '2026-11-30' }),
      project('p3', 'c2', { isDemo: true, name: '[Demo] Demo project', methodology: 'Kanban' }),
      project('p4', 'c1', { status: 'completed' }),
    ],
    members: [{ id: 'm1', projectId: 'p1', userId: 'u-con', projectRole: 'cmdb_consultant', assignedBy: 'u-pm', assignedAt: T }],
    charters: [charter('p1', 'approved'), charter('p2', 'in_review')],
    milestones: [
      milestone('m-late', 'p1', '2026-11-15', 'in_progress', 40),
      milestone('m-done', 'p1', '2026-10-01', 'completed', 100),
      milestone('m-next', 'p1', '2026-12-20', 'not_started'),
      milestone('m-p3', 'p3', '2027-01-15', 'not_started'),
    ],
    sprints: [sprint('s1', 'p1', '2026-11-25', '2026-12-09')],
    stories: [
      story('st1', 'p1', 's1', 'done', 2),
      story('st2', 'p1', 's1', 'in_progress', 8, { dueDate: '2026-12-01' }),
      story('st3', 'p1', 's1', 'todo', 10),
      story('st4', 'p3', null, 'in_review', 3),
    ],
    risks: [risk('r-crit', 'p1', 5, 4), risk('r-low', 'p1', 1, 2), risk('r-high', 'p3', 4, 4), risk('r-closed', 'p1', 5, 5, 'closed'), risk('r-mit', 'p2', 3, 4, 'mitigating')],
    actions: [action('a-late', 'p1', '2026-12-01'), action('a-ok', 'p2', '2027-01-10'), action('a-done', 'p1', '2026-10-01', 'completed')],
    users: [
      { id: 'u-pm', fullName: 'Pat Manager' },
      { id: 'u-con', fullName: 'Casey Consultant' },
    ],
  };
}

test('only admins and project managers may see the portfolio', () => {
  for (const role of Object.keys(ROLE_PERMISSIONS_MATRIX) as EnterpriseRole[]) {
    assert.equal(ROLE_PERMISSIONS_MATRIX[role].canViewPortfolio, role === 'admin' || role === 'project_manager', role);
  }
});

test('risk bands follow likelihood x impact', () => {
  assert.equal(riskBand(25), 'critical');
  assert.equal(riskBand(20), 'critical');
  assert.equal(riskBand(16), 'high');
  assert.equal(riskBand(12), 'high');
  assert.equal(riskBand(9), 'medium');
  assert.equal(riskBand(5), 'low');
});

test('roll-up: reported vs signals, reasons, worst first', () => {
  const r = buildPortfolio(fixture(), {}, TODAY);
  assert.deepEqual(r.projects.map((p) => p.id), ['p1', 'p2', 'p3'], 'completed p4 is not in the open view; red with a status gap first');
  const p1 = r.projects[0];
  assert.equal(p1.reported, 'green');
  assert.equal(p1.signal, 'red');
  assert.equal(p1.overall, 'red');
  assert.equal(p1.mismatch, true);
  assert.ok(p1.reasons.some((x) => /more than 14 days late/.test(x)), p1.reasons.join('|'));
  assert.ok(p1.reasons.some((x) => /critical open risk/.test(x)));
  assert.ok(p1.reasons.some((x) => /overdue action/.test(x)));
  assert.ok(p1.activeSprint?.behind, 'sprint: 2 of 20 points done at 4/14 days elapsed... behind once elapsed leads by 25 pts');
  assert.equal(p1.activeSprint?.committedPoints, 20);
  assert.equal(p1.activeSprint?.donePoints, 2);
  assert.equal(p1.milestonesOverdue, 1);
  assert.equal(p1.nextMilestone?.title, 'Milestone m-late');
  assert.equal(p1.teamSize, 2);
  assert.equal(p1.budgetUsd, 120000, 'budget is passed through as entered, never computed');

  const p2 = r.projects[1];
  assert.equal(p2.signal, 'red');
  assert.equal(p2.pastEndDate, true);
  assert.ok(p2.reasons.some((x) => /Charter not signed off/.test(x)));

  const p3 = r.projects[2];
  assert.equal(p3.isDemo, true);
  assert.equal(p3.signal, 'amber');
  assert.equal(p3.kanban.in_review, 1);

  assert.equal(r.kpis.engagements, 3);
  assert.equal(r.kpis.demoEngagements, 1);
  assert.equal(r.kpis.mismatches, 3, 'p1 green/red, p2 amber/red, p3 green/amber');
  assert.deepEqual(r.kpis.overall, { red: 2, amber: 1, green: 0 });
});

test('risk register: closed risks out, ranked by score', () => {
  const r = buildPortfolio(fixture(), {}, TODAY);
  assert.deepEqual(r.risks.map((x) => x.id), ['r-crit', 'r-high', 'r-mit', 'r-low']);
  assert.deepEqual(r.kpis.openRisks, { critical: 1, high: 2, medium: 0, low: 1 });
  assert.equal(r.risks[0].owner, 'Casey Consultant');
  assert.equal(r.risks[0].ageDays, 30);
});

test('decisions, blockers and team load come from the records', () => {
  const r = buildPortfolio(fixture(), {}, TODAY);
  const kinds = r.decisions.map((d) => d.kind);
  assert.deepEqual(kinds, ['critical_risk', 'status_mismatch', 'past_end_date', 'charter_signoff']);
  assert.equal(r.decisions.find((d) => d.kind === 'charter_signoff')!.owner, 'Sponsor Sam');
  assert.deepEqual(
    r.blockers.map((b) => `${b.kind}:${b.daysOverdue}`).sort(),
    ['action:4', 'milestone:20', 'story:4'].sort(),
  );
  const casey = r.team.find((t) => t.name === 'Casey Consultant')!;
  assert.equal(casey.openStories, 3);
  assert.equal(casey.openPoints, 21);
  assert.equal(casey.overdueStories, 1);
  assert.equal(casey.overdueActions, 1);
  assert.equal(casey.risksOwned, 4);
  assert.equal(casey.criticalHighRisksOwned, 3);
});

test('filters: customer, demo, RAG and status are honoured', () => {
  const f = fixture();
  assert.deepEqual(buildPortfolio(f, { includeDemo: false }, TODAY).projects.map((p) => p.id), ['p1', 'p2']);
  assert.deepEqual(buildPortfolio(f, { customerId: 'c2' }, TODAY).projects.map((p) => p.id), ['p3']);
  assert.deepEqual(buildPortfolio(f, { rag: 'amber' }, TODAY).projects.map((p) => p.id), ['p3']);
  assert.deepEqual(buildPortfolio(f, { status: 'completed' }, TODAY).projects.map((p) => p.id), ['p4']);
  assert.equal(buildPortfolio(f, { status: 'all' }, TODAY).projects.length, 4);
  // Risks and customers follow the filtered projects.
  const acmeOnly = buildPortfolio(f, { includeDemo: false }, TODAY);
  assert.ok(!acmeOnly.risks.some((x) => x.isDemo));
  assert.deepEqual(acmeOnly.customers.map((c) => c.name), ['Acme Bank']);
  // Garbage in a filter falls back to the default, it is never echoed.
  const bad = buildPortfolio(f, { status: 'drop table' as never, customerId: '<script>' }, TODAY);
  assert.equal(bad.filters.status, 'open');
  assert.equal(bad.filters.customerId, undefined);
});

test('customer service report rolls up its own projects only', () => {
  const r = buildPortfolio(fixture(), {}, TODAY);
  const acme = r.customers.find((c) => c.name === 'Acme Bank')!;
  assert.equal(acme.overall, 'red');
  assert.deepEqual(acme.projects.map((p) => p.id), ['p1', 'p2']);
  assert.equal(acme.milestonesDone, 1);
  assert.equal(acme.milestonesTotal, 3);
  assert.ok(acme.topRisks.every((x) => x.customerName === 'Acme Bank'));
  assert.match(acme.summary, /2 engagements in scope; 2 red, 0 amber/);
  const demo = r.customers.find((c) => c.isDemo)!;
  assert.equal(demo.projects.length, 1);
});

const META = { generatedAt: new Date('2026-12-05T10:30:00Z'), generatedBy: 'Pat Manager (pm@example.test)' };

test('PDF: opens, every page carries the date and the internal-only footer, content matches', async () => {
  const report = buildPortfolio(fixture(), {}, TODAY);
  const buf = await buildPortfolioPdf(report, META);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  const text = await parser.getText();
  await parser.destroy();
  assert.ok(text.pages.length >= 4, `pages: ${text.pages.length}`);
  for (const page of text.pages) {
    assert.match(page.text, /Generated 2026-12-05 10:30 UTC by Pat Manager/, `page ${page.num}`);
    assert.match(page.text, /Internal – not for client distribution/, `page ${page.num}`);
    assert.match(page.text, new RegExp(`Page ${page.num} of ${text.pages.length}`));
  }
  const all = text.text;
  assert.match(all, /Engagement portfolio/);
  assert.match(all, /Decisions needed/);
  assert.match(all, /Reported green, signals red/);
  assert.match(all, /Risk r-crit/);
  assert.match(all, /Risk report/);
  assert.match(all, /Acme Bank/);
  assert.match(all, /\[Demo\]/, 'demo records stay labelled');
  assert.doesNotMatch(all, /Risk r-closed/, 'closed risks are not in the report');
  // One page per customer.
  assert.equal(text.pages.filter((p) => /Customer service report/.test(p.text)).length, 2);
});

test('PDF: honours filters (no demo pages when demo is excluded)', async () => {
  const report = buildPortfolio(fixture(), { includeDemo: false }, TODAY);
  const parser = new PDFParse({ data: new Uint8Array(await buildPortfolioPdf(report, META)) });
  const text = (await parser.getText()).text;
  await parser.destroy();
  assert.doesNotMatch(text, /Fictional Co/);
  assert.match(text, /demo records excluded/);
});

test('Excel: opens, has every sheet with the footer and matches the report', async () => {
  const report = buildPortfolio(fixture(), {}, TODAY);
  const buf = await buildPortfolioXlsx(report, META);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const names = wb.worksheets.map((w) => w.name);
  for (const n of ['Portfolio summary', 'Engagements', 'Risk register', 'Milestones', 'Sprint & Kanban', 'Decisions', 'Blockers & overdue', 'Team load', 'Customer service']) {
    assert.ok(names.includes(n), `sheet ${n} in ${names.join(', ')}`);
  }
  assert.ok(names.includes('C C1') && names.includes('C C2'), 'one sheet per customer');
  for (const ws of wb.worksheets) {
    assert.match(String(ws.getCell('A3').value), /Generated 2026-12-05 10:30 UTC by Pat Manager .*Internal – not for client distribution/, ws.name);
    assert.match(ws.headerFooter.oddFooter || '', /Internal – not for client distribution/, ws.name);
  }
  // Risk register: header on row 5, ranked rows below.
  const rk = wb.getWorksheet('Risk register')!;
  const header = (rk.getRow(5).values as unknown[]).slice(1);
  assert.deepEqual(header.slice(0, 5), ['Rank', 'Score', 'Band', 'Key', 'Risk']);
  assert.deepEqual([6, 7, 8, 9].map((r) => rk.getRow(r).getCell(4).value), ['R-CRIT', 'R-HIGH', 'R-MIT', 'R-LOW']);
  assert.equal(rk.getRow(10).getCell(4).value, null, 'closed risk not exported');
  assert.equal(rk.getRow(7).getCell(13).value, 'Demo', 'demo risk labelled');
  // Engagements: reported and signals columns, worst first.
  const eng = wb.getWorksheet('Engagements')!;
  assert.equal(eng.getRow(6).getCell(2).value, 'P1');
  assert.equal(eng.getRow(6).getCell(6).value, 'Green');
  assert.equal(eng.getRow(6).getCell(7).value, 'Red');
  assert.equal(eng.getRow(6).getCell(9).value, 'Reported better than signals');
  // Sprint snapshot.
  const sk = wb.getWorksheet('Sprint & Kanban')!;
  assert.equal(sk.getRow(6).getCell(8).value, 20);
  assert.equal(sk.getRow(6).getCell(9).value, 2);
  assert.equal(sk.getRow(6).getCell(12).value, 'Yes');
});

test('Excel: honours the customer filter', async () => {
  const report = buildPortfolio(fixture(), { customerId: 'c1' }, TODAY);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildPortfolioXlsx(report, META));
  const eng = wb.getWorksheet('Engagements')!;
  const codes: unknown[] = [];
  eng.eachRow((row, n) => n > 5 && codes.push(row.getCell(2).value));
  assert.deepEqual(codes, ['P1', 'P2']);
  assert.ok(!wb.worksheets.some((w) => w.name === 'C C2'));
});

test('project workspace only for a selected, loaded project; links resolve safely', () => {
  assert.equal(showProjectNav(null, null), false);
  assert.equal(showProjectNav('p1', null), false, 'selected but not loaded: hidden');
  assert.equal(showProjectNav('p1', 'p2'), false, 'stale workspace of another project: hidden');
  assert.equal(showProjectNav('p1', 'p1'), true);

  const pm = { projectIds: ['p1'], canViewPortfolio: true, isAdmin: false, defaultView: 'overview' as const };
  const viewer = { projectIds: ['p1'], canViewPortfolio: false, isAdmin: false, defaultView: 'overview' as const };
  assert.deepEqual(resolveRoute(parseRoute(projectHash('p1', 'project_sdlc')), pm), { kind: 'project', projectId: 'p1', view: 'project_sdlc' });
  assert.deepEqual(resolveRoute(parseRoute('#/p/p1/not_a_view'), pm), { kind: 'project', projectId: 'p1', view: 'project_overview' });
  const foreign = resolveRoute(parseRoute('#/p/p9/project_risks'), pm);
  assert.equal(foreign.kind, 'workspace');
  assert.equal(foreign.kind === 'workspace' && foreign.view, 'engagement_portfolio');
  assert.ok(foreign.kind === 'workspace' && foreign.notice);
  const missing = resolveRoute(parseRoute('#/project_sdlc'), viewer);
  assert.equal(missing.kind === 'workspace' && missing.view, 'home', 'no portfolio for this role: Home');
  assert.equal(resolveRoute(parseRoute('#/p/'), pm).kind, 'workspace');
  assert.deepEqual(resolveRoute(parseRoute(workspaceHash('engagement_portfolio')), viewer), { kind: 'workspace', view: 'home' });
  assert.deepEqual(resolveRoute(parseRoute('#/w/admin_backlog'), pm), { kind: 'workspace', view: 'overview' });
  assert.deepEqual(resolveRoute(parseRoute('#/w/admin_assessment'), pm), { kind: 'workspace', view: 'overview' }, 'assessment mode page is admin only');
  assert.deepEqual(resolveRoute(parseRoute('#/w/admin_assessment'), { ...pm, isAdmin: true }), { kind: 'workspace', view: 'admin_assessment' });
  assert.deepEqual(resolveRoute(parseRoute(''), pm), { kind: 'workspace', view: 'overview' });
  assert.deepEqual(resolveRoute(parseRoute('#/w/engagement_portfolio'), pm), { kind: 'workspace', view: 'engagement_portfolio' });
});

test('header breadcrumbs give clickable parent links for all project, workspace and nested paths', () => {
  // Every routed workspace and project view has an explicit title
  for (const v of WORKSPACE_VIEWS) {
    assert.ok(WORKSPACE_VIEW_TITLES[v], `missing workspace title for ${v}`);
  }
  for (const v of PROJECT_VIEWS) {
    assert.ok(PROJECT_VIEW_TITLES[v], `missing project title for ${v}`);
  }

  // Project context: Projects -> Customer -> Project Code -> Current Phase View
  const projCrumbs = buildHeaderBreadcrumbs({
    activeProject: { id: 'p1', code: 'PRJ-CSDM-2026', customerId: 'c1', customerName: 'Global Financial Services Corp' },
    projectView: 'project_sdlc',
    workspaceView: 'home',
    landingView: 'engagement_portfolio',
  });
  assert.deepEqual(projCrumbs.map((c) => c.label), ['Projects', 'Global Financial Services Corp', 'PRJ-CSDM-2026', 'SDLC']);
  assert.equal(projCrumbs[0].href, '#/w/customers_projects');
  assert.deepEqual(projCrumbs[0].action, { kind: 'workspace', view: 'customers_projects', customerFilter: 'all' });
  assert.equal(projCrumbs[1].href, '#/w/customers_projects');
  assert.deepEqual(projCrumbs[1].action, { kind: 'workspace', view: 'customers_projects', customerFilter: 'c1' });
  assert.equal(projCrumbs[2].href, '#/p/p1/project_overview');
  assert.deepEqual(projCrumbs[2].action, { kind: 'project', projectId: 'p1', view: 'project_overview' });
  assert.equal(projCrumbs[3].href, undefined);

  // Nested Training Center sub-view: Workspace -> Training Center -> Standards & Frameworks
  const stdCrumbs = buildHeaderBreadcrumbs({
    activeProject: null,
    projectView: 'project_overview',
    workspaceView: 'standards',
    landingView: 'engagement_portfolio',
  });
  assert.deepEqual(stdCrumbs.map((c) => c.label), ['Workspace', 'Training Center', 'Standards & Frameworks']);
  assert.equal(stdCrumbs[0].href, '#/w/engagement_portfolio');
  assert.equal(stdCrumbs[1].href, '#/w/training');
  assert.equal(stdCrumbs[2].href, undefined);

  // Filtered Customers & Projects: Workspace -> Customers & Projects -> Customer Name
  const custCrumbs = buildHeaderBreadcrumbs({
    activeProject: null,
    projectView: 'project_overview',
    workspaceView: 'customers_projects',
    landingView: 'home',
    selectedCustomerFilter: { id: 'c1', name: 'Global Financial Services Corp' },
  });
  assert.deepEqual(custCrumbs.map((c) => c.label), ['Workspace', 'Customers & Projects', 'Global Financial Services Corp']);
  assert.equal(custCrumbs[0].href, '#/w/home');
  assert.equal(custCrumbs[1].href, '#/w/customers_projects');
  assert.deepEqual(custCrumbs[1].action, { kind: 'workspace', view: 'customers_projects', customerFilter: 'all' });
  assert.equal(custCrumbs[2].href, undefined);
});

