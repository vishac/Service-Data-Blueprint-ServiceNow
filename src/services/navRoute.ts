/**
 * Address-bar routes for the workspace and the project workspace.
 *
 *   #/w/<workspace view>               e.g. #/w/engagement_portfolio
 *   #/p/<project id>/<project view>    e.g. #/p/7f…/project_sdlc
 *
 * The project workspace (its 4-phase navigation and its pages) exists only while a project is
 * selected. A link or reload that names a project the user may not see, or a project page with no
 * project, lands on the engagement portfolio (or Home for roles without it) with a notice; it never
 * shows an empty project shell. The session token lives in memory only, so after a reload the user
 * signs in again and is then taken back to the route in the address bar.
 */
import type { ProjectPhaseView, WorkspaceSectionView } from '../types/enterprise';

export const PROJECT_VIEWS: ProjectPhaseView[] = [
  'project_overview',
  'project_timeline',
  'project_sdlc',
  'project_stakeholders',
  'project_kpis',
  'project_cmdb',
  'project_operations',
  'project_topology',
  'project_ire',
  'project_risks',
  'project_ai_advisor',
  'project_maturity',
  'project_action_plan',
  'project_compliance',
  'project_audit',
];

export const WORKSPACE_VIEWS: WorkspaceSectionView[] = [
  'overview',
  'unified_kpis',
  'agent_readiness',
  'operations',
  'regulatory_evidence',
  'fix_work',
  'benchmarks',
  'value_case',
  'engagement_portfolio',
  'home',
  'customers_projects',
  'action_plans',
  'upcoming_activities',
  'pipeline_board',
  'risk_heatmap',
  'visualizer',
  'strategy',
  'training',
  'standards',
  'glossary',
  'governance',
  'bundles',
  'sdb_blueprints',
  'sdb_tasks',
  'servicenow_plugin',
  'admin_users',
  'admin_servicenow',
  'admin_orgs',
  'admin_database',
  'admin_audit',
  'admin_azure',
  'admin_assessment',
  'admin_backlog',
];

export type ParsedRoute =
  | { kind: 'workspace'; view: string }
  | { kind: 'project'; projectId: string; view: string }
  | { kind: 'project_missing'; view: string }
  | { kind: 'none' };

export function parseRoute(hash: string): ParsedRoute {
  const h = (hash || '').replace(/^#/, '');
  if (!h.startsWith('/')) return { kind: 'none' };
  const parts = h.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return '';
    }
  });
  if (parts[0] === 'w' && parts[1]) return { kind: 'workspace', view: parts[1] };
  if (parts[0] === 'p') {
    if (!parts[1]) return { kind: 'project_missing', view: parts[2] || '' };
    return { kind: 'project', projectId: parts[1], view: parts[2] || 'project_overview' };
  }
  // A bare project page name (old bookmark or hand-typed) has no project: treat as missing.
  if ((PROJECT_VIEWS as string[]).includes(parts[0])) return { kind: 'project_missing', view: parts[0] };
  if ((WORKSPACE_VIEWS as string[]).includes(parts[0])) return { kind: 'workspace', view: parts[0] };
  return { kind: 'none' };
}

export function workspaceHash(view: WorkspaceSectionView): string {
  return `#/w/${view}`;
}

export function projectHash(projectId: string, view: ProjectPhaseView): string {
  return `#/p/${encodeURIComponent(projectId)}/${view}`;
}

export interface RouteContext {
  /** Projects the signed-in user can open (from GET /projects). */
  projectIds: string[];
  canViewPortfolio: boolean;
  isAdmin: boolean;
  /** Where to go when the address bar names nothing usable. */
  defaultView: WorkspaceSectionView;
}

export type ResolvedRoute =
  | { kind: 'workspace'; view: WorkspaceSectionView; notice?: string }
  | { kind: 'project'; projectId: string; view: ProjectPhaseView };

