import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Eye } from 'lucide-react';
import {
  ConfigurationItem,
  CiRelationship,
  CsdmDomain,
  UserRole,
  HistoricalEvent,
  PdiConfig,
  DeDuplicationTask,
  DataManagerPolicy,
  HealthIssueItem,
  PdiExecutionMode,
  PdiModeBenchmarkMetrics,
  PdiOperationalData,
  PdiScanSummary,
  ZeroCopySnapshotResponse,
} from './types/csdm';
import {
  ActionPlanRecord,
  CustomerScenarioRecord,
  CustomerTableExceptionRecord,
  EnterpriseRole,
  EnterpriseUser,
  ImpersonatorInfo,
  ProjectPhaseView,
  ProjectRiskRecord,
  ROLE_LABELS,
  ROLE_PERMISSIONS_MATRIX,
  StoryRecord,
  WorkspaceSectionView,
} from './types/enterprise';
import { INITIAL_PDI_CONFIG } from './data/cmdbGovernanceData';
import { wsClient } from './services/websocket';
import {
  autoConnectServiceNowPdi,
  testServiceNowPdiConnection,
  fetchCis,
  fetchRelationships,
  fetchHistory,
  fetchPdiStatus,
  fetchGovernanceState,
  scanServiceNowPdi,
  runZeroCopyQuery,
  PdiSyncResponse,
} from './services/api';
import {
  CustomerWithStats,
  ProjectSummary,
  ProjectWorkspaceData,
  fetchAccessRequests,
  fetchAllActionPlans,
  fetchAllRisks,
  fetchAllStories,
  fetchCustomerScenarios,
  fetchCustomers,
  fetchProjectWorkspace,
  fetchProjects,
  fetchTableExceptions,
  fetchUsersDirectory,
  logoutSession,
  fetchEntraLogoutUrl,
  onSessionEnded,
  getAuthToken,
  setAuthToken,
  fetchCiOverrides,
  impersonateUser,
  stopImpersonating,
} from './services/enterpriseApi';
import {
  cancelProjectScanJobApi,
  enqueueProjectScanJob,
  fetchProjectInstanceScope,
  fetchProjectScanJob,
  fetchProjectScopedTopology,
  fetchRegisteredInstances,
  scanRegisteredInstance,
  testRegisteredInstance,
  type SafeServiceNowInstance,
} from './services/platformApi';
import type { ProjectInstanceScopeRecord, ScanJobRecord } from './types/platform';

import { LoginPortal } from './components/auth/LoginPortal';
import { DemoModeBanner } from './components/auth/DemoModeBanner';
import { SessionKeeper } from './components/auth/SessionKeeper';
import { EnterpriseSidebar } from './components/layout/EnterpriseSidebar';
import { WorkspaceHeader } from './components/layout/WorkspaceHeader';
import { ThemeSwitcher } from './components/ui/AppBrand';
import { WorkspaceHomeView } from './components/workspace/WorkspaceHomeView';
import { CustomersProjectsView } from './components/customers/CustomersProjectsView';
import { flushAllAutosaves } from './services/autosave';
import { ProjectSetupViews } from './components/project/ProjectSetupViews';
import { SdlcAgileBoard } from './components/project/SdlcAgileBoard';
import { AdminPlatformHub } from './components/admin/AdminPlatformHub';
import { DeliveryHub } from './components/engagements/DeliveryHub';
import { AssuranceHub } from './components/assurance/AssuranceHub';
import {
  buildHeaderBreadcrumbs,
  parseRoute,
  projectHash,
  resolveRoute,
  showProjectNav,
  workspaceHash,
  type BreadcrumbAction,
  type ParsedRoute,
} from './services/navRoute';

import { CmdbCommandCenter } from './components/dashboard/CmdbCommandCenter';
import { UnifiedKpiDashboard } from './components/dashboard/UnifiedKpiDashboard';
import { OperationsCommandView } from './components/operations/OperationsCommandView';
import type { DrillTarget } from './services/executiveInsights';
import { CsdmDomainFilter } from './components/ui/CsdmDomainFilter';
import { CleanCsdmCanvas } from './components/canvas/CleanCsdmCanvas';
import { CsdmMaturityDashboard } from './components/strategy/CsdmMaturityDashboard';
import { BundleLatticeDashboard } from './components/dashboard/BundleLatticeDashboard';
import { IreGovernanceHub } from './components/governance/IreGovernanceHub';
import { NodeInspectorDrawer } from './components/ui/NodeInspectorDrawer';
import { TimelineScrubber } from './components/ui/TimelineScrubber';
import { BlastRadiusModal } from './components/ui/BlastRadiusModal';
import { ApiDocModal } from './components/ui/ApiDocModal';
import { ExportModal } from './components/ui/ExportModal';
import { ServiceNowPdiModal } from './components/pdi/ServiceNowPdiModal';
import { InfrastructureToAppGraph } from './components/canvas/InfrastructureToAppGraph';
import { TrainingCenterView } from './components/training/TrainingCenterView';
import { AgentReadinessView, FixWorkView } from './components/assurance/AssuranceViews';
import { CiIntelChatbot } from './components/intelligence/CiIntelChatbot';
import { SdbBlueprintHub } from './components/sdb/SdbBlueprintHub';
import { SdbDataQualityWorkspace } from './components/sdb/SdbDataQualityWorkspace';
import { ServiceNowPluginExporter } from './components/sdb/ServiceNowPluginExporter';
import {
  getAvailableBusinessApps,
  getSupportingInfrastructureCis,
} from './services/graphHelpers';
import { useViewportFit } from './services/viewportFit';

const EMPTY_OPERATIONAL_DATA: PdiOperationalData = {
  incidents: [],
  changes: [],
  problems: [],
  alerts: [],
  discoveryStatuses: [],
  assets: [],
  softwareInstalls: [],
  licenses: [],
  relTypes: [],
  knowledgeArticles: [],
  locations: [],
  subscribers: [],
};

function mapEnterpriseRoleToLegacyRole(role: EnterpriseRole): UserRole {
  if (role === 'admin') return 'enterprise_architect';
  if (role === 'cmdb_consultant') return 'sre_operations';
  if (role === 'project_manager') return 'service_owner';
  return 'viewer';
}

