import React, { useState } from 'react';
import {
  Briefcase,
  Home,
  Building2,
  CalendarClock,
  ClipboardCheck,
  LayoutGrid,
  BarChart3,
  Award,
  FileText,
  Shield,
  Users,
  Database,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  ArrowLeft,
  ListChecks,
  MessageSquare,
  Layers,
  Server,
  AlertTriangle,
  Compass,
  GitBranch,
  FileCheck2,
  History,
  Check,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  GraduationCap,
  ShieldCheck,
  Bot,
  LineChart,
  Wrench,
  Download,
  CheckSquare,
} from 'lucide-react';
import {
  EnterpriseUser,
  ProjectPhaseView,
  ProjectRecord,
  ROLE_LABELS,
  ROLE_PERMISSIONS_MATRIX,
  WorkspaceSectionView,
} from '../../types/enterprise';
import { PRODUCT_NAME } from '../../config/brand';
import { AppLogo } from '../ui/AppBrand';

interface EnterpriseSidebarProps {
  currentUser: EnterpriseUser;
  activeProject: (ProjectRecord & { customerName?: string }) | null;
  projects?: (ProjectRecord & { customerName?: string })[];
  workspaceView: WorkspaceSectionView;
  projectView: ProjectPhaseView;
  pendingRequestCount: number;
  projectPhaseProgress?: {
    phase1: string;
    phase2: string;
    phase3Complete: boolean;
    phase4Complete: boolean;
  };
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSelectWorkspaceView: (view: WorkspaceSectionView) => void;
  onSelectProjectView: (view: ProjectPhaseView) => void;
  onOpenProject?: (projectId: string) => void;
  onExitProject: () => void;
}