/** Where the user lands for a given address. Never returns a project the user cannot open. */
export function resolveRoute(route: ParsedRoute, ctx: RouteContext): ResolvedRoute {
  const landing: WorkspaceSectionView = ctx.canViewPortfolio ? 'engagement_portfolio' : 'home';
  switch (route.kind) {
    case 'project': {
      if (!ctx.projectIds.includes(route.projectId)) {
        return { kind: 'workspace', view: landing, notice: 'That project is not available to you, or no longer exists. Pick a project to open its workspace.' };
      }
      const view = (PROJECT_VIEWS as string[]).includes(route.view) ? (route.view as ProjectPhaseView) : 'project_overview';
      return { kind: 'project', projectId: route.projectId, view };
    }
    case 'project_missing':
      return { kind: 'workspace', view: landing, notice: 'Select a project first: the project workspace opens for one project at a time.' };
    case 'workspace': {
      const v = route.view as WorkspaceSectionView;
      if (!(WORKSPACE_VIEWS as string[]).includes(v)) return { kind: 'workspace', view: ctx.defaultView };
      if (v === 'engagement_portfolio' && !ctx.canViewPortfolio) return { kind: 'workspace', view: 'home' };
      if (v.startsWith('admin_') && !ctx.isAdmin) return { kind: 'workspace', view: ctx.defaultView };
      return { kind: 'workspace', view: v };
    }
    default:
      return { kind: 'workspace', view: ctx.defaultView };
  }
}

/** The project navigation is shown only for a selected project whose workspace has loaded. */
export function showProjectNav(activeProjectId: string | null, workspaceLoadedFor: string | null): boolean {
  return Boolean(activeProjectId) && activeProjectId === workspaceLoadedFor;
}

export const WORKSPACE_VIEW_TITLES: Record<WorkspaceSectionView, string> = {
  overview: 'Executive Assurance',
  unified_kpis: 'Unified KPIs, Formulas & Debate',
  agent_readiness: 'AI-Agent Readiness',
  operations: 'Ops & Change Risk',
  regulatory_evidence: 'Regulatory Evidence',
  fix_work: 'Fix Work & Owners',
  benchmarks: 'Benchmarks & Trend',
  value_case: 'Value & ROI',
  engagement_portfolio: 'Portfolio Overview',
  home: 'Home',
  customers_projects: 'Customers & Projects',
  upcoming_activities: 'Milestones & Activities',
  action_plans: 'All Fix Items',
  pipeline_board: 'Pipeline Board',
  risk_heatmap: 'Risk Heatmap',
  visualizer: 'Topology Visualizer',
  strategy: 'CSDM Maturity',
  governance: 'IRE Rules & Policies',
  bundles: 'CMDB & CSDM Bundles',
  sdb_blueprints: 'Service Data Blueprints & ROI',
  sdb_tasks: 'Data Quality Tasks',
  servicenow_plugin: 'ServiceNow Native Plugin',
  training: 'Training Center',
  standards: 'Standards & Frameworks',
  glossary: 'CSDM & CMDB Glossary',
  admin_users: 'User Management',
  admin_servicenow: 'ServiceNow Setup',
  admin_orgs: 'Organizations & Customers',
  admin_database: 'Data Export & PostgreSQL',
  admin_audit: 'Audit Logs',
  admin_ai_debrief: 'AI Debrief',
  intelligence: 'Architecture AI Review',
  admin_azure: 'Azure & System Settings',
  admin_assessment: 'Assessment Mode',
  admin_backlog: 'Product Backlog',
};

export const PROJECT_VIEW_TITLES: Record<ProjectPhaseView, string> = {
  project_overview: 'Overview',
  project_timeline: 'Timeline & Milestones',
  project_sdlc: 'SDLC',
  project_stakeholders: 'Team & Stakeholders',
  project_kpis: 'Project KPIs & Debate',
  project_cmdb: 'CMDB Command Center',
  project_operations: 'Ops & Change Risk',
  project_topology: 'Topology Map',
  project_ire: 'IRE & Governance',
  project_risks: 'Risks & Blast Radius',
  project_ai_advisor: 'Gap Analysis & AI Advisor',
  project_maturity: 'Target State & Benchmarking',
  project_action_plan: 'Action Plan',
  project_compliance: 'Sign-Off & Compliance',
  project_audit: 'Audit & Evidence',
};