export default function App() {
  // Enterprise Authentication Session (Bearer token held strictly in memory)
  const [currentUser, setCurrentUser] = useState<EnterpriseUser | null>(null);
  const [impersonatedBy, setImpersonatedBy] = useState<ImpersonatorInfo | null>(null);
  const [impersonationBusy, setImpersonationBusy] = useState(false);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  // Sliding 8-hour session (SessionKeeper renews it while the user is active): when the server
  // refuses the session, drop back to the sign-in page with an explanation.
  useEffect(() => {
    onSessionEnded((message) => {
      setCurrentUser(null);
      setImpersonatedBy(null);
      setLoginNotice(message);
    });
    return () => onSessionEnded(null);
  }, []);

  // Enterprise Workspace State
  const [customers, setCustomers] = useState<CustomerWithStats[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [usersDirectory, setUsersDirectory] = useState<EnterpriseUser[]>([]);
  const [allStories, setAllStories] = useState<StoryRecord[]>([]);
  const [allRisks, setAllRisks] = useState<ProjectRiskRecord[]>([]);
  const [allActionPlans, setAllActionPlans] = useState<ActionPlanRecord[]>([]);
  const [tableExceptions, setTableExceptions] = useState<CustomerTableExceptionRecord[]>([]);
  const [scenarios, setScenarios] = useState<CustomerScenarioRecord[]>([]);
  const [pendingRequestCount, setPendingRequestCount] = useState<number>(0);

  // Navigation State (Global Workspace vs. Project 4-Phase Context)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceSectionView>('home');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeProjectWorkspace, setActiveProjectWorkspace] = useState<ProjectWorkspaceData | null>(null);
  const [projectView, setProjectView] = useState<ProjectPhaseView>('project_overview');
  // Executive Dashboard opens on the business view; "Operator detail" shows the technical command center.
  const [overviewMode, setOverviewMode] = useState<'executive' | 'operator'>('executive');
  const [customersInitialTab, setCustomersInitialTab] = useState<'projects' | 'scenarios'>('projects');
  const [customersCustomerFilter, setCustomersCustomerFilter] = useState<string>('all');

  // Authoritative ServiceNow CMDB State
  const [rawCis, setCis] = useState<ConfigurationItem[]>([]);
  // CI inspector edits saved for the open project's customer, shown over the CI data.
  const [ciOverrides, setCiOverrides] = useState<Record<string, Partial<Pick<ConfigurationItem, 'owner' | 'criticality'>>>>({});
  const cis = useMemo(
    () =>
      Object.keys(ciOverrides).length === 0
        ? rawCis
        : rawCis.map((c) => (ciOverrides[c.id] ? { ...c, ...ciOverrides[c.id] } : c)),
    [rawCis, ciOverrides],
  );
  useEffect(() => {
    if (!activeProjectId) {
      setCiOverrides({});
      return;
    }
    let cancelled = false;
    fetchCiOverrides(activeProjectId)
      .then((r) => {
        if (cancelled) return;
        const map: Record<string, Partial<Pick<ConfigurationItem, 'owner' | 'criticality'>>> = {};
        for (const o of r.data) {
          map[o.ciId] = {
            ...(o.owner !== undefined ? { owner: o.owner } : {}),
            ...(o.criticality ? { criticality: o.criticality } : {}),
          };
        }
        setCiOverrides(map);
      })
      .catch(() => !cancelled && setCiOverrides({}));
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);
  const [relationships, setRelationships] = useState<CiRelationship[]>([]);
  const [events, setEvents] = useState<HistoricalEvent[]>([]);
  const [pdiConfig, setPdiConfig] = useState<PdiConfig>(INITIAL_PDI_CONFIG);
  const [dedupTasks, setDedupTasks] = useState<DeDuplicationTask[]>([]);
  const [dataPolicies, setDataPolicies] = useState<DataManagerPolicy[]>([]);
  const [healthIssues, setHealthIssues] = useState<HealthIssueItem[]>([]);
  const [operationalData, setOperationalData] = useState<PdiOperationalData>(EMPTY_OPERATIONAL_DATA);

  // PDI Connection & Scan state (Option 1: Scan PDI vs Option 2: Stateless Zero-Copy)
  const [connectingPdi, setConnectingPdi] = useState(false);
  const [scanningPdi, setScanningPdi] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanSummary, setScanSummary] = useState<PdiScanSummary | null>(null);
  const [telemetryMode, setTelemetryMode] = useState<PdiExecutionMode>('stateless_zero_copy');
  const [scanBenchmark, setScanBenchmark] = useState<PdiModeBenchmarkMetrics | null>(null);
  const [zeroCopySnapshot, setZeroCopySnapshot] = useState<ZeroCopySnapshotResponse | null>(null);
  const [runningZeroCopy, setRunningZeroCopy] = useState(false);
  const [runningBenchmark, setRunningBenchmark] = useState(false);

  // Per-Project & Workspace Isolated ServiceNow Scope, Topology Cache & Async Scan Job Queue
  const [workspaceInstances, setWorkspaceInstances] = useState<SafeServiceNowInstance[]>([]);
  const [projectScope, setProjectScope] = useState<ProjectInstanceScopeRecord | null>(null);
  const [projectInstances, setProjectInstances] = useState<SafeServiceNowInstance[]>([]);
  const [activeScanJob, setActiveScanJob] = useState<ScanJobRecord | null>(null);
  const [projectScopedTopology, setProjectScopedTopology] = useState<{
    cis: ConfigurationItem[];
    relationships: CiRelationship[];
    healthIssues: HealthIssueItem[];
    dedupTasks: DeDuplicationTask[];
    dataPolicies: DataManagerPolicy[];
    operationalData: PdiOperationalData;
    events: HistoricalEvent[];
    pdiConfig: PdiConfig | null;
    scanSummary: PdiScanSummary | null;
  } | null>(null);

  // CMDB Map Filters & Selections
  const [activeDomains, setActiveDomains] = useState<Set<CsdmDomain>>(
    new Set(['sell_consume', 'design', 'manage_technical_services', 'operate', 'foundation']),
  );
  const [selectedCi, setSelectedCi] = useState<ConfigurationItem | null>(null);
  const [isolatedCiId, setIsolatedCiId] = useState<string | null>(null);

  // Real-Time WebSockets & Chaos
  const [, setWsConnected] = useState(false);
  const [activeChaos, setActiveChaos] = useState(false);
  const [activeIncident, setActiveIncident] = useState<{
    id: string;
    targetCiId: string;
    description: string;
  } | null>(null);

  // Historical Correlation Scrubber
  const [currentTimeOffset, setCurrentTimeOffset] = useState<number>(0);
  const [isLive, setIsLive] = useState<boolean>(true);

  // Modals & Menus
  const [isBlastRadiusModalOpen, setIsBlastRadiusModalOpen] = useState(false);
  const [blastRadiusTargetCi, setBlastRadiusTargetCi] = useState<ConfigurationItem | null>(null);
  const [isApiDocsOpen, setIsApiDocsOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isPdiModalOpen, setIsPdiModalOpen] = useState(false);
  const [isCiIntelOpen, setIsCiIntelOpen] = useState(false);
  const vp = useViewportFit();
  const [sidebarManualOverride, setSidebarManualOverride] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1240 : false,
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!sidebarManualOverride) {
      setSidebarCollapsed(vp.width < 1240);
    }
  }, [vp.width, sidebarManualOverride]);

  // Standalone new-window graph mode (?view=graph-window&appId=...)
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const isStandaloneGraphWindow = searchParams.get('view') === 'graph-window';
  const [windowAppId, setWindowAppId] = useState<string>(searchParams.get('appId') || '');
  const [windowHoveredCiId, setWindowHoveredCiId] = useState<string | null>(null);

  const legacyRole: UserRole = currentUser ? mapEnterpriseRoleToLegacyRole(currentUser.role) : 'viewer';
  const perms = currentUser ? ROLE_PERMISSIONS_MATRIX[currentUser.role] : null;

  const applySyncPayload = (payload: Partial<PdiSyncResponse>) => {
    if (payload.pdiConfig) setPdiConfig(payload.pdiConfig);
    if (payload.cis) setCis(payload.cis);
    if (payload.relationships) setRelationships(payload.relationships);
    if (payload.events) setEvents(payload.events);
    if (payload.dedupTasks) setDedupTasks(payload.dedupTasks);
    if (payload.dataPolicies) setDataPolicies(payload.dataPolicies);
    if (payload.healthIssues) setHealthIssues(payload.healthIssues);
    if (payload.operationalData) setOperationalData(payload.operationalData);
    if (payload.scanSummary) setScanSummary(payload.scanSummary);
    const bench = payload.benchmark || payload.scanSummary?.benchmark || payload.pdiConfig?.lastScanSummary?.benchmark;
    if (bench) setScanBenchmark(bench);
  };

  const refreshWorkspaceTelemetry = useCallback(async () => {
    try {
      const [cisData, relsData, histData, pdiCfg, gov] = await Promise.all([
        fetchCis(),
        fetchRelationships(),
        fetchHistory(),
        fetchPdiStatus(),
        fetchGovernanceState(),
      ]);
      if (cisData) setCis(cisData);
      if (relsData) setRelationships(relsData);
      if (histData) setEvents(histData);
      if (pdiCfg) {
        setPdiConfig(pdiCfg);
        if (pdiCfg.lastScanSummary) {
          setScanSummary(pdiCfg.lastScanSummary);
          if (pdiCfg.lastScanSummary.benchmark) setScanBenchmark(pdiCfg.lastScanSummary.benchmark);
        }
      }
      if (gov) {
        if (gov.dedupTasks) setDedupTasks(gov.dedupTasks);
        if (gov.dataPolicies) setDataPolicies(gov.dataPolicies);
        if (gov.healthIssues) setHealthIssues(gov.healthIssues);
        if (gov.operationalData) setOperationalData(gov.operationalData);
      }
    } catch (err) {
      console.error('Failed to refresh workspace telemetry:', err);
    }
  }, []);

  // Load Enterprise Workspace Entities after authentication
  const loadEnterpriseData = useCallback(async (userOverride?: EnterpriseUser | null): Promise<ProjectSummary[] | null> => {
    const activeUser = userOverride ?? currentUser;
    if (!activeUser) return null;
    try {
      const [custRes, projRes, usersRes, storiesRes, risksRes, plansRes, excRes, scenRes, instRes] =
        await Promise.all([
          fetchCustomers(),
          fetchProjects(),
          fetchUsersDirectory(),
          fetchAllStories(),
          fetchAllRisks(),
          fetchAllActionPlans(),
          fetchTableExceptions().catch(() => ({ success: false, data: [] })),
          fetchCustomerScenarios().catch(() => ({ success: false, data: [] })),
          fetchRegisteredInstances().catch(() => ({ success: false, data: [] })),
        ]);
      setCustomers(custRes.data || []);
      setProjects(projRes.data || []);
      setUsersDirectory(usersRes.data || []);
      setAllStories(storiesRes.data || []);
      setAllRisks(risksRes.data || []);
      setAllActionPlans(plansRes.data || []);
      setTableExceptions(excRes.data || []);
      setScenarios(scenRes.data || []);
      setWorkspaceInstances(instRes.data || []);

      if (activeUser.role === 'admin') {
        const reqRes = await fetchAccessRequests();
        const pending = (reqRes.data || []).filter((r) => r.status === 'pending').length;
        setPendingRequestCount(pending);
      } else {
        setPendingRequestCount(0);
      }
      return projRes.data || [];
    } catch (err) {
      console.error('Failed to load enterprise workspace data:', err);
      return null;
    }
  }, [currentUser]);

  // Shown above the page when a link or reload could not open what it named.
  const [navNotice, setNavNotice] = useState<string | null>(null);
  // False until the address-bar route has been applied after sign-in, so the initial screen does
  // not overwrite the link the user came in with.
  const [routeReady, setRouteReady] = useState(false);
  const canViewPortfolio = Boolean(currentUser && ROLE_PERMISSIONS_MATRIX[currentUser.role].canViewPortfolio);
  const landingView: WorkspaceSectionView = canViewPortfolio ? 'engagement_portfolio' : 'home';

  const loadProjectScopeAndTopology = useCallback(async (projectId: string) => {
    try {
      const [scopeRes, topoRes] = await Promise.all([
        fetchProjectInstanceScope(projectId),
        fetchProjectScopedTopology(projectId),
      ]);
      if (scopeRes.success) {
        setProjectScope(scopeRes.scope);
        setProjectInstances(scopeRes.instances || []);
        setTelemetryMode(scopeRes.scope.preferredMode || 'stateless_zero_copy');
        const liveJob = (scopeRes.scanJobs || []).find((j) => j.status === 'queued' || j.status === 'running') || null;
        setActiveScanJob(liveJob);
      }
      if (topoRes.success && topoRes.hasCachedTopology) {
        setProjectScopedTopology({
          cis: topoRes.cis || [],
          relationships: topoRes.relationships || [],
          healthIssues: topoRes.healthIssues || [],
          dedupTasks: topoRes.dedupTasks || [],
          dataPolicies: topoRes.dataPolicies || [],
          operationalData: topoRes.operationalData || EMPTY_OPERATIONAL_DATA,
          events: topoRes.events || [],
          pdiConfig: topoRes.pdiConfig,
          scanSummary: topoRes.scanSummary,
        });
      } else {
        setProjectScopedTopology(null);
      }
    } catch (err) {
      console.error('Failed to load project ServiceNow scope/topology:', err);
    }
  }, []);

  const loadProjectWorkspace = useCallback(async (projectId: string): Promise<boolean> => {
    try {
      const res = await fetchProjectWorkspace(projectId);
      setActiveProjectWorkspace(res.data);
      void loadProjectScopeAndTopology(projectId);
      return true;
    } catch (err) {
      console.error('Failed to load project workspace:', err);
      return false;
    }
  }, [loadProjectScopeAndTopology]);

  // The project workspace exists only for a selected project whose data has loaded. If loading
  // fails (no access, deleted), nothing of the project shell is shown: back to the landing page.
  const handleOpenProject = async (projectId: string, initialPhaseView: ProjectPhaseView = 'project_overview') => {
    setNavNotice(null);
    setCustomersCustomerFilter('all');
    setActiveProjectWorkspace(null);
    setActiveProjectId(projectId);
    setProjectView(initialPhaseView);
    const ok = await loadProjectWorkspace(projectId);
    if (!ok) {
      setActiveProjectId(null);
      setActiveProjectWorkspace(null);
      setWorkspaceView(landingView);
      setNavNotice('That project could not be opened. It may have been removed, or you are not on it.');
    }
  };

  const exitProjectToWorkspace = (targetView: WorkspaceSectionView, customerFilter = 'all') => {
    setNavNotice(null);
    setActiveProjectId(null);
    setActiveProjectWorkspace(null);
    setProjectScope(null);
    setProjectInstances([]);
    setActiveScanJob(null);
    setProjectScopedTopology(null);
    setScanMessage(null);
    setCustomersInitialTab('projects');
    setCustomersCustomerFilter(customerFilter);
    setWorkspaceView(targetView);
  };

  const handleExitProject = () => {
    exitProjectToWorkspace(landingView, 'all');
  };

  // Apply an address-bar route (after sign-in and on Back/Forward).
  const applyRoute = useCallback(
    async (route: ParsedRoute, projectIds: string[], user: EnterpriseUser) => {
      const perms = ROLE_PERMISSIONS_MATRIX[user.role];
      const target = resolveRoute(route, {
        projectIds,
        canViewPortfolio: perms.canViewPortfolio,
        isAdmin: user.role === 'admin',
        // The product opens on its answer: the executive assurance view.
        defaultView: 'overview',
      });
      if (target.kind === 'project') {
        await handleOpenProject(target.projectId, target.view);
        return;
      }
      setActiveProjectId(null);
      setActiveProjectWorkspace(null);
      setWorkspaceView(target.view);
      setNavNotice(target.notice || null);
    },
    // handleOpenProject only uses setters and loadProjectWorkspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadProjectWorkspace],
  );

  const projectNavOn = showProjectNav(activeProjectId, activeProjectWorkspace?.project?.id ?? null);

  // Keep the address bar in step with what is on screen (Back/Forward and reload use it).
  useEffect(() => {
    if (!currentUser || !routeReady || isStandaloneGraphWindow) return;
    if (activeProjectId && !projectNavOn) return; // still loading the project
    const hash = projectNavOn && activeProjectId ? projectHash(activeProjectId, projectView) : workspaceHash(workspaceView);
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  }, [currentUser, routeReady, activeProjectId, projectNavOn, projectView, workspaceView, isStandaloneGraphWindow]);

  useEffect(() => {
    if (!currentUser || isStandaloneGraphWindow) return;
    const onPop = () => void applyRoute(parseRoute(window.location.hash), projects.map((p) => p.id), currentUser);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [currentUser, projects, applyRoute, isStandaloneGraphWindow]);

  // A project that disappears from the list (deleted, or access removed) closes its workspace.
  useEffect(() => {
    if (!activeProjectId || !projectNavOn || projects.length === 0) return;
    if (!projects.some((p) => p.id === activeProjectId)) {
      setActiveProjectId(null);
      setActiveProjectWorkspace(null);
      setWorkspaceView(landingView);
      setNavNotice('The project you had open is no longer available.');
    }
  }, [projects, activeProjectId, projectNavOn, landingView]);

  const handleAuthenticated = async (user: EnterpriseUser, token: string) => {
    // Read the address bar before anything re-renders.
    const requested = parseRoute(window.location.hash);
    setRouteReady(false);
    setLoginNotice(null);
    setAuthToken(token);
    setImpersonatedBy(null);
    setCurrentUser(user);
    setActiveProjectId(null);
    setActiveProjectWorkspace(null);
    const projectList = await loadEnterpriseData(user);
    // Go back to what the address bar names (a reload signs out: the token is in memory only).
    await applyRoute(requested, (projectList || []).map((p) => p.id), user);
    setRouteReady(true);
  };

  const handleStartImpersonation = async (targetUser: EnterpriseUser) => {
    setImpersonationBusy(true);
    try {
      await flushAllAutosaves();
      const res = await impersonateUser(targetUser.id);
      setAuthToken(res.token);
      setImpersonatedBy(res.impersonatedBy);
      setCurrentUser(res.user);
      setActiveProjectId(null);
      setActiveProjectWorkspace(null);
      setProjectScope(null);
      setProjectInstances([]);
      setActiveScanJob(null);
      setProjectScopedTopology(null);
      setSelectedCi(null);
      setIsolatedCiId(null);
      const nextCanViewPortfolio = Boolean(ROLE_PERMISSIONS_MATRIX[res.user.role]?.canViewPortfolio);
      setWorkspaceView(nextCanViewPortfolio ? 'engagement_portfolio' : 'overview');
      setNavNotice(`Impersonating ${res.user.fullName} (${ROLE_LABELS[res.user.role]}).`);
      await loadEnterpriseData(res.user);
    } finally {
      setImpersonationBusy(false);
    }
  };

  const handleStopImpersonation = async () => {
    setImpersonationBusy(true);
    try {
      await flushAllAutosaves();
      const res = await stopImpersonating();
      setAuthToken(res.token);
      setImpersonatedBy(null);
      setCurrentUser(res.user);
      setActiveProjectId(null);
      setActiveProjectWorkspace(null);
      setProjectScope(null);
      setProjectInstances([]);
      setActiveScanJob(null);
      setProjectScopedTopology(null);
      setSelectedCi(null);
      setIsolatedCiId(null);
      setWorkspaceView('admin_users');
      setNavNotice('Returned to your administrator account.');
      await loadEnterpriseData(res.user);
    } catch (err: any) {
      setNavNotice(err?.message || 'Unable to exit impersonation.');
    } finally {
      setImpersonationBusy(false);
    }
  };

  const handleLogout = async () => {
    // Send any autosave still waiting before the session token is dropped.
    await flushAllAutosaves();
    try {
      await logoutSession();
    } catch {
      // ignore network error on logout
    }
    let entraLogoutUrl: string | null = null;
    try {
      entraLogoutUrl = (await fetchEntraLogoutUrl()).url;
    } catch {
      // Entra not configured (demo mode): local sign-out only
    }
    setAuthToken(null);
    if (entraLogoutUrl && /^https:\/\//.test(entraLogoutUrl)) {
      window.location.assign(entraLogoutUrl);
      return;
    }
    setCurrentUser(null);
    setImpersonatedBy(null);
    setActiveProjectId(null);
    setActiveProjectWorkspace(null);
    setWorkspaceView('home');
  };

  // Standalone graph window has no login of its own: it borrows the opener tab's session
  // token over same-origin postMessage (the token is never written to storage).
  const [graphWindowAuthed, setGraphWindowAuthed] = useState(false);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !e.data || typeof e.data !== 'object') return;
      if (!isStandaloneGraphWindow && e.data.type === 'csdm:token-request') {
        const token = getAuthToken();
        if (token && e.source) {
          (e.source as Window).postMessage({ type: 'csdm:token', token }, window.location.origin);
        }
      } else if (isStandaloneGraphWindow && e.data.type === 'csdm:token' && typeof e.data.token === 'string') {
        setAuthToken(e.data.token);
        setGraphWindowAuthed(true);
      }
    };
    window.addEventListener('message', onMessage);
    if (isStandaloneGraphWindow && window.opener) {
      window.opener.postMessage({ type: 'csdm:token-request' }, window.location.origin);
    }
    return () => window.removeEventListener('message', onMessage);
  }, [isStandaloneGraphWindow]);

  const hasSession = Boolean(currentUser) || graphWindowAuthed;

  // Initialize WebSocket connection & ServiceNow CMDB telemetry listeners (only once signed in:
  // the CMDB/PDI API and the WebSocket both require a session token)
  useEffect(() => {
    if (!hasSession) return;
    wsClient.connect();

    const unsubStatus = wsClient.onConnectionChange((connected) => {
      setWsConnected(connected);
    });

    const unsubInit = wsClient.subscribe('INIT_STATE', (payload: any) => {
      if (payload.cis) setCis(payload.cis);
      if (payload.relationships) setRelationships(payload.relationships);
      if (payload.events) setEvents(payload.events);
      if (payload.pdiConfig) setPdiConfig(payload.pdiConfig);
      if (payload.dedupTasks) setDedupTasks(payload.dedupTasks);
      if (payload.dataPolicies) setDataPolicies(payload.dataPolicies);
      if (payload.healthIssues) setHealthIssues(payload.healthIssues);
      if (payload.operationalData) setOperationalData(payload.operationalData);
      if (payload.activeChaosScenario) {
        setActiveChaos(true);
        setActiveIncident(payload.activeChaosScenario);
      }
    });

    const unsubTelemetry = wsClient.subscribe('TELEMETRY_UPDATE', (payload: any) => {
      if (!isLive) return;
      if (payload.cis) {
        setCis((prev) => {
          const updateMap = new Map(payload.cis.map((c: any) => [c.id, c]));
          return prev.map((item) => {
            const upd: any = updateMap.get(item.id);
            if (!upd) return item;
            return {
              ...item,
              metrics: upd.metrics || item.metrics,
              status: upd.status || item.status,
            };
          });
        });
      }
      if (payload.chaosActive !== undefined) {
        setActiveChaos(payload.chaosActive);
        setActiveIncident(payload.chaosDetails || null);
      }
    });

    const unsubIncidentTriggered = wsClient.subscribe('INCIDENT_TRIGGERED', (payload: any) => {
      setActiveChaos(true);
      setActiveIncident(payload.scenario);
      if (payload.targetCi) {
        setCis((prev) =>
          prev.map((c) => (c.id === payload.targetCi.id ? { ...c, status: 'critical' } : c)),
        );
      }
    });

    const unsubIncidentResolved = wsClient.subscribe('INCIDENT_RESOLVED', () => {
      setActiveChaos(false);
      setActiveIncident(null);
      setCis((prev) =>
        prev.map((c) =>
          c.status === 'critical' || c.status === 'degraded'
            ? { ...c, status: 'operational' }
            : c,
        ),
      );
    });

    const unsubCiUpdated = wsClient.subscribe('CI_UPDATED', (ci: ConfigurationItem) => {
      setCis((prev) => prev.map((c) => (c.id === ci.id ? ci : c)));
      setSelectedCi((curr) => (curr && curr.id === ci.id ? ci : curr));
    });

    const unsubPdiSynced = wsClient.subscribe('PDI_SYNCED', (payload: any) => {
      applySyncPayload(payload);
    });

    fetchCis().then((data) => {
      if (data) setCis(data);
    });
    fetchRelationships().then((data) => {
      if (data) setRelationships(data);
    });
    fetchHistory().then((data) => {
      if (data) setEvents(data);
    });
    fetchPdiStatus().then((cfg) => {
      if (cfg) setPdiConfig(cfg);
    });
    fetchGovernanceState().then((gov) => {
      if (!gov) return;
      if (gov.dedupTasks) setDedupTasks(gov.dedupTasks);
      if (gov.dataPolicies) setDataPolicies(gov.dataPolicies);
      if (gov.healthIssues) setHealthIssues(gov.healthIssues);
      if (gov.operationalData) setOperationalData(gov.operationalData);
    });

    return () => {
      unsubStatus();
      unsubInit();
      unsubTelemetry();
      unsubIncidentTriggered();
      unsubIncidentResolved();
      unsubCiUpdated();
      unsubPdiSynced();
      wsClient.disconnect();
    };
  }, [isLive, hasSession, currentUser?.id]);

  const handleAutoConnectPdi = async (): Promise<boolean> => {
    setConnectingPdi(true);
    setScanMessage(null);
    try {
      const res = await autoConnectServiceNowPdi('replace');
      applySyncPayload(res);
      if (res.success) {
        if (res.message) setScanMessage(res.message);
        return true;
      }
      setScanMessage(
        res.message ||
          'ServiceNow PDI authorization unavailable. Review authorization banner on screen.',
      );
      return false;
    } catch (err: any) {
      setScanMessage(err?.message || 'Failed to authorize with ServiceNow PDI Secrets.');
      return false;
    } finally {
      setConnectingPdi(false);
    }
  };

  // Poll active async project scan job until completion/cancellation
  useEffect(() => {
    if (!activeProjectId || !activeScanJob) return;
    if (activeScanJob.status !== 'queued' && activeScanJob.status !== 'running') return;
    let cancelled = false;
    const timer = setInterval(() => {
      void fetchProjectScanJob(activeProjectId, activeScanJob.id)
        .then((res) => {
          if (cancelled || !res.success) return;
          setActiveScanJob(res.job);
          if (res.job.status === 'completed') {
            setScanningPdi(false);
            setRunningZeroCopy(false);
            setRunningBenchmark(false);
            setScanMessage(`${res.job.jobType.replace('_', ' ')} completed (${res.job.stageLabel}).`);
            void loadProjectScopeAndTopology(activeProjectId);
            void loadEnterpriseData();
          } else if (res.job.status === 'failed' || res.job.status === 'cancelled') {
            setScanningPdi(false);
            setRunningZeroCopy(false);
            setRunningBenchmark(false);
            setScanMessage(res.job.errorMessage || `Scan job ${res.job.status}.`);
          }
        })
        .catch(() => {
          // Keep polling on transient network blip
        });
    }, 900);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeProjectId, activeScanJob, loadProjectScopeAndTopology, loadEnterpriseData]);

  const handleProjectEnqueueJob = async (
    jobType: 'cached_scan' | 'zero_copy' | 'dual_benchmark',
  ): Promise<boolean> => {
    if (!activeProjectId) return false;
    const targetInstId = projectScope?.instanceId || projectInstances[0]?.id;
    if (!targetInstId) {
      setScanMessage('No ServiceNow instance bound to this project. Register a Customer Instance first.');
      return false;
    }
    if (jobType === 'cached_scan') setScanningPdi(true);
    if (jobType === 'zero_copy') setRunningZeroCopy(true);
    if (jobType === 'dual_benchmark') setRunningBenchmark(true);
    setScanMessage(null);
    try {
      const res = await enqueueProjectScanJob(activeProjectId, {
        instanceId: targetInstId,
        jobType,
      });
      if (res.success && res.job) {
        setActiveScanJob(res.job);
        if (jobType === 'zero_copy') setTelemetryMode('stateless_zero_copy');
        if (jobType === 'cached_scan') setTelemetryMode('cached_scan');
        return true;
      }
      setScanningPdi(false);
      setRunningZeroCopy(false);
      setRunningBenchmark(false);
      return false;
    } catch (err: any) {
      setScanningPdi(false);
      setRunningZeroCopy(false);
      setRunningBenchmark(false);
      setScanMessage(err?.message || 'Failed to enqueue project ServiceNow job.');
      return false;
    }
  };

  const handleCancelScanJob = async (jobId: string) => {
    if (!activeProjectId) return;
    const res = await cancelProjectScanJobApi(activeProjectId, jobId);
    if (res.success) {
      setActiveScanJob(res.job);
      setScanningPdi(false);
      setRunningZeroCopy(false);
      setRunningBenchmark(false);
    }
  };

  const handleOpenAdminServiceNow = () => {
    setNavNotice(null);
    setActiveProjectId(null);
    setActiveProjectWorkspace(null);
    setWorkspaceView('admin_servicenow');
  };

  const workspacePrimaryInstance = useMemo(() => {
    if (workspaceInstances.length === 0) return null;
    return workspaceInstances.find((i) => i.status === 'connected') || workspaceInstances[0] || null;
  }, [workspaceInstances]);

  const activeProjectInstance = useMemo(() => {
    if (!activeProjectId || projectInstances.length === 0) return null;
    return projectInstances.find((i) => i.id === projectScope?.instanceId) || projectInstances[0] || null;
  }, [activeProjectId, projectInstances, projectScope?.instanceId]);

  const handleTestOrConnectServiceNow = async (): Promise<boolean> => {
    if (activeProjectId && activeProjectInstance) {
      setConnectingPdi(true);
      setScanMessage(null);
      try {
        const res = await testRegisteredInstance(activeProjectInstance.id, activeProjectId);
        await Promise.all([
          loadProjectScopeAndTopology(activeProjectId),
          refreshWorkspaceTelemetry(),
          loadEnterpriseData(),
        ]);
        const ok = Boolean(res?.success);
        const instLabel = activeProjectInstance?.name || res?.instance?.name || 'ServiceNow instance';
        setScanMessage(
          ok
            ? `${instLabel}: Connected (${res?.releaseFamily || 'ServiceNow'} · ${res?.totalCis ?? 0} CIs).`
            : `${instLabel}: ${res?.message || 'Connection test failed.'}`,
        );
        return ok;
      } catch (err: any) {
        setScanMessage(err?.message || 'ServiceNow connection test failed.');
        return false;
      } finally {
        setConnectingPdi(false);
      }
    }

    if (!activeProjectId && workspacePrimaryInstance) {
      setConnectingPdi(true);
      setScanMessage(null);
      try {
        const res = await testRegisteredInstance(workspacePrimaryInstance.id);
        await Promise.all([refreshWorkspaceTelemetry(), loadEnterpriseData()]);
        const ok = Boolean(res?.success);
        const instLabel = workspacePrimaryInstance?.name || res?.instance?.name || 'ServiceNow instance';
        setScanMessage(
          ok
            ? `${instLabel}: Connected (${res?.releaseFamily || 'ServiceNow'} · ${res?.totalCis ?? 0} CIs).`
            : `${instLabel}: ${res?.message || 'Connection test failed.'}`,
        );
        return ok;
      } catch (err: any) {
        setScanMessage(err?.message || 'ServiceNow connection test failed.');
        return false;
      } finally {
        setConnectingPdi(false);
      }
    }

    if (effectivePdiConfig.connected) {
      setConnectingPdi(true);
      setScanMessage(null);
      try {
        const res = await testServiceNowPdiConnection();
        if (res.pdiConfig) setPdiConfig(res.pdiConfig);
        const ok = Boolean(res.success && res.connected !== false);
        setScanMessage(
          res.message ||
            (ok ? 'ServiceNow connection verified.' : 'ServiceNow connection test failed.'),
        );
        return ok;
      } catch (err: any) {
        setScanMessage(err?.message || 'ServiceNow connection test failed.');
        return false;
      } finally {
        setConnectingPdi(false);
      }
    }

    return await handleAutoConnectPdi();
  };

  const handleScanPdi = async (): Promise<boolean> => {
    if (activeProjectId) {
      return await handleProjectEnqueueJob('cached_scan');
    }
    if (!pdiConfig.connected && workspacePrimaryInstance) {
      setScanningPdi(true);
      setScanMessage(null);
      try {
        const res = await scanRegisteredInstance(workspacePrimaryInstance.id);
        await Promise.all([refreshWorkspaceTelemetry(), loadEnterpriseData()]);
        const totalCis = res?.scanRun?.miningSummary?.totalCis ?? 0;
        setScanMessage(
          `Mined ${totalCis} CIs from ${workspacePrimaryInstance.name}.`,
        );
        return Boolean(res?.success);
      } catch (err: any) {
        setScanMessage(err?.message || 'Failed to scan registered ServiceNow instance.');
        return false;
      } finally {
        setScanningPdi(false);
      }
    }
    if (!pdiConfig.connected) {
      if (pdiConfig.hasEnvCredentials) {
        const ok = await handleAutoConnectPdi();
        if (!ok) return false;
      } else {
        setScanMessage(
          pdiConfig.authError ||
            'ServiceNow instance is disconnected. Ask a System Administrator to configure credentials in Admin › ServiceNow.',
        );
        if (perms?.canConfigureServiceNowInstances) handleOpenAdminServiceNow();
        return false;
      }
    }
    setScanningPdi(true);
    setScanMessage(null);
    try {
      const res = await scanServiceNowPdi('replace');
      if (res.success) {
        applySyncPayload(res);
        setScanMessage(res.message || 'ServiceNow PDI scan completed.');
        return true;
      } else {
        setScanMessage(res.message || 'Scan failed. Verify PDI authorization status.');
        return false;
      }
    } catch (err: any) {
      setScanMessage(err?.message || 'Failed to scan ServiceNow PDI.');
      return false;
    } finally {
      setScanningPdi(false);
    }
  };

  const handleRunZeroCopy = async (): Promise<boolean> => {
    if (activeProjectId) {
      return await handleProjectEnqueueJob('zero_copy');
    }
    if (!pdiConfig.connected && workspacePrimaryInstance) {
      const connected = await handleTestOrConnectServiceNow();
      if (!connected) return false;
    } else if (!pdiConfig.connected) {
      if (pdiConfig.hasEnvCredentials) {
        const ok = await handleAutoConnectPdi();
        if (!ok) return false;
      } else {
        setScanMessage(
          pdiConfig.authError ||
            'ServiceNow instance is disconnected. Ask a System Administrator to configure credentials in Admin › ServiceNow.',
        );
        if (perms?.canConfigureServiceNowInstances) handleOpenAdminServiceNow();
        return false;
      }
    }
    setRunningZeroCopy(true);
    setScanMessage(null);
    try {
      const res = await runZeroCopyQuery();
      if (res.success) {
        setZeroCopySnapshot(res);
        setTelemetryMode('stateless_zero_copy');
        if (res.message) setScanMessage(res.message);
        return true;
      }
      setScanMessage(res.message || 'Stateless Zero-Copy query failed.');
      return false;
    } catch (err: any) {
      setScanMessage(err?.message || 'Failed to run Stateless Zero-Copy query.');
      return false;
    } finally {
      setRunningZeroCopy(false);
    }
  };

  const handleRunDualBenchmark = async () => {
    if (activeProjectId) {
      await handleProjectEnqueueJob('dual_benchmark');
      return;
    }
    setRunningBenchmark(true);
    setScanMessage(null);
    try {
      const scanOk = await handleScanPdi();
      const zcOk = await handleRunZeroCopy();
      if (scanOk && zcOk) {
        setScanMessage('Side-by-side benchmark complete for Option 1 (Scan PDI) and Option 2 (Stateless Zero-Copy).');
      }
    } finally {
      setRunningBenchmark(false);
    }
  };

  const handleToggleDomain = (domain: CsdmDomain) => {
    setActiveDomains((prev) => {
      const next = new Set(prev);
      if (next.has(domain)) {
        if (next.size > 1) next.delete(domain);
      } else {
        next.add(domain);
      }
      return next;
    });
  };

  const handleSelectAllDomains = () => {
    setActiveDomains(
      new Set(['sell_consume', 'design', 'manage_technical_services', 'operate', 'foundation']),
    );
  };

  // Resolve effective CMDB state: isolated project cache if present, else empty state for project without cache
  const effectiveRawCis = activeProjectId
    ? projectScopedTopology?.cis || []
    : rawCis;
  const effectiveCis =
    Object.keys(ciOverrides).length === 0
      ? effectiveRawCis
      : effectiveRawCis.map((c) => (ciOverrides[c.id] ? { ...c, ...ciOverrides[c.id] } : c));
  const effectiveRelationships = activeProjectId
    ? projectScopedTopology?.relationships || []
    : relationships;
  const effectiveHealthIssues = activeProjectId
    ? projectScopedTopology?.healthIssues || []
    : healthIssues;
  const effectiveDedupTasks = activeProjectId
    ? projectScopedTopology?.dedupTasks || []
    : dedupTasks;
  const effectiveDataPolicies = activeProjectId
    ? projectScopedTopology?.dataPolicies || []
    : dataPolicies;
  const effectiveOperationalData = activeProjectId
    ? projectScopedTopology?.operationalData || EMPTY_OPERATIONAL_DATA
    : operationalData;
  const effectiveEvents = activeProjectId
    ? projectScopedTopology?.events || []
    : events;
  const effectivePdiConfig = useMemo(() => {
    if (activeProjectId && projectScopedTopology?.pdiConfig) {
      return projectScopedTopology.pdiConfig;
    }
    if (activeProjectId && activeProjectInstance) {
      return {
        ...INITIAL_PDI_CONFIG,
        instanceUrl: activeProjectInstance.instanceUrl,
        connected: activeProjectInstance.status === 'connected',
        authStatus:
          activeProjectInstance.status === 'error'
            ? 'auth_failed'
            : activeProjectInstance.status === 'connected'
              ? 'authorized'
              : 'missing_secrets',
        authError: activeProjectInstance.lastError || undefined,
        ingestedTables: [],
      };
    }
    if (activeProjectId) {
      return {
        ...INITIAL_PDI_CONFIG,
        connected: false,
        ingestedTables: [],
      };
    }
    if (!pdiConfig.connected && workspacePrimaryInstance) {
      return {
        ...pdiConfig,
        instanceUrl: workspacePrimaryInstance.instanceUrl,
        connected: workspacePrimaryInstance.status === 'connected',
        authStatus:
          workspacePrimaryInstance.status === 'error'
            ? 'auth_failed'
            : workspacePrimaryInstance.status === 'connected'
              ? 'authorized'
              : 'missing_secrets',
        authError: workspacePrimaryInstance.lastError || pdiConfig.authError,
      };
    }
    return pdiConfig;
  }, [activeProjectId, projectScopedTopology, activeProjectInstance, workspacePrimaryInstance, pdiConfig]);
  const effectiveScanSummary = activeProjectId
    ? projectScopedTopology?.scanSummary || null
    : scanSummary;
  const effectiveScanBenchmark = activeProjectId
    ? projectScope?.lastCachedBenchmark || projectScopedTopology?.scanSummary?.benchmark || null
    : scanBenchmark;
  const effectiveZeroCopySnapshot = activeProjectId
    ? projectScope?.lastZeroCopySnapshot || null
    : zeroCopySnapshot;

  const handleOpenBlastRadiusModal = (target?: ConfigurationItem | null) => {
    setBlastRadiusTargetCi(target || selectedCi || effectiveCis[0] || null);
    setIsBlastRadiusModalOpen(true);
  };

  const windowAvailableApps = useMemo(() => getAvailableBusinessApps(effectiveCis), [effectiveCis]);
  const windowBusinessApp = useMemo(
    () => effectiveCis.find((c) => c.id === windowAppId) || windowAvailableApps[0] || effectiveCis[0],
    [effectiveCis, windowAppId, windowAvailableApps],
  );
  const windowSupportingCis = useMemo(
    () => getSupportingInfrastructureCis(windowBusinessApp, effectiveCis, effectiveRelationships),
    [windowBusinessApp, effectiveCis, effectiveRelationships],
  );

  // Standalone Graph Window mode
  if (isStandaloneGraphWindow) {
    if (!windowBusinessApp) {
      return (
        <div className="flex flex-col w-full h-[100dvh] bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] items-center justify-center p-6 pb-[calc(1.5rem+var(--demo-banner-h,0px))] text-xs font-sans gap-3">
          <div className="text-sm font-semibold text-[var(--color-text-primary)]">
            Waiting for ServiceNow PDI Configuration Items...
          </div>
          <a
            href={window.location.pathname}
            className="text-xs text-[var(--color-link)] hover:underline underline-offset-2 font-medium"
          >
            Back to Full Dashboard
          </a>
        </div>
      );
    }
    return (
      <div className="flex flex-col w-full h-[100dvh] pb-[var(--demo-banner-h,0px)] bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] overflow-hidden font-sans">
        <div className="px-4 py-2.5 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold text-[var(--color-text-primary)]">
              CSDM 5.0 Dependency Graph Window
            </span>
            <select
              value={windowBusinessApp.id}
              onChange={(e) => setWindowAppId(e.target.value)}
              className="ui-input rounded-lg px-2.5 py-1 text-xs font-medium"
            >
              {windowAvailableApps.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3">
            <ThemeSwitcher compact />
            <a
              href={window.location.pathname}
              className="text-xs text-[var(--color-link)] hover:underline underline-offset-2 font-medium"
            >
              Back to Full Dashboard
            </a>
          </div>
        </div>
        <div className="flex-1 relative p-3 overflow-hidden">
          <InfrastructureToAppGraph
            businessApp={windowBusinessApp}
            supportingCis={windowSupportingCis}
            relationships={effectiveRelationships}
            selectedCi={selectedCi}
            onSelectCi={setSelectedCi}
            hoveredCiId={windowHoveredCiId}
            onHoverCi={setWindowHoveredCiId}
            isWindowMode={true}
          />
          <NodeInspectorDrawer
            ci={selectedCi}
            cis={effectiveCis}
            relationships={effectiveRelationships}
            operationalData={effectiveOperationalData}
            onClose={() => setSelectedCi(null)}
            onSelectCi={setSelectedCi}
            onIsolateCi={setIsolatedCiId}
            isIsolated={false}
            onOpenBlastRadius={(ci) => handleOpenBlastRadiusModal(ci)}
            userRole={legacyRole}
            onCiUpdated={(updated) => {
              setCiOverrides((prev) => ({ ...prev, [updated.id]: { owner: updated.owner, criticality: updated.criticality } }));
              setSelectedCi(updated);
            }}
            projectId={activeProjectId}
            projectLabel={projects.find((p) => p.id === activeProjectId)?.name}
          />
        </div>
      </div>
    );
  }

  // ==========================================================
  // AUTHENTICATION GATE: MICROSOFT ENTRA ID SSO + 2FA PORTAL
  // ==========================================================
  if (!currentUser) {
    return <LoginPortal onAuthenticated={handleAuthenticated} notice={loginNotice} />;
  }

  // The project navigation is hidden until a project is selected and its workspace has loaded.
  const activeProjectSummary = projectNavOn && activeProjectId
    ? projects.find((p) => p.id === activeProjectId) || null
    : null;

  const projectPhaseProgress = activeProjectWorkspace
    ? {
        phase1: String(activeProjectWorkspace.members.length),
        phase2: `${activeProjectWorkspace.risks.filter((r) => r.status === 'closed').length}/${Math.max(1, activeProjectWorkspace.risks.length)}`,
        phase3Complete: activeProjectWorkspace.stories.some((s) => s.status === 'done'),
        phase4Complete: activeProjectWorkspace.charter?.signoffStatus === 'approved',
      }
    : undefined;

  const selectedCustomerObj =
    customersCustomerFilter !== 'all'
      ? customers.find((c) => c.id === customersCustomerFilter) || null
      : null;

  const currentBreadcrumb = buildHeaderBreadcrumbs({
    activeProject: activeProjectSummary,
    projectView,
    workspaceView,
    landingView,
    selectedCustomerFilter: selectedCustomerObj
      ? { id: selectedCustomerObj.id, name: selectedCustomerObj.name }
      : null,
  });

  const handleBreadcrumbNavigate = (action: BreadcrumbAction) => {
    if (action.kind === 'project') {
      if (activeProjectId === action.projectId) {
        setProjectView(action.view);
      } else {
        void handleOpenProject(action.projectId, action.view);
      }
      return;
    }
    exitProjectToWorkspace(action.view, action.customerFilter ?? 'all');
  };

  const renderTopologyMap = () => (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <CsdmDomainFilter
        activeDomains={activeDomains}
        onToggleDomain={handleToggleDomain}
        onSelectAll={handleSelectAllDomains}
        cis={effectiveCis}
      />
      <main className="flex-1 min-h-0 relative w-full overflow-hidden">
        <CleanCsdmCanvas
          cis={effectiveCis}
          relationships={effectiveRelationships}
          activeDomains={activeDomains}
          selectedCi={selectedCi}
          isolatedCiId={isolatedCiId}
          onSelectCi={setSelectedCi}
          activeIncident={activeIncident}
        />
        <NodeInspectorDrawer
          ci={selectedCi}
          cis={effectiveCis}
          relationships={effectiveRelationships}
          operationalData={effectiveOperationalData}
          onClose={() => setSelectedCi(null)}
          onSelectCi={setSelectedCi}
          onIsolateCi={setIsolatedCiId}
          isIsolated={!!isolatedCiId && isolatedCiId === selectedCi?.id}
          onOpenBlastRadius={(ci) => handleOpenBlastRadiusModal(ci)}
          userRole={legacyRole}
          onCiUpdated={(updated) => {
            setCiOverrides((prev) => ({ ...prev, [updated.id]: { owner: updated.owner, criticality: updated.criticality } }));
            setSelectedCi(updated);
          }}
          projectId={activeProjectId}
          projectLabel={projects.find((p) => p.id === activeProjectId)?.name}
        />
      </main>
      <TimelineScrubber
        events={effectiveEvents}
        currentTimeOffset={currentTimeOffset}
        onScrub={(offset) => {
          setCurrentTimeOffset(offset);
          if (offset === 0) setIsLive(true);
        }}
        isLive={isLive}
        onToggleLive={() => {
          if (!isLive) {
            setIsLive(true);
            setCurrentTimeOffset(0);
          } else {
            setIsLive(false);
            setCurrentTimeOffset(-40);
          }
        }}
        onSelectEvent={(evt) => {
          const target = effectiveCis.find((c) => c.id === evt.ciId);
          if (target) setSelectedCi(target);
        }}
      />
    </div>
  );

  const renderCmdbCommandCenter = () => (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <CmdbCommandCenter
        cis={effectiveCis}
        relationships={effectiveRelationships}
        healthIssues={effectiveHealthIssues}
        dedupTasks={effectiveDedupTasks}
        pdiConfig={effectivePdiConfig}
        operationalData={effectiveOperationalData}
        tableExceptions={tableExceptions}
        connectingPdi={connectingPdi}
        scanMessage={scanMessage}
        scanSummary={effectiveScanSummary}
        onRetryAutoConnect={handleAutoConnectPdi}
        onOpenPdiModal={() => setIsPdiModalOpen(true)}
        onOpenFullBlastRadius={(ci) => handleOpenBlastRadiusModal(ci)}
        onIsolateCiInMap={(ciId) => {
          setIsolatedCiId(ciId);
          const target = effectiveCis.find((c) => c.id === ciId) || null;
          if (target) setSelectedCi(target);
          if (activeProjectId) setProjectView('project_topology');
          else setWorkspaceView('visualizer');
        }}
        onInspectCiInMap={(ci) => {
          setIsolatedCiId(null);
          setSelectedCi(ci);
          if (activeProjectId) setProjectView('project_topology');
          else setWorkspaceView('visualizer');
        }}
        onNavigateToGovernance={() =>
          activeProjectId ? setProjectView('project_ire') : setWorkspaceView('governance')
        }
        onNavigateToVisualizer={() =>
          activeProjectId ? setProjectView('project_topology') : setWorkspaceView('visualizer')
        }
        onNavigateToIntelligence={() =>
          activeProjectId ? setProjectView('project_ai_advisor') : setWorkspaceView('agent_readiness')
        }
        onHealthIssuesUpdated={setHealthIssues}
        activeTelemetryMode={telemetryMode}
        onSelectTelemetryMode={setTelemetryMode}
        scanBenchmark={effectiveScanBenchmark}
        zeroCopySnapshot={effectiveZeroCopySnapshot}
        scanningPdi={scanningPdi}
        runningZeroCopy={runningZeroCopy}
        runningBenchmark={runningBenchmark}
        canRunPdi={Boolean(perms?.canManageCmdbAndPdi)}
        canConfigureServiceNow={Boolean(perms?.canConfigureServiceNowInstances)}
        activeInstance={activeProjectInstance || (!activeProjectId ? workspacePrimaryInstance : null)}
        onTestOrConnect={() => void handleTestOrConnectServiceNow()}
        onOpenAdminServiceNow={handleOpenAdminServiceNow}
        onRunScanPdi={() => void handleScanPdi()}
        onRunZeroCopy={() => void handleRunZeroCopy()}
        onRunDualBenchmark={() => void handleRunDualBenchmark()}
        projectId={activeProjectId}
        projectName={activeProjectSummary ? `${activeProjectSummary.customerName} · ${activeProjectSummary.code}` : null}
        projectScope={projectScope}
        projectInstances={projectInstances}
        activeScanJob={activeScanJob}
        onCancelScanJob={handleCancelScanJob}
      />
    </div>
  );

  const handleExecutiveDrill = (target: DrillTarget) => {
    if (target === 'operator') setOverviewMode('operator');
    else if (target === 'governance') setWorkspaceView('governance');
    else if (target === 'topology') setWorkspaceView('visualizer');
    else if (target === 'value') setWorkspaceView('value_case');
    else if (target === 'agent') setWorkspaceView('agent_readiness');
    else if (target === 'regulatory') setWorkspaceView('regulatory_evidence');
    else if (target === 'fixes') setWorkspaceView('fix_work');
    else if (target === 'benchmarks') setWorkspaceView('benchmarks');
    else if (target === 'scenarios') {
      setCustomersInitialTab('scenarios');
      setWorkspaceView('customers_projects');
    }
  };

  return (
    <div className="flex w-full h-[100dvh] pb-[var(--demo-banner-h,0px)] bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] overflow-hidden font-sans">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <DemoModeBanner />
      <SessionKeeper />

      {/* Dual-Mode Dark Green Sidebar (Global Workspace / 4-Phase Project Delivery) */}
      <EnterpriseSidebar
        currentUser={currentUser}
        activeProject={activeProjectSummary}
        projects={projects}
        workspaceView={workspaceView}
        projectView={projectView}
        pendingRequestCount={pendingRequestCount}
        projectPhaseProgress={projectPhaseProgress}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => {
          setSidebarManualOverride(true);
          setSidebarCollapsed((c) => !c);
        }}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSelectWorkspaceView={(v) => {
          setNavNotice(null);
          setCustomersInitialTab('projects');
          setCustomersCustomerFilter('all');
          setActiveProjectId(null);
          setActiveProjectWorkspace(null);
          setWorkspaceView(v);
        }}
        onSelectProjectView={setProjectView}
        onOpenProject={(pid) => void handleOpenProject(pid, 'project_overview')}
        onExitProject={handleExitProject}
      />

      {/* Main Application Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {impersonatedBy && (
          <div
            role="region"
            aria-label="Impersonation mode active"
            className="px-3 sm:px-5 py-2 bg-[var(--color-warning-bg)] border-b border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 z-30"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Viewing as <strong className="font-bold">{currentUser.fullName}</strong> ({ROLE_LABELS[currentUser.role]})
                <span className="hidden sm:inline"> · Signed in as {impersonatedBy.fullName || impersonatedBy.email}</span>
              </span>
            </div>
            <button
              type="button"
              disabled={impersonationBusy}
              onClick={() => void handleStopImpersonation()}
              className="px-3 py-1 rounded-lg bg-[var(--color-warning-text)] text-[var(--color-warning-bg)] font-semibold text-xs hover:opacity-90 transition disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {impersonationBusy ? 'Exiting...' : 'Exit Impersonation'}
            </button>
          </div>
        )}
        <WorkspaceHeader
          breadcrumbs={currentBreadcrumb}
          currentUser={currentUser}
          toolsMenuOpen={toolsMenuOpen}
          onToggleToolsMenu={() => setToolsMenuOpen((o) => !o)}
          onCloseToolsMenu={() => setToolsMenuOpen(false)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onBreadcrumbNavigate={handleBreadcrumbNavigate}
          onOpenExportModal={() => setIsExportModalOpen(true)}
          onOpenBundles={() => setWorkspaceView('bundles')}
          onOpenApiDocs={() => setIsApiDocsOpen(true)}
          onLogout={handleLogout}
        />

        {/* ======================================================= */}
        {/* MAIN VIEWPORT: PROJECT CONTEXT vs. GLOBAL WORKSPACE     */}
        {/* ======================================================= */}
        <div id="main-content" className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {navNotice && !projectNavOn && (
          <div role="status" className="mx-4 mt-3 flex items-start justify-between gap-3 rounded-lg px-3 py-2 text-xs bg-[var(--color-info-bg)] text-[var(--color-info-text)]">
            <span>{navNotice}</span>
            <button type="button" className="font-semibold underline" onClick={() => setNavNotice(null)}>
              Dismiss
            </button>
          </div>
        )}
        {projectNavOn && activeProjectWorkspace ? (
          <>
            {(projectView === 'project_overview' ||
              projectView === 'project_timeline' ||
              projectView === 'project_stakeholders' ||
              projectView === 'project_risks' ||
              projectView === 'project_action_plan' ||
              projectView === 'project_compliance' ||
              projectView === 'project_audit') && (
              <ProjectSetupViews
                key={activeProjectId}
                view={projectView}
                workspace={activeProjectWorkspace}
                currentUser={currentUser}
                allUsers={usersDirectory}
                onRefreshWorkspace={async () => {
                  await loadProjectWorkspace(activeProjectId);
                  await loadEnterpriseData();
                }}
                onOpenBlastRadius={() => handleOpenBlastRadiusModal(null)}
              />
            )}

            {projectView === 'project_sdlc' && (
              <SdlcAgileBoard
                key={activeProjectId}
                workspace={activeProjectWorkspace}
                currentUser={currentUser}
                allUsers={usersDirectory}
                onRefreshWorkspace={async () => {
                  await loadProjectWorkspace(activeProjectId);
                  await loadEnterpriseData();
                }}
              />
            )}

            {projectView === 'project_kpis' && (
              <UnifiedKpiDashboard
                key={activeProjectId}
                currentUser={currentUser}
                customers={customers}
                projects={projects}
                activeProjectId={activeProjectId}
                onOpenTraining={() => {
                  setActiveProjectId(null);
                  setActiveProjectWorkspace(null);
                  setWorkspaceView('training');
                }}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
                onDataChanged={() =>
                  Promise.all([
                    loadProjectWorkspace(activeProjectId!),
                    loadEnterpriseData(),
                    refreshWorkspaceTelemetry(),
                  ]).then(() => undefined)
                }
              />
            )}

            {projectView === 'project_cmdb' && renderCmdbCommandCenter()}
            {projectView === 'project_operations' && (
              <OperationsCommandView
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                activeInstance={activeProjectInstance}
                canConfigureServiceNow={Boolean(perms?.canConfigureServiceNowInstances)}
                connectingPdi={connectingPdi}
                projectLabel={activeProjectSummary ? `${activeProjectSummary.customerName} · ${activeProjectSummary.code}` : null}
                canRunAi={Boolean(perms?.canRunAiAdvisor)}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setProjectView('project_topology');
                }}
                onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
              />
            )}
            {projectView === 'project_topology' && renderTopologyMap()}
            {projectView === 'project_ire' && (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
                <IreGovernanceHub
                  userRole={legacyRole}
                  cis={effectiveCis}
                  relationships={effectiveRelationships}
                  pdiConfig={effectivePdiConfig}
                  activeInstance={activeProjectInstance}
                  connectingPdi={connectingPdi}
                  operationalData={effectiveOperationalData}
                  syncedDedupTasks={effectiveDedupTasks}
                  syncedDataPolicies={effectiveDataPolicies}
                  syncedHealthIssues={effectiveHealthIssues}
                  tableExceptions={tableExceptions}
                  customers={customers}
                  currentUser={currentUser}
                  onOpenPdiModal={() => setIsPdiModalOpen(true)}
                  onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                  onOpenAdminServiceNow={handleOpenAdminServiceNow}
                  onDataChanged={() =>
                    Promise.all([loadEnterpriseData(), loadProjectScopeAndTopology(activeProjectId!), refreshWorkspaceTelemetry()]).then(
                      () => undefined,
                    )
                  }
                />
              </div>
            )}
            {projectView === 'project_ai_advisor' && (
              <AgentReadinessView
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setProjectView('project_topology');
                }}
                onOpenFixes={() => {
                  setActiveProjectId(null);
                  setActiveProjectWorkspace(null);
                  setWorkspaceView('fix_work');
                }}
              />
            )}
            {projectView === 'project_maturity' && (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
                <CsdmMaturityDashboard
                  cis={effectiveCis}
                  relationships={effectiveRelationships}
                  healthIssues={effectiveHealthIssues}
                  dedupTasks={effectiveDedupTasks}
                  dataPolicies={effectiveDataPolicies}
                  pdiConfig={effectivePdiConfig}
                  operationalData={effectiveOperationalData}
                  tableExceptions={tableExceptions}
                  onNavigateToVisualizer={() => setProjectView('project_topology')}
                  onNavigateToIre={() => setProjectView('project_ire')}
                />
              </div>
            )}
          </>
        ) : (
          <>
            {(workspaceView === 'engagement_portfolio' ||
              workspaceView === 'upcoming_activities' ||
              workspaceView === 'pipeline_board' ||
              workspaceView === 'risk_heatmap' ||
              workspaceView === 'action_plans') && (
              <DeliveryHub
                activeView={workspaceView}
                canViewPortfolio={canViewPortfolio}
                customers={customers}
                projects={projects}
                stories={allStories}
                risks={allRisks}
                actionPlans={allActionPlans}
                users={usersDirectory}
                onSelectView={setWorkspaceView}
                onOpenProject={(pid, view) => void handleOpenProject(pid, view)}
                onDataChanged={() => loadEnterpriseData()}
              />
            )}

            {workspaceView === 'home' && (
              <WorkspaceHomeView
                currentUser={currentUser}
                customers={customers}
                projects={projects}
                stories={allStories}
                actionPlans={allActionPlans}
                pendingRequestsCount={pendingRequestCount}
                cis={effectiveCis}
                pdiConfig={effectivePdiConfig}
                onOpenProject={(pid) => handleOpenProject(pid, 'project_overview')}
                onNavigateWorkspace={setWorkspaceView}
              />
            )}

            {(workspaceView === 'customers_projects' || workspaceView === 'admin_orgs') && (
              <CustomersProjectsView
                currentUser={currentUser}
                customers={customers}
                projects={projects}
                users={usersDirectory}
                scenarios={scenarios}
                initialTab={workspaceView === 'admin_orgs' ? 'customers' : customersInitialTab}
                initialCustomerFilter={customersCustomerFilter}
                onCustomerFilterChange={setCustomersCustomerFilter}
                scenarioRunData={{
                  cis: effectiveCis,
                  relationships: effectiveRelationships,
                  operationalData: effectiveOperationalData,
                  pdiConfig: effectivePdiConfig,
                  dedupTasks: effectiveDedupTasks,
                }}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setWorkspaceView('visualizer');
                }}
                onOpenProject={(pid) => handleOpenProject(pid, 'project_overview')}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
                onDataChanged={() => loadEnterpriseData()}
              />
            )}

            {(workspaceView === 'overview' ||
              workspaceView === 'benchmarks' ||
              workspaceView === 'value_case' ||
              workspaceView === 'regulatory_evidence') && (
              <AssuranceHub
                activeView={workspaceView}
                overviewMode={overviewMode}
                onChangeOverviewMode={setOverviewMode}
                renderOperatorDetail={renderCmdbCommandCenter}
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                activeInstance={workspacePrimaryInstance}
                connectingPdi={connectingPdi}
                dedupTasks={effectiveDedupTasks}
                healthIssues={effectiveHealthIssues}
                projects={projects}
                activeProjectId={activeProjectId}
                currentUser={currentUser}
                onSelectView={setWorkspaceView}
                onDrill={handleExecutiveDrill}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setWorkspaceView('visualizer');
                }}
                onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
              />
            )}

            {workspaceView === 'unified_kpis' && (
              <UnifiedKpiDashboard
                currentUser={currentUser}
                customers={customers}
                projects={projects}
                activeProjectId={null}
                onOpenTraining={() => setWorkspaceView('training')}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
                onDataChanged={() =>
                  Promise.all([loadEnterpriseData(), refreshWorkspaceTelemetry()]).then(() => undefined)
                }
              />
            )}
            {(workspaceView === 'training' ||
              workspaceView === 'standards' ||
              workspaceView === 'glossary') && (
              <TrainingCenterView
                initialTab={
                  workspaceView === 'standards'
                    ? 'standards'
                    : workspaceView === 'glossary'
                      ? 'glossary'
                      : 'playbook'
                }
                onNavigateWorkspace={setWorkspaceView}
              />
            )}
            {workspaceView === 'agent_readiness' && (
              <AgentReadinessView
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setWorkspaceView('visualizer');
                }}
                onOpenFixes={() => setWorkspaceView('fix_work')}
              />
            )}
            {workspaceView === 'operations' && (
              <OperationsCommandView
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                activeInstance={workspacePrimaryInstance}
                canConfigureServiceNow={Boolean(perms?.canConfigureServiceNowInstances)}
                connectingPdi={connectingPdi}
                canRunAi={Boolean(perms?.canRunAiAdvisor)}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setWorkspaceView('visualizer');
                }}
                onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
              />
            )}
            {workspaceView === 'fix_work' && (
              <FixWorkView
                cis={effectiveCis}
                relationships={effectiveRelationships}
                operationalData={effectiveOperationalData}
                pdiConfig={effectivePdiConfig}
                projects={projects}
                activeProjectId={activeProjectId}
                users={usersDirectory}
                actionPlans={allActionPlans}
                canAssign={Boolean(currentUser && ROLE_PERMISSIONS_MATRIX[currentUser.role].canUpdateAssignedStories)}
                onAssigned={() => loadEnterpriseData()}
              />
            )}
            {workspaceView === 'visualizer' && renderTopologyMap()}

            {workspaceView === 'strategy' && (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
                <CsdmMaturityDashboard
                  cis={effectiveCis}
                  relationships={effectiveRelationships}
                  healthIssues={effectiveHealthIssues}
                  dedupTasks={effectiveDedupTasks}
                  dataPolicies={effectiveDataPolicies}
                  pdiConfig={effectivePdiConfig}
                  operationalData={effectiveOperationalData}
                  tableExceptions={tableExceptions}
                  onNavigateToVisualizer={() => setWorkspaceView('visualizer')}
                  onNavigateToIre={() => setWorkspaceView('governance')}
                />
              </div>
            )}

            {workspaceView === 'governance' && (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
                <IreGovernanceHub
                  userRole={legacyRole}
                  cis={effectiveCis}
                  relationships={effectiveRelationships}
                  pdiConfig={effectivePdiConfig}
                  activeInstance={workspacePrimaryInstance}
                  connectingPdi={connectingPdi}
                  operationalData={effectiveOperationalData}
                  syncedDedupTasks={effectiveDedupTasks}
                  syncedDataPolicies={effectiveDataPolicies}
                  syncedHealthIssues={effectiveHealthIssues}
                  tableExceptions={tableExceptions}
                  customers={customers}
                  currentUser={currentUser}
                  onOpenPdiModal={() => setIsPdiModalOpen(true)}
                  onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                  onOpenAdminServiceNow={handleOpenAdminServiceNow}
                  onDataChanged={() =>
                    Promise.all([loadEnterpriseData(), refreshWorkspaceTelemetry()]).then(() => undefined)
                  }
                />
              </div>
            )}

            {workspaceView === 'bundles' && (
              <BundleLatticeDashboard
                cis={effectiveCis}
                relationships={effectiveRelationships}
                pdiConfig={effectivePdiConfig}
                activeInstance={workspacePrimaryInstance}
                canConfigureServiceNow={Boolean(perms?.canConfigureServiceNowInstances)}
                connectingPdi={connectingPdi}
                onInspectCi={(ci) => {
                  setIsolatedCiId(null);
                  setSelectedCi(ci);
                  setWorkspaceView('visualizer');
                }}
                onNavigateToVisualizer={() => setWorkspaceView('visualizer')}
                onTestOrConnect={() => void handleTestOrConnectServiceNow()}
                onOpenAdminServiceNow={handleOpenAdminServiceNow}
              />
            )}

            {workspaceView === 'sdb_blueprints' && (
              <SdbBlueprintHub
                customerId={customers[0]?.id}
                projectId={activeProjectId}
                pdiInstanceUrl={effectivePdiConfig.instanceUrl}
                canEditBlueprints={Boolean(perms?.canManageCmdbAndPdi)}
                canRunAudits={Boolean(perms?.canRunAiAdvisor)}
                onOpenTasksWorkspace={() => setWorkspaceView('sdb_tasks')}
              />
            )}

            {workspaceView === 'sdb_tasks' && (
              <SdbDataQualityWorkspace
                projectId={activeProjectId}
                pdiInstanceUrl={effectivePdiConfig.instanceUrl}
                onOpenBlueprints={() => setWorkspaceView('sdb_blueprints')}
              />
            )}

            {workspaceView === 'servicenow_plugin' && (
              <ServiceNowPluginExporter pdiInstanceUrl={effectivePdiConfig.instanceUrl} />
            )}

            {(workspaceView === 'admin_users' ||
              workspaceView === 'admin_servicenow' ||
              workspaceView === 'admin_database' ||
              workspaceView === 'admin_audit' ||
              workspaceView === 'admin_assessment' ||
              workspaceView === 'admin_azure' ||
              workspaceView === 'admin_backlog') && (
              <AdminPlatformHub
                activeView={workspaceView}
                currentUser={currentUser}
                users={usersDirectory}
                projects={projects}
                customers={customers}
                tableExceptions={tableExceptions}
                pdiConfig={effectivePdiConfig}
                onPdiSynced={(res: PdiSyncResponse) => {
                  applySyncPayload(res);
                  if (res.message) setScanMessage(res.message);
                }}
                onSelectView={setWorkspaceView}
                onDataChanged={() =>
                  Promise.all([loadEnterpriseData(), refreshWorkspaceTelemetry()]).then(() => undefined)
                }
                isImpersonating={Boolean(impersonatedBy)}
                onImpersonate={handleStartImpersonation}
              />
            )}
          </>
        )}
        </div>
      </div>

      {/* Shared Modals */}
      {isBlastRadiusModalOpen && (
        <BlastRadiusModal
          initialCi={blastRadiusTargetCi}
          cis={effectiveCis}
          projectId={activeProjectId && projectScopedTopology ? activeProjectId : null}
          onClose={() => setIsBlastRadiusModalOpen(false)}
          onIsolateCi={(id) => {
            setIsolatedCiId(id);
            const target = effectiveCis.find((c) => c.id === id);
            if (target) setSelectedCi(target);
            if (activeProjectId) setProjectView('project_topology');
            else setWorkspaceView('visualizer');
          }}
          onSelectCi={(ci) => {
            setSelectedCi(ci);
            if (activeProjectId) setProjectView('project_topology');
            else setWorkspaceView('visualizer');
          }}
        />
      )}

      {isApiDocsOpen && <ApiDocModal onClose={() => setIsApiDocsOpen(false)} />}

      {isExportModalOpen && (
        <ExportModal
          cis={effectiveCis}
          relationships={effectiveRelationships}
          userRole={legacyRole}
          onClose={() => setIsExportModalOpen(false)}
          onCaptureScreenshot={() => {}}
        />
      )}

      {isPdiModalOpen && (
        <ServiceNowPdiModal
          pdiConfig={effectivePdiConfig}
          currentUser={currentUser}
          customers={customers}
          tableExceptions={tableExceptions}
          connectingPdi={connectingPdi}
          onClose={() => setIsPdiModalOpen(false)}
          onPdiSynced={(res: PdiSyncResponse) => {
            applySyncPayload(res);
            if (res.message) setScanMessage(res.message);
          }}
          onZeroCopyCompleted={(res: ZeroCopySnapshotResponse) => {
            setZeroCopySnapshot(res);
            setTelemetryMode('stateless_zero_copy');
            if (res.message) setScanMessage(res.message);
          }}
          onExceptionsChanged={() => loadEnterpriseData()}
          onTestOrConnect={() => void handleTestOrConnectServiceNow()}
          onOpenAdminServiceNow={() => {
            setIsPdiModalOpen(false);
            handleOpenAdminServiceNow();
          }}
        />
      )}

      <CiIntelChatbot
        open={isCiIntelOpen}
        onOpen={() => setIsCiIntelOpen(true)}
        onMinimize={() => setIsCiIntelOpen(false)}
        currentUser={currentUser}
        activeProjectId={activeProjectId}
        workspaceView={workspaceView}
      />
    </div>
  );
}