export const EnterpriseSidebar: React.FC<EnterpriseSidebarProps> = ({
  currentUser,
  activeProject,
  projects = [],
  workspaceView,
  projectView,
  pendingRequestCount,
  projectPhaseProgress,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  onSelectWorkspaceView,
  onSelectProjectView,
  onOpenProject,
  onExitProject,
}) => {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    assurance: true,
    work: true,
    // Engagement and operational tools
    consultant: true,
    library: true,
    admin: true,
    phase1: true,
    phase2: true,
    phase3: true,
    phase4: true,
  });

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isAdmin = currentUser.role === 'admin';
  const canViewPortfolio = Boolean(ROLE_PERMISSIONS_MATRIX[currentUser.role]?.canViewPortfolio);

  const handleSelectWorkspace = (view: WorkspaceSectionView) => {
    onSelectWorkspaceView(view);
    onCloseMobile?.();
  };

  const handleSelectProject = (view: ProjectPhaseView) => {
    onSelectProjectView(view);
    onCloseMobile?.();
  };

  const handleExitProject = () => {
    onExitProject();
    onCloseMobile?.();
  };

  const navItemClass = (active: boolean, isCollapsed: boolean) =>
    `group relative w-full flex items-center ${
      isCollapsed ? 'flex-col justify-center gap-1 px-1 py-2' : 'justify-between gap-2.5 px-3 py-2'
    } rounded-xl text-[13px] transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)] ${
      active
        ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] font-semibold shadow-sm'
        : 'text-[var(--color-sidebar-muted)] hover:bg-white/10 hover:text-[var(--color-sidebar-text)] font-medium'
    }`;

  const renderNavContent = (isCollapsed: boolean) => {
    // =====================================================
    // MODE B: PROJECT-CONTEXT 4-PHASE SIDEBAR
    // =====================================================
    if (activeProject) {
      const p1 = projectPhaseProgress?.phase1 || '4';
      const p2 = projectPhaseProgress?.phase2 || '2/4';
      const p3Done = projectPhaseProgress?.phase3Complete ?? false;
      const p4Done = projectPhaseProgress?.phase4Complete ?? false;

      const projectGroups: {
        key: string;
        num: string;
        title: string;
        badge?: React.ReactNode;
        items: { id: ProjectPhaseView; label: string; shortLabel: string; icon: React.ReactNode }[];
      }[] = [
        {
          key: 'phase1',
          num: '1',
          title: 'PROJECT SETUP',
          badge: (
            <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-white/10 text-[var(--color-sidebar-muted)]">
              {p1}
            </span>
          ),
          items: [
            { id: 'project_overview', label: 'Overview & Charter', shortLabel: 'Overview', icon: <LayoutGrid className="w-4 h-4 shrink-0" /> },
            { id: 'project_timeline', label: 'Planning & Timeline', shortLabel: 'Timeline', icon: <CalendarClock className="w-4 h-4 shrink-0" /> },
            { id: 'project_sdlc', label: 'Scrum, Kanban & Stories', shortLabel: 'SDLC', icon: <ListChecks className="w-4 h-4 shrink-0" /> },
            { id: 'project_stakeholders', label: 'Stakeholders & Team RBAC', shortLabel: 'Team', icon: <MessageSquare className="w-4 h-4 shrink-0" /> },
          ],
        },
        {
          key: 'phase2',
          num: '2',
          title: 'CMDB & RISK ANALYSIS',
          badge: (
            <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-white/10 text-[var(--color-sidebar-muted)]">
              {p2}
            </span>
          ),
          items: [
            { id: 'project_kpis', label: 'Project KPIs & Workflows', shortLabel: 'KPIs', icon: <LineChart className="w-4 h-4 shrink-0" /> },
            { id: 'project_cmdb', label: 'CMDB Command Center', shortLabel: 'CMDB', icon: <Server className="w-4 h-4 shrink-0" /> },
            { id: 'project_operations', label: 'Ops & Change Risk', shortLabel: 'Ops Risk', icon: <Wrench className="w-4 h-4 shrink-0" /> },
            { id: 'project_topology', label: 'CSDM & Dependency Map', shortLabel: 'Map', icon: <Layers className="w-4 h-4 shrink-0" /> },
            { id: 'project_ire', label: 'IRE & Governance Hub', shortLabel: 'IRE', icon: <Shield className="w-4 h-4 shrink-0" /> },
            { id: 'project_risks', label: 'Risk Register & Impact', shortLabel: 'Risks', icon: <AlertTriangle className="w-4 h-4 shrink-0" /> },
          ],
        },
        {
          key: 'phase3',
          num: '3',
          title: 'PLANNING & IMPROVE',
          badge: (
            <span className="w-5 h-5 rounded-full bg-white/15 text-[var(--color-sidebar-accent)] flex items-center justify-center">
              <Check className="w-3 h-3" />
            </span>
          ),
          items: [
            { id: 'project_ai_advisor', label: 'AI-Agent Readiness Gate', shortLabel: 'AI Gate', icon: <GitBranch className="w-4 h-4 shrink-0" /> },
            { id: 'project_maturity', label: 'Target State & Maturity', shortLabel: 'Maturity', icon: <Compass className="w-4 h-4 shrink-0" /> },
            { id: 'project_action_plan', label: 'Action Plan & Roadmap', shortLabel: 'Actions', icon: <ClipboardCheck className="w-4 h-4 shrink-0" /> },
          ],
        },
        {
          key: 'phase4',
          num: '4',
          title: 'COMPLIANCE & SIGN-OFF',
          badge:
            p4Done || p3Done ? (
              <span className="w-5 h-5 rounded-full bg-white/15 text-[var(--color-sidebar-accent)] flex items-center justify-center">
                <Check className="w-3 h-3" />
              </span>
            ) : null,
          items: [
            { id: 'project_compliance', label: 'Compliance & Sign-Off', shortLabel: 'Comply', icon: <FileCheck2 className="w-4 h-4 shrink-0" /> },
            { id: 'project_audit', label: 'Audit & Evidence', shortLabel: 'Audit', icon: <History className="w-4 h-4 shrink-0" /> },
          ],
        },
      ];

      return (
        <>
          {/* Brand + Back to Workspace & Active Project Context */}
          <div className="p-3 border-b border-white/15 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2 px-1">
              {!isCollapsed ? (
                <AppLogo variant="dark" height={24} />
              ) : (
                <div className="w-full flex justify-center">
                  <span
                    className="w-8 h-8 rounded-lg bg-white/10 text-[var(--color-sidebar-accent)] font-extrabold text-sm flex items-center justify-center"
                    title={PRODUCT_NAME}
                  >
                    CC
                  </span>
                </div>
              )}
              {onToggleCollapse && !isCollapsed && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-label="Collapse navigation sidebar"
                  title="Collapse sidebar"
                  className="hidden lg:inline-flex p-1.5 rounded-lg text-[var(--color-sidebar-muted)] hover:text-white hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              )}
              {onCloseMobile && (
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Close navigation menu"
                  className="lg:hidden p-1.5 rounded-lg text-[var(--color-sidebar-muted)] hover:text-white hover:bg-white/10 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {onToggleCollapse && isCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Expand navigation sidebar"
                title="Expand sidebar"
                className="hidden lg:flex w-full justify-center p-1.5 rounded-lg text-[var(--color-sidebar-muted)] hover:text-white hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleExitProject}
              title="Back to Workspace"
              className={`w-full flex items-center ${
                isCollapsed ? 'flex-col justify-center gap-0.5 px-1' : 'gap-2 px-2.5'
              } py-1.5 rounded-lg text-xs font-semibold text-[var(--color-sidebar-accent)] hover:text-white hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]`}
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              {isCollapsed ? (
                <span className="text-[10px] leading-tight">Back</span>
              ) : (
                <span>Back to Workspace</span>
              )}
            </button>

            {!isCollapsed && projects.length > 0 && onOpenProject && (
              <div className="pt-0.5">
                <label className="sr-only" htmlFor="project-mode-switcher">
                  Switch active project or return to workspace
                </label>
                <select
                  id="project-mode-switcher"
                  value={activeProject.id}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__workspace__') {
                      handleExitProject();
                    } else {
                      onOpenProject(val);
                      onCloseMobile?.();
                    }
                  }}
                  className="w-full rounded-lg bg-[var(--color-sidebar-surface)] border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-[var(--color-sidebar-accent)]"
                >
                  <option value="__workspace__">Global Workspace</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isCollapsed && (
              <div className="px-2 pt-0.5">
                <div className="text-[11px] font-mono text-[var(--color-sidebar-muted)]/85 truncate">
                  {activeProject.code} · {activeProject.customerName || 'Customer'}
                </div>
                <div className="text-xs font-bold text-white leading-snug mt-0.5 line-clamp-2">
                  {activeProject.name}
                </div>
              </div>
            )}
          </div>

          {/* 4-Phase Numbered Lifecycle */}
          <nav aria-label="Project lifecycle navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3">
            {projectGroups.map((group) => (
              <div key={group.key}>
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={openGroups[group.key]}
                    className="w-full flex items-center justify-between px-2 py-2 rounded-lg bg-[var(--color-sidebar-surface)] hover:bg-[var(--color-sidebar-hover)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-[var(--color-sidebar-accent)] text-[var(--color-sidebar-bg)] text-xs font-extrabold flex items-center justify-center shrink-0">
                        {group.num}
                      </span>
                      <span className="text-xs font-bold tracking-wide text-white truncate">
                        {group.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {group.badge}
                      {openGroups[group.key] ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--color-sidebar-accent)]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--color-sidebar-accent)]" />
                      )}
                    </div>
                  </button>
                ) : (
                  <div className="h-px bg-white/15 my-2" />
                )}

                {(isCollapsed || openGroups[group.key]) && (
                  <div className={`mt-1.5 space-y-1 ${isCollapsed ? '' : 'pl-1'}`}>
                    {group.items.map((item) => {
                      const active = projectView === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => handleSelectProject(item.id)}
                          className={navItemClass(active, isCollapsed)}
                        >
                          {isCollapsed ? (
                            <>
                              <span className={active ? 'text-[var(--color-action-primary)]' : 'text-[var(--color-sidebar-muted)]'}>{item.icon}</span>
                              <span className="text-[10px] leading-tight font-medium truncate max-w-full">
                                {item.shortLabel}
                              </span>
                            </>
                          ) : (
                            <span className="flex items-center gap-2.5 truncate">
                              <span className={active ? 'text-[var(--color-action-primary)]' : 'text-[var(--color-sidebar-muted)]'}>{item.icon}</span>
                              <span className="truncate">{item.label}</span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </nav>
        </>
      );
    }

    // =====================================================
    // MODE A: STREAMLINED WORKSPACE SIDEBAR
    // =====================================================
    const workspaceGroups: {
      key: string;
      title: string;
      icon: React.ReactNode;
      badge?: React.ReactNode;
      visible?: boolean;
      items: {
        id: WorkspaceSectionView;
        matchIds?: WorkspaceSectionView[];
        label: string;
        shortLabel: string;
        icon: React.ReactNode;
        count?: number;
        visible?: boolean;
      }[];
    }[] = [
      {
        key: 'work',
        title: 'WORKSPACE',
        icon: <Briefcase className="w-4 h-4 text-[var(--color-sidebar-accent)]" />,
        items: [
          { id: 'home', label: 'Home', shortLabel: 'Home', icon: <Home className="w-4 h-4 shrink-0" /> },
          {
            id: 'engagement_portfolio',
            matchIds: ['engagement_portfolio', 'upcoming_activities', 'pipeline_board', 'risk_heatmap', 'action_plans'],
            label: 'Portfolio & Delivery',
            shortLabel: 'Portfolio',
            icon: <LayoutGrid className="w-4 h-4 shrink-0" />,
            visible: canViewPortfolio,
          },
          {
            id: 'customers_projects',
            matchIds: ['customers_projects', 'admin_orgs'],
            label: 'Customers & Projects',
            shortLabel: 'Projects',
            icon: <Building2 className="w-4 h-4 shrink-0" />,
          },
        ],
      },
      {
        key: 'assurance',
        title: 'ASSURANCE',
        icon: <ShieldCheck className="w-4 h-4 text-[var(--color-sidebar-accent)]" />,
        items: [
          {
            id: 'overview',
            matchIds: ['overview', 'benchmarks', 'value_case', 'regulatory_evidence'],
            label: 'Executive Assurance',
            shortLabel: 'Assure',
            icon: <BarChart3 className="w-4 h-4 shrink-0" />,
          },
          { id: 'unified_kpis', label: 'KPIs & Debate', shortLabel: 'KPIs', icon: <LineChart className="w-4 h-4 shrink-0" /> },
          { id: 'agent_readiness', label: 'AI-Agent Readiness', shortLabel: 'AI Ready', icon: <Bot className="w-4 h-4 shrink-0" /> },
          { id: 'operations', label: 'Ops & Change Risk', shortLabel: 'Ops Risk', icon: <Wrench className="w-4 h-4 shrink-0" /> },
          { id: 'fix_work', label: 'Fix Work & Owners', shortLabel: 'Fix Work', icon: <ClipboardCheck className="w-4 h-4 shrink-0" /> },
        ],
      },
      {
        key: 'consultant',
        title: 'TOOLS & LEARNING',
        icon: <Wrench className="w-4 h-4 text-[var(--color-sidebar-accent)]" />,
        items: [
          { id: 'bundles', label: 'CMDB & CSDM Bundles', shortLabel: 'Bundles', icon: <Layers className="w-4 h-4 shrink-0" /> },
          { id: 'sdb_blueprints', label: 'Service Data Blueprints', shortLabel: 'Blueprints', icon: <FileCheck2 className="w-4 h-4 shrink-0" /> },
          { id: 'sdb_tasks', label: 'Data Quality Tasks', shortLabel: 'DQ Tasks', icon: <CheckSquare className="w-4 h-4 shrink-0" /> },
          { id: 'servicenow_plugin', label: 'ServiceNow Native Plugin', shortLabel: 'SN Plugin', icon: <Download className="w-4 h-4 shrink-0" /> },
          { id: 'visualizer', label: 'Topology Visualizer', shortLabel: 'Topology', icon: <Network className="w-4 h-4 shrink-0" /> },
          { id: 'strategy', label: 'CSDM Maturity', shortLabel: 'Maturity', icon: <Award className="w-4 h-4 shrink-0" /> },
          { id: 'governance', label: 'IRE Rules & Policies', shortLabel: 'IRE Rules', icon: <FileText className="w-4 h-4 shrink-0" /> },
          {
            id: 'training',
            matchIds: ['training', 'standards', 'glossary'],
            label: 'Training Center',
            shortLabel: 'Training',
            icon: <GraduationCap className="w-4 h-4 shrink-0" />,
          },
        ],
      },
      {
        key: 'admin',
        title: 'ADMIN',
        visible: isAdmin,
        icon: <Shield className="w-4 h-4 text-[var(--color-sidebar-accent)]" />,
        badge:
          pendingRequestCount > 0 ? (
            <span className="text-[11px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded-md bg-[var(--color-sidebar-accent)] text-[var(--color-sidebar-bg)]">
              {pendingRequestCount}
            </span>
          ) : null,
        items: [
          {
            id: 'admin_servicenow',
            label: 'ServiceNow Setup',
            shortLabel: 'ServiceNow',
            icon: <Server className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'admin_users',
            label: 'Users & Access',
            shortLabel: 'Users',
            icon: <Users className="w-4 h-4 shrink-0" />,
            count: pendingRequestCount > 0 ? pendingRequestCount : undefined,
          },
          {
            id: 'admin_database',
            matchIds: ['admin_database', 'admin_audit', 'admin_assessment'],
            label: 'Data, Audit & Mode',
            shortLabel: 'Data',
            icon: <Database className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'admin_azure',
            matchIds: ['admin_azure', 'admin_backlog'],
            label: 'System & Backlog',
            shortLabel: 'System',
            icon: <SlidersHorizontal className="w-4 h-4 shrink-0" />,
          },
        ],
      },
    ];

    return (
      <>
        {/* Brand Header (Top-Left White Logo on Dark Green) */}
        <div className="h-14 px-3.5 border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
          {!isCollapsed ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <AppLogo variant="dark" height={24} />
            </div>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Expand sidebar"
              aria-label="Expand navigation sidebar"
              className="w-full flex justify-center p-1.5 rounded-lg text-[var(--color-sidebar-accent)] hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          {!isCollapsed && onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse navigation sidebar"
              title="Collapse sidebar"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-[var(--color-sidebar-muted)] hover:text-white hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="lg:hidden p-1.5 rounded-lg text-[var(--color-sidebar-muted)] hover:text-white hover:bg-white/10 transition"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Workspace / Project Quick Switcher */}
        {!isCollapsed && projects.length > 0 && onOpenProject && (
          <div className="px-2.5 pt-2.5 shrink-0">
            <label className="sr-only" htmlFor="workspace-project-switcher">
              Switch workspace or open a project
            </label>
            <select
              id="workspace-project-switcher"
              value="__workspace__"
              onChange={(e) => {
                const val = e.target.value;
                if (val !== '__workspace__') {
                  onOpenProject(val);
                  onCloseMobile?.();
                }
              }}
              className="w-full rounded-lg bg-[var(--color-sidebar-surface)] border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-[var(--color-sidebar-accent)]"
            >
              <option value="__workspace__">Global Workspace ({projects.length} projects)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  Project: {p.code} · {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Grouped Navigation Sections */}
        <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3">
          {workspaceGroups
            .filter((g) => g.visible !== false)
            .map((group) => (
              <div key={group.key}>
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={openGroups[group.key]}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--color-sidebar-surface)] hover:bg-[var(--color-sidebar-hover)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sidebar-accent)]"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-bold tracking-wider text-white">
                      {group.icon}
                      <span>{group.title}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {group.badge}
                      {openGroups[group.key] ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--color-sidebar-accent)]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--color-sidebar-accent)]" />
                      )}
                    </div>
                  </button>
                ) : (
                  <div className="h-px bg-white/15 my-2" />
                )}

                {(isCollapsed || openGroups[group.key]) && (
                  <div className={`mt-1.5 space-y-1 ${isCollapsed ? '' : 'pl-1'}`}>
                    {group.items.filter((item) => item.visible !== false).map((item) => {
                      const active = item.matchIds
                        ? item.matchIds.includes(workspaceView)
                        : workspaceView === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => handleSelectWorkspace(item.id)}
                          className={navItemClass(active, isCollapsed)}
                        >
                          {isCollapsed ? (
                            <>
                              <span className={active ? 'text-[var(--color-action-primary)]' : 'text-[var(--color-sidebar-muted)]'}>{item.icon}</span>
                              <span className="text-[10px] leading-tight font-medium truncate max-w-full">
                                {item.shortLabel}
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="flex items-center gap-2.5 truncate">
                                <span className={active ? 'text-[var(--color-action-primary)]' : 'text-[var(--color-sidebar-muted)]'}>{item.icon}</span>
                                <span className="truncate">{item.label}</span>
                              </span>
                              {item.count !== undefined && (
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded-md ${
                                    active
                                      ? 'bg-[var(--color-sidebar-bg)] text-[var(--color-sidebar-accent)]'
                                      : 'bg-[var(--color-sidebar-accent)] text-[var(--color-sidebar-bg)]'
                                  }`}
                                >
                                  {item.count}
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
        </nav>
      </>
    );
  };

  const sidebarBody = (
    <aside
      className={`${
        collapsed ? 'w-[78px]' : 'w-[264px]'
      } shrink-0 bg-[var(--color-sidebar-bg)] text-white border-r border-white/10 flex flex-col h-full select-none overflow-hidden transition-[width] duration-200`}
    >
      {renderNavContent(collapsed)}

      {/* Bottom Authenticated User Summary */}
      <div className="p-3 border-t border-white/15 text-[11px] text-[var(--color-sidebar-muted)]/85 shrink-0">
        {collapsed ? (
          <div
            className="w-9 h-9 mx-auto rounded-lg bg-white/10 text-white font-bold flex items-center justify-center text-xs"
            title={`${currentUser.fullName} — ${ROLE_LABELS[currentUser.role]}`}
          >
            {currentUser.fullName
              .split(' ')
              .map((p) => p[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()}
          </div>
        ) : (
          <>
            <div className="font-semibold text-white truncate">{currentUser.fullName}</div>
            <div className="truncate text-[var(--color-sidebar-muted)]/80">
              {ROLE_LABELS[currentUser.role]}
            </div>
          </>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop Static Sidebar */}
      <div className="hidden lg:flex h-full shrink-0">{sidebarBody}</div>

      {/* Compact / Mobile Slide-Over Drawer (always expanded so all names and sections are visible) */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-[264px] max-w-[85vw] shadow-2xl">
            <aside className="w-full bg-[var(--color-sidebar-bg)] text-white border-r border-white/10 flex flex-col h-full select-none overflow-hidden">
              {renderNavContent(false)}
              <div className="p-3 border-t border-white/15 text-[11px] text-[var(--color-sidebar-muted)]/85 shrink-0">
                <div className="font-semibold text-white truncate">{currentUser.fullName}</div>
                <div className="truncate text-[var(--color-sidebar-muted)]/80">
                  {ROLE_LABELS[currentUser.role]}
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}
    </>
  );
};