/** Parent workspace view for nested workspace sections so header breadcrumbs always stay clickable. */
export const WORKSPACE_PARENT_VIEW: Partial<Record<WorkspaceSectionView, WorkspaceSectionView>> = {
  standards: 'training',
  glossary: 'training',
  benchmarks: 'overview',
  value_case: 'overview',
  regulatory_evidence: 'overview',
  upcoming_activities: 'engagement_portfolio',
  pipeline_board: 'engagement_portfolio',
  risk_heatmap: 'engagement_portfolio',
  action_plans: 'engagement_portfolio',
  admin_audit: 'admin_database',
  admin_assessment: 'admin_database',
  admin_backlog: 'admin_azure',
};

export type BreadcrumbAction =
  | { kind: 'workspace'; view: WorkspaceSectionView; customerFilter?: string }
  | { kind: 'project'; projectId: string; view: ProjectPhaseView };

export interface BreadcrumbSegment {
  label: string;
  href?: string;
  action?: BreadcrumbAction;
}

export interface BuildBreadcrumbOptions {
  activeProject: {
    id: string;
    code: string;
    customerId: string;
    customerName: string;
  } | null;
  projectView: ProjectPhaseView;
  workspaceView: WorkspaceSectionView;
  landingView: WorkspaceSectionView;
  selectedCustomerFilter?: { id: string; name: string } | null;
}

export function buildHeaderBreadcrumbs(opts: BuildBreadcrumbOptions): BreadcrumbSegment[] {
  if (opts.activeProject) {
    const p = opts.activeProject;
    return [
      {
        label: 'Projects',
        href: workspaceHash('customers_projects'),
        action: { kind: 'workspace', view: 'customers_projects', customerFilter: 'all' },
      },
      {
        label: p.customerName,
        href: workspaceHash('customers_projects'),
        action: { kind: 'workspace', view: 'customers_projects', customerFilter: p.customerId },
      },
      {
        label: p.code,
        href: projectHash(p.id, 'project_overview'),
        action: { kind: 'project', projectId: p.id, view: 'project_overview' },
      },
      {
        label: PROJECT_VIEW_TITLES[opts.projectView] || opts.projectView.replace('project_', '').replace(/_/g, ' '),
      },
    ];
  }

  const crumbs: BreadcrumbSegment[] = [
    {
      label: 'Workspace',
      href: workspaceHash(opts.landingView),
      action: { kind: 'workspace', view: opts.landingView, customerFilter: 'all' },
    },
  ];

  // Walk any declared parent chain (e.g. standards / glossary -> training)
  const parentChain: WorkspaceSectionView[] = [];
  const seen = new Set<WorkspaceSectionView>([opts.workspaceView]);
  let curr = WORKSPACE_PARENT_VIEW[opts.workspaceView];
  while (curr && !seen.has(curr)) {
    seen.add(curr);
    parentChain.unshift(curr);
    curr = WORKSPACE_PARENT_VIEW[curr];
  }
  for (const parentView of parentChain) {
    crumbs.push({
      label: WORKSPACE_VIEW_TITLES[parentView] || parentView.replace(/_/g, ' '),
      href: workspaceHash(parentView),
      action: { kind: 'workspace', view: parentView, customerFilter: 'all' },
    });
  }

  if (opts.workspaceView === 'customers_projects' && opts.selectedCustomerFilter) {
    crumbs.push({
      label: WORKSPACE_VIEW_TITLES.customers_projects,
      href: workspaceHash('customers_projects'),
      action: { kind: 'workspace', view: 'customers_projects', customerFilter: 'all' },
    });
    crumbs.push({
      label: opts.selectedCustomerFilter.name,
    });
    return crumbs;
  }

  crumbs.push({
    label: WORKSPACE_VIEW_TITLES[opts.workspaceView] || opts.workspaceView.replace(/_/g, ' '),
  });
  return crumbs;
}

