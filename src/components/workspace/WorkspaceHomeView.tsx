import React from 'react';
import {
  Building2,
  FolderKanban,
  Users,
  ShieldAlert,
  ArrowRight,
  Database,
  CheckCircle2,
  Clock,
  Sparkles,
  TrendingUp,
  GraduationCap,
} from 'lucide-react';
import {
  EnterpriseUser,
  ROLE_LABELS,
  StoryRecord,
  ActionPlanRecord,
  WorkspaceSectionView,
} from '../../types/enterprise';
import { CustomerWithStats, ProjectSummary } from '../../services/enterpriseApi';
import { ConfigurationItem, PdiConfig } from '../../types/csdm';

interface WorkspaceHomeViewProps {
  currentUser: EnterpriseUser;
  customers: CustomerWithStats[];
  projects: ProjectSummary[];
  stories: StoryRecord[];
  actionPlans: ActionPlanRecord[];
  pendingRequestsCount: number;
  cis: ConfigurationItem[];
  pdiConfig: PdiConfig;
  onOpenProject: (projectId: string) => void;
  onNavigateWorkspace: (view: WorkspaceSectionView) => void;
}

export const WorkspaceHomeView: React.FC<WorkspaceHomeViewProps> = ({
  currentUser,
  customers,
  projects,
  stories,
  actionPlans,
  pendingRequestsCount,
  cis,
  pdiConfig,
  onOpenProject,
  onNavigateWorkspace,
}) => {
  const myStories = stories.filter((s) => s.assigneeId === currentUser.id && s.status !== 'done');
  const openActionPlans = actionPlans.filter((a) => a.status !== 'completed');
  const activeProjects = projects.filter((p) => p.status === 'active' || p.status === 'planning');

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
        {/* Welcome Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--color-border-default)] pb-5">
          <div>
            <p className="text-xs font-semibold text-[var(--color-link)]">
              {ROLE_LABELS[currentUser.role]} · {currentUser.department}
            </p>
            <h1 className="text-2xl lg:text-3xl font-bold text-[var(--color-text-primary)] tracking-tight mt-1">
              Welcome back, {currentUser.fullName}
            </h1>
            <p className="text-sm text-[var(--color-text-secondary)] mt-1">
              CMDB health, CSDM 4→5 readiness and the value case for every client engagement.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateWorkspace('value_case')}
              className="ui-btn-primary px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <TrendingUp className="w-3.5 h-3.5" /> Value &amp; ROI
            </button>
            <button
              type="button"
              onClick={() => onNavigateWorkspace('overview')}
              className="ui-btn-secondary px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap"
            >
              Executive Dashboard
            </button>
            <button
              type="button"
              onClick={() => onNavigateWorkspace('customers_projects')}
              className="ui-btn-secondary px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap"
            >
              Customers &amp; Projects
            </button>
            <button
              type="button"
              onClick={() => onNavigateWorkspace('training')}
              className="ui-btn-secondary px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <GraduationCap className="w-3.5 h-3.5" /> Training
            </button>
          </div>
        </div>

        {/* Key Metrics Strip — 3D Interactive Cards with Hover Lift & Glow */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigateWorkspace('customers_projects')}
            className="ui-interactive rounded-xl p-5 text-left"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-text-secondary)]">
              <span>Customer Organizations</span>
              <Building2 className="w-4 h-4 text-[var(--color-action-primary)]" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-text-primary)] mt-2">
              {customers.length}
            </div>
            <div className="text-xs text-[var(--color-text-secondary)] mt-1">
              {customers.filter((c) => c.status === 'active').length} active ·{' '}
              {customers.filter((c) => c.status === 'onboarding').length} onboarding
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateWorkspace('pipeline_board')}
            className="ui-interactive rounded-xl p-5 text-left"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-text-secondary)]">
              <span>Assigned Delivery Projects</span>
              <FolderKanban className="w-4 h-4 text-[var(--color-action-primary)]" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-text-primary)] mt-2">
              {projects.length}
            </div>
            <div className="text-xs text-[var(--color-text-secondary)] mt-1">
              {stories.filter((s) => s.status === 'done').length} / {stories.length} SDLC stories done
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateWorkspace('overview')}
            className="ui-interactive rounded-xl p-5 text-left"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-text-secondary)]">
              <span>ServiceNow CMDB Telemetry</span>
              <Database className="w-4 h-4 text-[#0a76db] dark:text-[#6fb5f7]" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-text-primary)] mt-2">
              {cis.length.toLocaleString()}
            </div>
            <div className="text-xs text-[var(--color-text-secondary)] mt-1">
              {pdiConfig.connected ? `Connected · ${pdiConfig.version || 'Live PDI'}` : 'Awaiting ServiceNow PDI sync'}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              onNavigateWorkspace(currentUser.role === 'admin' ? 'admin_users' : 'upcoming_activities')
            }
            className="ui-interactive rounded-xl p-5 text-left"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-text-secondary)]">
              <span>
                {currentUser.role === 'admin' ? 'Pending Access Approvals' : 'My Open SDLC Stories'}
              </span>
              {currentUser.role === 'admin' ? (
                <Users className="w-4 h-4 text-[var(--color-action-primary)]" />
              ) : (
                <Clock className="w-4 h-4 text-[var(--color-action-primary)]" />
              )}
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-text-primary)] mt-2">
              {currentUser.role === 'admin' ? pendingRequestsCount : myStories.length}
            </div>
            <div className="text-xs text-[var(--color-text-secondary)] mt-1">
              {currentUser.role === 'admin' ? (
                <span className="text-[var(--color-link)] font-semibold underline underline-offset-2">
                  Review approval queue
                </span>
              ) : (
                `${openActionPlans.length} open remediation actions`
              )}
            </div>
          </button>
        </div>

        {/* Main 2-Column Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Active Projects Directory (2/3) */}
          <div className="lg:col-span-2 ui-surface rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[var(--color-border-default)] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                  Active Customer Projects
                </h2>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Open any project to access its 4-phase delivery sidebar, Charter, Scrum/Kanban board and CMDB workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateWorkspace('customers_projects')}
                className="text-xs font-semibold text-[var(--color-link)] hover:underline whitespace-nowrap"
              >
                View all
              </button>
            </div>

            <div className="p-3 space-y-2.5">
              {activeProjects.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--color-text-secondary)]">
                  No assigned projects yet. Ask a Project Manager or Administrator to assign you to an engagement.
                </div>
              ) : (
                activeProjects.map((proj) => {
                  const pct =
                    proj.storyCount > 0 ? Math.round((proj.completedStoryCount / proj.storyCount) * 100) : 0;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => onOpenProject(proj.id)}
                      className="ui-interactive w-full text-left px-4 py-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-[var(--color-link)]">
                          {proj.code} · {proj.customerName} · {proj.methodology} · Target CSDM {proj.targetCsdmStage}
                        </div>
                        <div className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5 truncate">
                          {proj.name}
                        </div>
                        <div className="text-xs text-[var(--color-text-secondary)] mt-1">
                          {proj.memberCount} members · {proj.completedStoryCount}/{proj.storyCount} stories completed ·{' '}
                          {proj.openRiskCount} open risks
                        </div>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right">
                          <div className="text-xs font-mono tabular-nums font-bold text-[var(--color-text-primary)]">
                            {pct}%
                          </div>
                          <div className="w-24 h-1.5 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-full overflow-hidden mt-1">
                            <div
                              className="h-full bg-[var(--color-action-primary)] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-[var(--color-action-primary)]" />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Action Items & Quick Capabilities */}
          <div className="space-y-6">
            {/* Remediation Action Queue */}
            <div className="ui-surface rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[var(--color-border-default)] flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                  Priority Remediation Actions
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateWorkspace('action_plans')}
                  className="text-xs font-semibold text-[var(--color-link)] hover:underline"
                >
                  Open Plan
                </button>
              </div>
              <div className="divide-y divide-[var(--color-border-default)]">
                {openActionPlans.slice(0, 4).map((ap) => (
                  <div key={ap.id} className="px-5 py-3.5">
                    <div className="text-xs font-semibold text-[var(--color-text-primary)] leading-snug">
                      {ap.title}
                    </div>
                    <div className="text-[11px] text-[var(--color-text-secondary)] mt-1 font-mono">
                      {ap.category} · {ap.csdmTableRef} · Due {ap.dueDate}
                    </div>
                  </div>
                ))}
                {openActionPlans.length === 0 && (
                  <div className="p-5 text-xs text-[var(--color-text-secondary)] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)]" />
                    <span>All remediation actions are completed.</span>
                  </div>
                )}
              </div>
            </div>

            {/* Platform Governance Shortcuts */}
            <div className="ui-surface rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Enterprise Shortcuts
              </h2>
              <button
                type="button"
                onClick={() => onNavigateWorkspace('unified_kpis')}
                className="ui-interactive w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)]"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--color-action-primary)]" />
                  <span>Unified KPIs, Formulas &amp; Big-4 Debate</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
              </button>

              {currentUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => onNavigateWorkspace('admin_database')}
                  className="ui-interactive w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)]"
                >
                  <span className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-[var(--color-action-primary)]" />
                    <span>Export Azure PostgreSQL 16 Schema &amp; SQL</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigateWorkspace('risk_heatmap')}
                className="ui-interactive w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)]"
              >
                <span className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[var(--color-warning-text)]" />
                  <span>Portfolio Risk Heatmap</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
