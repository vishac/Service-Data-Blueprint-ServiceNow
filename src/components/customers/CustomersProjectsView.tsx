import React, { useEffect, useState } from 'react';
import {
  Building2,
  FolderKanban,
  Plus,
  Search,
  Edit3,
  ArrowRight,
  X,
  Globe,
  Server,
  Sparkles,
  Layers,
  CheckCircle2,
  Copy,
  Trash2,
  Zap,
  ShieldCheck,
} from 'lucide-react';
import {
  ComplianceSector,
  CustomerIsolationTier,
  CustomerScenarioRecord,
  EnterpriseUser,
  ROLE_PERMISSIONS_MATRIX,
  StoryPriority,
} from '../../types/enterprise';
import {
  CustomerWithStats,
  ProjectSummary,
  createCustomer,
  updateCustomer,
  createProject,
  updateProject,
  createCustomerScenario,
  updateCustomerScenario,
} from '../../services/enterpriseApi';
import {
  fetchRegisteredInstances,
  testRegisteredInstance,
  type SafeServiceNowInstance,
} from '../../services/platformApi';
import { INITIAL_PDI_CONFIG } from '../../data/cmdbGovernanceData';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave, useThrottledRefresh } from '../ui/Autosave';
import { ClonePlanDialog, CloneScenariosDialog, DeleteRecordDialog } from './LifecycleDialogs';
import { RunScenarioButton, ScenarioKindBadge, ScenarioRunData, ScenarioRunPanel } from './ScenarioRunPanel';
import { inferScenarioKind } from '../../services/scenarioRunner';
import type { ConfigurationItem } from '../../types/csdm';

interface CustomersProjectsViewProps {
  currentUser: EnterpriseUser;
  customers: CustomerWithStats[];
  projects: ProjectSummary[];
  users: EnterpriseUser[];
  scenarios?: CustomerScenarioRecord[];
  initialTab?: 'projects' | 'customers' | 'scenarios';
  initialCustomerFilter?: string;
  onCustomerFilterChange?: (customerId: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenAdminServiceNow?: () => void;
  onDataChanged: () => Promise<void>;
  /** Loaded CMDB / ITSM data used to run scenarios read-only. Without it, Run is hidden. */
  scenarioRunData?: ScenarioRunData;
  onInspectCi?: (ci: ConfigurationItem) => void;
}

export const CustomersProjectsView: React.FC<CustomersProjectsViewProps> = ({
  currentUser,
  customers,
  projects,
  users,
  scenarios = [],
  initialTab = 'projects',
  initialCustomerFilter = 'all',
  onCustomerFilterChange,
  onOpenProject,
  onOpenAdminServiceNow,
  onDataChanged,
  scenarioRunData,
  onInspectCi,
}) => {
  const [runScenarioId, setRunScenarioId] = useState<string | null>(null);
  const perms = ROLE_PERMISSIONS_MATRIX[currentUser.role];
  const [activeTab, setActiveTab] = useState<'projects' | 'customers' | 'scenarios'>(initialTab);
  const [search, setSearch] = useState('');
  const [selectedCustomerFilter, setSelectedCustomerFilter] = useState<string>(initialCustomerFilter);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setSelectedCustomerFilter(initialCustomerFilter);
  }, [initialCustomerFilter]);

  // Customer Modal State
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [custName, setCustName] = useState('');
  const [custCode, setCustCode] = useState('');
  const [custIndustry, setCustIndustry] = useState('Financial Services');
  const [custRegion, setCustRegion] = useState('North America');
  const [custTier, setCustTier] = useState<'Enterprise' | 'Strategic' | 'Mid-Market'>('Enterprise');
  const [custContactName, setCustContactName] = useState('');
  const [custContactEmail, setCustContactEmail] = useState('');
  const [custSnUrl, setCustSnUrl] = useState('');
  const [custStatus, setCustStatus] = useState<'active' | 'onboarding' | 'archived'>('active');
  const [custSector, setCustSector] = useState<ComplianceSector>('general_enterprise');
  const [custFrameworks, setCustFrameworks] = useState<string[]>(['GDPR', 'NIST']);
  const [custIsolationTier, setCustIsolationTier] = useState<CustomerIsolationTier>('shared_rls');
  const [custResidency, setCustResidency] = useState('westeurope');

  // Project Modal State
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [projCustomerId, setProjCustomerId] = useState('');
  const [projName, setProjName] = useState('');
  const [projCode, setProjCode] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projMethod, setProjMethod] = useState<'Scrum' | 'Kanban' | 'Hybrid'>('Scrum');
  const [projStage, setProjStage] = useState<'Crawl' | 'Walk' | 'Run' | 'Fly'>('Walk');
  const [projStatus, setProjStatus] = useState<'planning' | 'active' | 'on_hold' | 'completed' | 'archived'>('active');
  const [projHealth, setProjHealth] = useState<'green' | 'amber' | 'red'>('green');
  const [projStart, setProjStart] = useState('2026-12-01');
  const [projEnd, setProjEnd] = useState('2027-06-30');
  const [projBudget, setProjBudget] = useState('0');
  const [projManagerId, setProjManagerId] = useState(currentUser.id);

  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'customer' | 'project'; id: string } | null>(null);
  const [clonePlanTarget, setClonePlanTarget] = useState<ProjectSummary | null>(null);
  const [cloneScenTarget, setCloneScenTarget] = useState<CustomerWithStats | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isAdmin = currentUser.role === 'admin';
  const canDeleteRecord = (r: { createdBy?: string }) => isAdmin || r.createdBy === currentUser.id;
  // New key per opening of a modal: autosave starts fresh for that record.
  const [customerFormKey, setCustomerFormKey] = useState('customer-closed');
  const [projectFormKey, setProjectFormKey] = useState('project-closed');
  const [scenarioFormKey, setScenarioFormKey] = useState('scenario-closed');
  const refreshSoon = useThrottledRefresh(onDataChanged);

  // Scenario Modal State
  const [scenarioModalOpen, setScenarioModalOpen] = useState(false);
  const [scenCustomerId, setScenCustomerId] = useState('');
  const [scenTitle, setScenTitle] = useState('');
  const [scenIndustry, setScenIndustry] = useState('Enterprise Retail');
  const [scenFocus, setScenFocus] = useState('CSDM 5.0 End-to-End Service & Blast Radius');
  const [scenStage, setScenStage] = useState<'Crawl' | 'Walk' | 'Run' | 'Fly'>('Run');
  const [scenService, setScenService] = useState('');
  const [scenTables, setScenTables] = useState('cmdb_ci_service_business, cmdb_ci_service_discovered, cmdb_rel_ci, kb_knowledge');
  const [scenDesc, setScenDesc] = useState('');
  const [scenOutcome, setScenOutcome] = useState('');
  const [scenPriority, setScenPriority] = useState<StoryPriority>('high');

  // Customer ServiceNow Instances Status Modal State
  const [instances, setInstances] = useState<SafeServiceNowInstance[]>([]);
  const [instanceModalCustomer, setInstanceModalCustomer] = useState<CustomerWithStats | null>(null);
  const [instError, setInstError] = useState<string | null>(null);
  const [testingInstId, setTestingInstId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; releaseFamily?: string; totalCis?: number; policyActionsCount?: number; message?: string }>
  >({});

  const loadInstances = async () => {
    try {
      const res = await fetchRegisteredInstances();
      if (res.success && res.data) setInstances(res.data);
    } catch {
      // keep existing state if transient error
    }
  };

  useEffect(() => {
    void loadInstances();
  }, [customers.length]);

  const openCustomerInstances = (cust: CustomerWithStats) => {
    setInstanceModalCustomer(cust);
    setInstError(null);
    void loadInstances();
  };

  const handleTestCustomerInstance = async (instanceId: string) => {
    setTestingInstId(instanceId);
    setInstError(null);
    try {
      const res = await testRegisteredInstance(instanceId);
      setTestResults((prev) => ({
        ...prev,
        [instanceId]: {
          ok: true,
          latencyMs: res.latencyMs,
          releaseFamily: res.releaseFamily,
          totalCis: res.totalCis,
          policyActionsCount: res.policyActionsCount,
        },
      }));
      await loadInstances();
    } catch (err: any) {
      setTestResults((prev) => ({
        ...prev,
        [instanceId]: {
          ok: false,
          latencyMs: 0,
          message: err?.message || 'Connection test failed.',
        },
      }));
    } finally {
      setTestingInstId(null);
    }
  };

  const openNewCustomer = () => {
    setEditingCustomerId(null);
    setCustName('');
    setCustCode('');
    setCustIndustry('Banking & Capital Markets');
    setCustRegion('North America');
    setCustTier('Enterprise');
    setCustContactName('');
    setCustContactEmail('');
    setCustSnUrl('');
    setCustStatus('active');
    setCustSector('financial_services');
    setCustFrameworks(['GDPR', 'DORA', 'NIS2', 'NIST']);
    setCustIsolationTier('dedicated_database');
    setCustResidency('westeurope');
    setError(null);
    setCustomerFormKey(`customer-new-${Date.now()}`);
    setCustomerModalOpen(true);
  };

  const openEditCustomer = (c: CustomerWithStats) => {
    setEditingCustomerId(c.id);
    setCustName(c.name);
    setCustCode(c.code);
    setCustIndustry(c.industry);
    setCustRegion(c.region);
    setCustTier(c.tier);
    setCustContactName(c.primaryContactName);
    setCustContactEmail(c.primaryContactEmail);
    setCustSnUrl(c.servicenowInstanceUrl);
    setCustStatus(c.status);
    setCustSector(c.sector || 'general_enterprise');
    setCustFrameworks(c.regulatoryFrameworks && c.regulatoryFrameworks.length > 0 ? c.regulatoryFrameworks : ['GDPR', 'NIST']);
    setCustIsolationTier(c.isolationTier || 'shared_rls');
    setCustResidency(c.dataResidencyRegion || c.region || 'westeurope');
    setError(null);
    setCustomerFormKey(`customer-${c.id}-${Date.now()}`);
    setCustomerModalOpen(true);
  };

  // Customer form: every change is saved on its own; a new customer is created once it has a name
  // and industry.
  const customerSave = useAutosave(
    {
      name: custName,
      code: custCode,
      industry: custIndustry,
      region: custRegion,
      tier: custTier,
      sector: custSector,
      regulatoryFrameworks: custFrameworks,
      isolationTier: custIsolationTier,
      dataResidencyRegion: custResidency,
      primaryContactName: custContactName,
      primaryContactEmail: custContactEmail,
      ...(perms.canConfigureServiceNowInstances ? { servicenowInstanceUrl: custSnUrl } : {}),
      status: custStatus,
    },
    {
      recordId: editingCustomerId,
      resetKey: customerFormKey,
      enabled: customerModalOpen && (editingCustomerId ? perms.canEditCustomer : perms.canCreateCustomer),
      canCreate: (v) => v.name.trim().length > 0 && v.industry.trim().length > 0,
      create: async (v, key) => ({ id: (await createCustomer(v, { idempotencyKey: key })).data.id }),
      update: (id, patch) => updateCustomer(id, patch),
      onSaved: refreshSoon,
    },
  );

  const openNewProject = (forCustomerId?: string) => {
    setEditingProjectId(null);
    setProjCustomerId(forCustomerId || (selectedCustomerFilter !== 'all' ? selectedCustomerFilter : customers[0]?.id || ''));
    setProjName('');
    setProjCode('');
    setProjDesc('');
    setProjMethod('Scrum');
    setProjStage('Walk');
    setProjStatus('active');
    setProjHealth('green');
    setProjStart(new Date().toISOString().slice(0, 10));
    setProjEnd('2027-06-30');
    setProjBudget('0');
    setProjManagerId(currentUser.id);
    setError(null);
    setProjectFormKey(`project-new-${Date.now()}`);
    setProjectModalOpen(true);
  };

  const openEditProject = (p: ProjectSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingProjectId(p.id);
    setProjCustomerId(p.customerId);
    setProjName(p.name);
    setProjCode(p.code);
    setProjDesc(p.description);
    setProjMethod(p.methodology);
    setProjStage(p.targetCsdmStage);
    setProjStatus(p.status);
    setProjHealth(p.health);
    setProjStart(p.startDate);
    setProjEnd(p.targetEndDate);
    setProjBudget(String(p.budgetUsd));
    setProjManagerId(p.managerId);
    setError(null);
    setProjectFormKey(`project-${p.id}-${Date.now()}`);
    setProjectModalOpen(true);
  };

  // Project form: created once it has a customer and a name, then every change updates it.
  const projectSave = useAutosave(
    {
      customerId: projCustomerId,
      name: projName,
      code: projCode,
      description: projDesc,
      methodology: projMethod,
      targetCsdmStage: projStage,
      status: projStatus,
      health: projHealth,
      startDate: projStart,
      targetEndDate: projEnd,
      budgetUsd: Number(projBudget) || 0,
      managerId: projManagerId,
    },
    {
      recordId: editingProjectId,
      resetKey: projectFormKey,
      enabled: projectModalOpen && (editingProjectId ? perms.canEditProject : perms.canCreateProject),
      canCreate: (v) => Boolean(v.customerId) && v.name.trim().length > 0,
      create: async (v, key) => ({ id: (await createProject(v, { idempotencyKey: key })).data.id }),
      update: (id, patch) => updateProject(id, patch),
      onSaved: refreshSoon,
    },
  );
  const projectId = editingProjectId || projectSave.recordId;

  const openNewScenario = () => {
    setScenCustomerId(selectedCustomerFilter !== 'all' ? selectedCustomerFilter : customers[0]?.id || '');
    setScenTitle('');
    setScenIndustry(customers[0]?.industry || 'Enterprise Retail');
    setScenFocus('End-to-End CSDM Lineage & Incident Blast Radius');
    setScenStage('Run');
    setScenService('');
    setScenTables('cmdb_ci_service_business, cmdb_ci_service_discovered, cmdb_rel_ci, incident, kb_knowledge');
    setScenDesc('');
    setScenOutcome('');
    setScenPriority('high');
    setError(null);
    setScenarioFormKey(`scenario-new-${Date.now()}`);
    setScenarioModalOpen(true);
  };

  // Scenario form: created once it has a customer, title and description; later changes update it.
  const scenarioSave = useAutosave(
    {
      title: scenTitle,
      industryDomain: scenIndustry,
      csdmFocus: scenFocus,
      targetStage: scenStage,
      primaryServiceName: scenService,
      linkedTables: scenTables
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      description: scenDesc,
      expectedOutcome: scenOutcome,
      priority: scenPriority,
    },
    {
      recordId: null,
      resetKey: scenarioFormKey,
      enabled: scenarioModalOpen,
      canCreate: (v) => Boolean(scenCustomerId) && v.title.trim().length > 0 && v.description.trim().length > 0,
      create: async (v, key) => ({
        id: (await createCustomerScenario(scenCustomerId, { ...v, status: 'planned' }, { idempotencyKey: key })).data.id,
      }),
      update: (id, patch) => updateCustomerScenario(id, patch),
      onSaved: refreshSoon,
    },
  );

  const handleUpdateScenarioStatus = async (
    id: string,
    status: 'planned' | 'active' | 'validated',
  ) => {
    try {
      await updateCustomerScenario(id, { status });
      await onDataChanged();
    } catch (err) {
      console.error('Failed to update scenario status:', err);
    }
  };

  const archivedCount = projects.filter((p) => p.status === 'archived').length;
  const filteredProjects = projects.filter((p) => {
    if (!showArchived && p.status === 'archived') return false;
    if (selectedCustomerFilter !== 'all' && p.customerId !== selectedCustomerFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.code.toLowerCase().includes(q) ||
      p.customerName.toLowerCase().includes(q)
    );
  });

  const filteredCustomers = customers.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.industry.toLowerCase().includes(q)
    );
  });

  const filteredScenarios = scenarios.filter((s) => {
    if (selectedCustomerFilter !== 'all' && s.customerId !== selectedCustomerFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      s.scenarioCode.toLowerCase().includes(q) ||
      s.industryDomain.toLowerCase().includes(q) ||
      s.primaryServiceName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border-default)] pb-5">
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)] tracking-tight">
              Customers &amp; Projects
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Create and govern client organizations, CMDB transformation engagements, SDLC boards and project team assignments.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {perms.canCreateCustomer && (
              <button
                type="button"
                onClick={openNewCustomer}
                className="ui-btn-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                <span>New Customer</span>
              </button>
            )}
            {(perms.canCreateProject || perms.canManageCmdbAndPdi) && (
              <button
                type="button"
                onClick={openNewScenario}
                className="ui-btn-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                <span>New Scenario</span>
              </button>
            )}
            {perms.canCreateProject && (
              <button
                type="button"
                onClick={() => openNewProject()}
                className="ui-btn-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Project</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter Bar & Segmented Tabs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Entity view"
            className="flex items-center gap-1 p-1 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl w-fit flex-wrap"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'projects'}
              onClick={() => setActiveTab('projects')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'projects'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              <span>Projects ({projects.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'customers'}
              onClick={() => setActiveTab('customers')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'customers'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Customers ({customers.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'scenarios'}
              onClick={() => setActiveTab('scenarios')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'scenarios'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Scenarios ({scenarios.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {(activeTab === 'projects' || activeTab === 'scenarios') && (
              <select
                aria-label="Filter by customer"
                value={selectedCustomerFilter}
                onChange={(e) => {
                  setSelectedCustomerFilter(e.target.value);
                  onCustomerFilterChange?.(e.target.value);
                }}
                className="ui-input rounded-lg px-3 py-2 text-xs"
              >
                <option value="all">All Customers ({customers.length})</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${activeTab}...`}
                className="ui-input rounded-lg pl-8 pr-3 py-2 text-xs w-56"
              />
            </div>
          </div>
        </div>

        {/* PROJECTS TABLE WITH FROZEN HEADER & PINNED LEFT PROJECT COLUMN */}
        {notice && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)] text-xs font-semibold"
          >
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="p-1">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {activeTab === 'projects' && archivedCount > 0 && (
          <label className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Show {archivedCount} archived project{archivedCount === 1 ? '' : 's'}
          </label>
        )}
        {activeTab === 'projects' && (
          <div className="ui-surface rounded-xl overflow-hidden">
            <div className="ui-table-scroll">
              <table className="ui-table text-left text-xs">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider">
                    <th className="is-pinned-left">Project &amp; Customer</th>
                    <th>Methodology / CSDM</th>
                    <th>Status &amp; Health</th>
                    <th className="text-right">Budget (EUR)</th>
                    <th className="text-right">SDLC Progress</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProjects.map((p) => {
                    const pct =
                      p.storyCount > 0 ? Math.round((p.completedStoryCount / p.storyCount) * 100) : 0;
                    const healthClass =
                      p.health === 'green'
                        ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                        : p.health === 'amber'
                          ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                          : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]';
                    return (
                      <tr
                        key={p.id}
                        onClick={() => onOpenProject(p.id)}
                        className="cursor-pointer transition-colors"
                      >
                        <td className="is-pinned-left">
                          <div className="font-bold text-[var(--color-text-primary)] flex items-center gap-1.5">
                            {p.name}
                          </div>
                          <div className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                            {p.code} · {p.customerName} · {p.startDate} to {p.targetEndDate}
                          </div>
                        </td>
                        <td className="text-[var(--color-text-primary)]">
                          <div className="font-semibold">{p.methodology}</div>
                          <div className="text-[11px] text-[var(--color-text-secondary)]">
                            Target: CSDM {p.targetCsdmStage}
                          </div>
                        </td>
                        <td>
                          <div className="capitalize font-semibold text-[var(--color-text-primary)]">
                            {p.status.replace('_', ' ')}
                          </div>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[11px] capitalize font-semibold ${healthClass}`}
                          >
                            Health: {p.health}
                          </span>
                        </td>
                        <td className="text-right font-mono tabular-nums font-semibold text-[var(--color-text-primary)]">
                          €{p.budgetUsd.toLocaleString()}
                        </td>
                        <td className="text-right">
                          <div className="font-mono tabular-nums font-semibold text-[var(--color-text-primary)]">
                            {p.completedStoryCount}/{p.storyCount} ({pct}%)
                          </div>
                          <div className="text-[11px] text-[var(--color-text-secondary)]">
                            {p.memberCount} members · {p.openRiskCount} risks
                          </div>
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-2">
                            {perms.canEditProject && (
                              <button
                                type="button"
                                onClick={(e) => openEditProject(p, e)}
                                className="ui-btn-secondary p-1.5 rounded-lg"
                                title="Edit Project Settings"
                                aria-label={`Edit ${p.name}`}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {perms.canManageSdlc && projects.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setClonePlanTarget(p);
                                }}
                                className="ui-btn-secondary p-1.5 rounded-lg"
                                title="Copy a plan from another project into this one"
                                aria-label={`Copy a plan into ${p.name}`}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDeleteRecord(p) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget({ kind: 'project', id: p.id });
                                }}
                                className="ui-btn-secondary p-1.5 rounded-lg text-[var(--color-danger-text)]"
                                title="Delete project"
                                aria-label={`Delete ${p.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenProject(p.id);
                              }}
                              className="ui-btn-primary inline-flex items-center gap-1 p-1.5 rounded-lg font-semibold"
                              title="Open project"
                              aria-label={`Open ${p.name}`}
                            >
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredProjects.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[var(--color-text-secondary)]">
                        No projects match your current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CUSTOMERS GRID */}
        {activeTab === 'customers' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredCustomers.map((c) => (
              <div
                key={c.id}
                className="ui-interactive rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono font-semibold text-[var(--color-link)]">
                        {c.code} · {c.tier}
                      </div>
                      <h3 className="text-base font-bold text-[var(--color-text-primary)] mt-0.5">
                        {c.name}
                      </h3>
                      {c.status === 'archived' && (
                        <div className="mt-1 flex gap-1.5">
                          <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                            Archived
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {perms.canCreateProject && (
                        <button
                          type="button"
                          onClick={() => openNewProject(c.id)}
                          className="ui-btn-secondary p-1.5 rounded-lg"
                          title="New project for this customer"
                          aria-label={`New project for ${c.name}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(perms.canEditCustomer || perms.canManageSdlc || perms.canManageCmdbAndPdi) && scenarios.some((s) => s.customerId !== c.id) && (
                        <button
                          type="button"
                          onClick={() => setCloneScenTarget(c)}
                          className="ui-btn-secondary p-1.5 rounded-lg"
                          title="Copy scenarios from another customer"
                          aria-label={`Copy scenarios into ${c.name}`}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {perms.canEditCustomer && (
                        <button
                          type="button"
                          onClick={() => openEditCustomer(c)}
                          className="ui-btn-secondary p-1.5 rounded-lg"
                          title="Edit Customer"
                          aria-label={`Edit ${c.name}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDeleteRecord(c) && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ kind: 'customer', id: c.id })}
                          className="ui-btn-secondary p-1.5 rounded-lg text-[var(--color-danger-text)]"
                          title="Delete customer"
                          aria-label={`Delete ${c.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-[var(--color-text-secondary)] mt-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {c.industry} · {c.region}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate font-mono text-[11px]">
                        {c.servicenowInstanceUrl || 'No ServiceNow URL linked'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-primary)] font-semibold uppercase">
                        {(c.isolationTier || 'shared_rls').replace(/_/g, ' ')}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                        {c.dataResidencyRegion || c.region}
                      </span>
                      {(c.regulatoryFrameworks || ['GDPR']).slice(0, 4).map((fw) => (
                        <span
                          key={fw}
                          className="px-1.5 py-0.5 rounded bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold"
                        >
                          {fw}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                  <div className="pt-3 border-t border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-[var(--color-text-secondary)]">
                      Sponsor:{' '}
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {c.primaryContactName || 'Unassigned'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openCustomerInstances(c)}
                        className="text-[var(--color-action-primary)] hover:underline font-semibold font-mono tabular-nums text-[11px] flex items-center gap-1"
                      >
                        <Server className="w-3 h-3" />
                        <span>{instances.filter((i) => i.customerId === c.id).length} Instance{instances.filter((i) => i.customerId === c.id).length === 1 ? '' : 's'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCustomerFilter(c.id);
                          setActiveTab('scenarios');
                        }}
                        className="text-[var(--color-text-secondary)] hover:text-[var(--color-link)] font-mono tabular-nums text-[11px]"
                      >
                        {scenarios.filter((s) => s.customerId === c.id).length} Scenarios
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCustomerFilter(c.id);
                          setActiveTab('projects');
                        }}
                        className="text-[var(--color-link)] hover:underline font-semibold font-mono tabular-nums"
                      >
                        {c.projectCount} Project{c.projectCount === 1 ? '' : 's'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        )}

        {/* SCENARIOS VIEW ACROSS ALL 5 ENTERPRISE CUSTOMERS */}
        {activeTab === 'scenarios' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredScenarios.map((scen) => {
                const cust = customers.find((c) => c.id === scen.customerId);
                return (
                  <div
                    key={scen.id}
                    className="ui-surface rounded-xl p-5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                            <span className="font-bold text-[var(--color-link)]">{scen.scenarioCode}</span>
                            <span className="text-[var(--color-border-strong)]">·</span>
                            <span className="font-semibold text-[var(--color-text-primary)]">
                              {cust ? `${cust.name} (${cust.code})` : scen.customerId}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[10px] text-[var(--color-text-secondary)]">
                              CSDM {scen.targetStage}
                            </span>
                            <ScenarioKindBadge scenario={scen} />
                          </div>
                          <h3 className="text-sm font-bold text-[var(--color-text-primary)] mt-1">
                            {scen.title}
                          </h3>
                        </div>
                        <select
                          aria-label={`Status for ${scen.title}`}
                          value={scen.status}
                          onChange={(e) =>
                            handleUpdateScenarioStatus(
                              scen.id,
                              e.target.value as 'planned' | 'active' | 'validated',
                            )
                          }
                          className="ui-input rounded-lg px-2 py-1 text-[11px] font-semibold capitalize shrink-0"
                        >
                          <option value="planned">Planned</option>
                          <option value="active">Active</option>
                          <option value="validated">Validated</option>
                        </select>
                      </div>

                      <div className="text-[11px] text-[var(--color-text-secondary)]">
                        Industry: <strong className="text-[var(--color-text-primary)]">{scen.industryDomain}</strong> · Primary Service:{' '}
                        <span className="font-mono text-[var(--color-link)]">{scen.primaryServiceName}</span>
                      </div>

                      <p className="text-xs text-[var(--color-text-primary)] leading-relaxed">
                        {scen.description}
                      </p>

                      {scen.expectedOutcome && (
                        <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[11px] text-[var(--color-text-secondary)] flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0 mt-0.5" />
                          <span>
                            <strong className="text-[var(--color-text-primary)]">Target Outcome: </strong>
                            {scen.expectedOutcome}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1">
                        {scen.linkedTables.map((tbl) => (
                          <span
                            key={tbl}
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)]"
                          >
                            {tbl}
                          </span>
                        ))}
                      </div>
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[10px] uppercase font-bold text-[var(--color-warning-text)]">
                          {scen.priority} priority
                        </span>
                        {scenarioRunData && (
                          <RunScenarioButton
                            runnable={inferScenarioKind(scen) !== 'not_runnable'}
                            onClick={() => setRunScenarioId(scen.id)}
                          />
                        )}
                      </span>
                    </div>
                  </div>
                );
              })}
              {runScenarioId && scenarioRunData && (() => {
                const scen = scenarios.find((x) => x.id === runScenarioId);
                return scen ? (
                  <ScenarioRunPanel
                    scenario={scen}
                    data={scenarioRunData}
                    onClose={() => setRunScenarioId(null)}
                    onInspectCi={onInspectCi ? (ci) => { setRunScenarioId(null); onInspectCi(ci); } : undefined}
                  />
                ) : null;
              })()}
              {filteredScenarios.length === 0 && (
                <div className="col-span-full ui-surface rounded-xl p-8 text-center text-xs text-[var(--color-text-secondary)]">
                  No scenarios match your current customer or search filter.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {deleteTarget && (
        <DeleteRecordDialog
          kind={deleteTarget.kind}
          id={deleteTarget.id}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setDeleteTarget(null);
            setNotice(deleteTarget.kind === 'customer' ? 'Customer and its projects deleted.' : 'Project deleted.');
            if (deleteTarget.kind === 'customer' && selectedCustomerFilter === deleteTarget.id) {
              setSelectedCustomerFilter('all');
              onCustomerFilterChange?.('all');
            }
            void onDataChanged();
          }}
        />
      )}
      {clonePlanTarget && (
        <ClonePlanDialog
          target={clonePlanTarget}
          projects={projects}
          onClose={() => setClonePlanTarget(null)}
          onDone={(summary) => {
            setNotice(`Copied into ${clonePlanTarget.name}: ${summary}.`);
            setClonePlanTarget(null);
            void onDataChanged();
          }}
        />
      )}
      {cloneScenTarget && (
        <CloneScenariosDialog
          target={cloneScenTarget}
          customers={customers}
          scenarios={scenarios}
          onClose={() => setCloneScenTarget(null)}
          onDone={(n) => {
            setNotice(`Copied ${n} scenario${n === 1 ? '' : 's'} into ${cloneScenTarget.name}.`);
            setCloneScenTarget(null);
            void onDataChanged();
          }}
        />
      )}

      {/* CREATE / EDIT CUSTOMER MODAL */}
      {customerModalOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingCustomerId ? 'Edit Customer Organization' : 'Create Customer Organization'}
        >
          <div className="ui-surface rounded-2xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                {editingCustomerId ? 'Edit Customer Organization' : 'Create Customer Organization'}
              </h2>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="mb-3 text-xs text-[var(--color-danger-text)] bg-[var(--color-danger-bg)] p-2.5 rounded-lg">
                {error}
              </div>
            )}
            <form onSubmit={(e) => { e.preventDefault(); void customerSave.flush(); }} className="space-y-3 text-xs">
              <div className="flex justify-end -mt-2">
                <AutosaveStatus
                  status={customerSave}
                  idleHint={editingCustomerId || customerSave.recordId ? undefined : 'Enter a name and industry to create the customer'}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Organization Name
                  </label>
                  <input
                    required
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(customerSave, 'name')}
                  />
                  <FieldError status={customerSave} field="name" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Customer Code
                  </label>
                  <input
                    value={custCode}
                    onChange={(e) => setCustCode(e.target.value)}
                    placeholder="CUST-ACME"
                    className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(customerSave, 'code')}
                  />
                  <FieldError status={customerSave} field="code" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Industry
                  </label>
                  <input
                    required
                    value={custIndustry}
                    onChange={(e) => setCustIndustry(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(customerSave, 'industry')}
                  />
                  <FieldError status={customerSave} field="industry" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Region
                  </label>
                  <input
                    value={custRegion}
                    onChange={(e) => setCustRegion(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(customerSave, 'region')}
                  />
                  <FieldError status={customerSave} field="region" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Tier
                  </label>
                  <select
                    value={custTier}
                    onChange={(e) => setCustTier(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  >
                    <option value="Strategic">Strategic</option>
                    <option value="Enterprise">Enterprise</option>
                    <option value="Mid-Market">Mid-Market</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Primary Contact Name
                  </label>
                  <input
                    value={custContactName}
                    onChange={(e) => setCustContactName(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(customerSave, 'primaryContactName')}
                  />
                  <FieldError status={customerSave} field="primaryContactName" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Primary Contact Email
                  </label>
                  <input
                    type="email"
                    value={custContactEmail}
                    onChange={(e) => setCustContactEmail(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(customerSave, 'primaryContactEmail')}
                  />
                  <FieldError status={customerSave} field="primaryContactEmail" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    ServiceNow Instance URL
                  </label>
                  <input
                    value={custSnUrl}
                    onChange={(e) => setCustSnUrl(e.target.value)}
                    disabled={!perms.canConfigureServiceNowInstances}
                    placeholder={
                      perms.canConfigureServiceNowInstances
                        ? 'https://instance.service-now.com'
                        : 'Managed by System Administrator in Admin › ServiceNow'
                    }
                    className={"ui-input w-full rounded-lg px-3 py-2 font-mono disabled:opacity-60" + fieldErrorClass(customerSave, 'servicenowInstanceUrl')}
                  />
                  {!perms.canConfigureServiceNowInstances && (
                    <span className="text-[10px] text-[var(--color-text-secondary)] mt-0.5 block">
                      Only System Administrators configure ServiceNow instance URLs.
                    </span>
                  )}
                  <FieldError status={customerSave} field="servicenowInstanceUrl" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Status
                  </label>
                  <select
                    value={custStatus}
                    onChange={(e) => setCustStatus(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  >
                    <option value="active">Active</option>
                    <option value="onboarding">Onboarding</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] p-3 space-y-2.5">
                <div className="font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                  <span>Sector Compliance &amp; Database Isolation Tier</span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-medium text-[var(--color-text-secondary)] mb-1">
                      Sector
                    </label>
                    <select
                      value={custSector}
                      onChange={(e) => {
                        const sec = e.target.value as ComplianceSector;
                        setCustSector(sec);
                        if (sec === 'financial_services' || sec === 'energy_utilities') {
                          setCustIsolationTier('dedicated_database');
                        } else if (sec === 'healthcare' || sec === 'public_sector') {
                          setCustIsolationTier('dedicated_schema');
                        }
                      }}
                      className="ui-input w-full rounded-lg px-2.5 py-1.5"
                    >
                      <option value="financial_services">Financial Services</option>
                      <option value="healthcare">Healthcare</option>
                      <option value="energy_utilities">Energy &amp; Utilities</option>
                      <option value="telecom_digital">Telecom &amp; Digital</option>
                      <option value="public_sector">Public Sector</option>
                      <option value="retail_commerce">Retail &amp; Commerce</option>
                      <option value="general_enterprise">General Enterprise</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--color-text-secondary)] mb-1">
                      Isolation Tier
                    </label>
                    <select
                      value={custIsolationTier}
                      onChange={(e) => setCustIsolationTier(e.target.value as CustomerIsolationTier)}
                      className="ui-input w-full rounded-lg px-2.5 py-1.5"
                    >
                      <option value="shared_rls">Shared PG + Strict RLS</option>
                      <option value="dedicated_schema">Dedicated Schema</option>
                      <option value="dedicated_database">Dedicated Database</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--color-text-secondary)] mb-1">
                      Residency Region
                    </label>
                    <input
                      value={custResidency}
                      onChange={(e) => setCustResidency(e.target.value)}
                      placeholder="westeurope"
                      className="ui-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                </div>
                <div>
                  <span className="block font-medium text-[var(--color-text-secondary)] mb-1">
                    Regulatory Frameworks
                  </span>
                  <div className="flex flex-wrap gap-3">
                    {['GDPR', 'DORA', 'NIS2', 'NIST', 'EU AI Act'].map((fw) => {
                      const checked = custFrameworks.includes(fw);
                      return (
                        <label key={fw} className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setCustFrameworks([...custFrameworks, fw]);
                              } else {
                                setCustFrameworks(custFrameworks.filter((x) => x !== fw));
                              }
                            }}
                          />
                          <span>{fw}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--color-border-default)]">
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(false)}
                  className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold"
                >
                  Close
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE / EDIT PROJECT MODAL */}
      {projectModalOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingProjectId ? 'Edit Project Engagement' : 'Create Customer Project'}
        >
          <div className="ui-surface rounded-2xl w-full max-w-xl p-6 max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                {editingProjectId ? 'Edit Project Engagement' : 'Create Customer Project'}
              </h2>
              <button
                type="button"
                onClick={() => setProjectModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="mb-3 text-xs text-[var(--color-danger-text)] bg-[var(--color-danger-bg)] p-2.5 rounded-lg">
                {error}
              </div>
            )}
            <form onSubmit={(e) => { e.preventDefault(); void projectSave.flush(); }} className="space-y-3 text-xs">
              <div className="flex justify-end -mt-2">
                <AutosaveStatus
                  status={projectSave}
                  idleHint={projectId ? undefined : 'Choose a customer and enter a name to create the project'}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Customer
                  </label>
                  <select
                    required
                    disabled={Boolean(projectId)}
                    value={projCustomerId}
                    onChange={(e) => setProjCustomerId(e.target.value)}
                    className="ui-input w-full rounded-lg px-3 py-2 disabled:opacity-60"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Project Code
                  </label>
                  <input
                    value={projCode}
                    onChange={(e) => setProjCode(e.target.value)}
                    placeholder="PRJ-CSDM-2027"
                    className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(projectSave, 'code')}
                  />
                  <FieldError status={projectSave} field="code" />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Project Name
                </label>
                <input
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="CSDM 5.0 Service Mapping & IRE Hardening"
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(projectSave, 'name')}
                />
                <FieldError status={projectSave} field="name" />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Description / Delivery Objective
                </label>
                <textarea
                  rows={2}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2 resize-none" + fieldErrorClass(projectSave, 'description')}
                />
                <FieldError status={projectSave} field="description" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    SDLC Methodology
                  </label>
                  <select
                    value={projMethod}
                    onChange={(e) => setProjMethod(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="Scrum">Scrum</option>
                    <option value="Kanban">Kanban</option>
                    <option value="Hybrid">Hybrid</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Target CSDM
                  </label>
                  <select
                    value={projStage}
                    onChange={(e) => setProjStage(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="Crawl">Crawl</option>
                    <option value="Walk">Walk</option>
                    <option value="Run">Run</option>
                    <option value="Fly">Fly</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Status
                  </label>
                  <select
                    value={projStatus}
                    onChange={(e) => setProjStatus(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="planning">Planning</option>
                    <option value="active">Active</option>
                    <option value="on_hold">On Hold</option>
                    <option value="completed">Completed</option>
                    <option value="archived">Archived (hidden from the list)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Health
                  </label>
                  <select
                    value={projHealth}
                    onChange={(e) => setProjHealth(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="green">Green</option>
                    <option value="amber">Amber</option>
                    <option value="red">Red</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={projStart}
                    onChange={(e) => setProjStart(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(projectSave, 'startDate')}
                  />
                  <FieldError status={projectSave} field="startDate" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Target End Date
                  </label>
                  <input
                    type="date"
                    value={projEnd}
                    onChange={(e) => setProjEnd(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(projectSave, 'targetEndDate')}
                  />
                  <FieldError status={projectSave} field="targetEndDate" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Budget (EUR)
                  </label>
                  <input
                    type="number"
                    value={projBudget}
                    onChange={(e) => setProjBudget(e.target.value)}
                    className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(projectSave, 'budgetUsd')}
                  />
                  <FieldError status={projectSave} field="budgetUsd" />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Project Manager
                </label>
                <select
                  value={projManagerId}
                  onChange={(e) => setProjManagerId(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(projectSave, 'managerId')}
                >
                  {users
                    .filter((u) => u.role === 'project_manager' || u.role === 'admin')
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.email})
                      </option>
                    ))}
                </select>
                <FieldError status={projectSave} field="managerId" />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--color-border-default)]">
                <button
                  type="button"
                  onClick={() => setProjectModalOpen(false)}
                  className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold"
                >
                  Close
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE SCENARIO MODAL */}
      {scenarioModalOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create Customer CMDB/CSDM Scenario"
        >
          <div className="ui-surface rounded-2xl w-full max-w-xl p-6 max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                Add Customer CMDB / CSDM Scenario
              </h2>
              <button
                type="button"
                onClick={() => setScenarioModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="mb-3 text-xs text-[var(--color-danger-text)] bg-[var(--color-danger-bg)] p-2.5 rounded-lg">
                {error}
              </div>
            )}
            <form onSubmit={(e) => { e.preventDefault(); void scenarioSave.flush(); }} className="space-y-3 text-xs">
              <div className="flex justify-end -mt-2">
                <AutosaveStatus
                  status={scenarioSave}
                  idleHint={scenarioSave.recordId ? undefined : 'Enter a title and description to create the scenario'}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Customer Organization
                  </label>
                  <select
                    required
                    disabled={Boolean(scenarioSave.recordId)}
                    value={scenCustomerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setScenCustomerId(nextId);
                      const matched = customers.find((c) => c.id === nextId);
                      if (matched) setScenIndustry(matched.industry);
                    }}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Industry Domain
                  </label>
                  <input
                    required
                    value={scenIndustry}
                    onChange={(e) => setScenIndustry(e.target.value)}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Scenario Title
                </label>
                <input
                  required
                  value={scenTitle}
                  onChange={(e) => setScenTitle(e.target.value)}
                  placeholder="Omnichannel Checkout Blast Radius & Problem Linkage"
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(scenarioSave, 'title')}
                />
                <FieldError status={scenarioSave} field="title" />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Primary Service Name
                  </label>
                  <input
                    required
                    value={scenService}
                    onChange={(e) => setScenService(e.target.value)}
                    placeholder="Omnichannel Retail Checkout"
                    className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(scenarioSave, 'primaryServiceName')}
                  />
                  <FieldError status={scenarioSave} field="primaryServiceName" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Target CSDM Stage
                  </label>
                  <select
                    value={scenStage}
                    onChange={(e) => setScenStage(e.target.value as any)}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  >
                    <option value="Crawl">Crawl</option>
                    <option value="Walk">Walk</option>
                    <option value="Run">Run</option>
                    <option value="Fly">Fly</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Priority
                  </label>
                  <select
                    value={scenPriority}
                    onChange={(e) => setScenPriority(e.target.value as StoryPriority)}
                    className="ui-input w-full rounded-lg px-3 py-2"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  CSDM Focus Pillar
                </label>
                <input
                  required
                  value={scenFocus}
                  onChange={(e) => setScenFocus(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(scenarioSave, 'csdmFocus')}
                />
                <FieldError status={scenarioSave} field="csdmFocus" />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Linked ServiceNow Tables (comma-separated)
                </label>
                <input
                  value={scenTables}
                  onChange={(e) => setScenTables(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(scenarioSave, 'linkedTables')}
                />
                <FieldError status={scenarioSave} field="linkedTables" />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Scenario Description
                </label>
                <textarea
                  rows={2}
                  required
                  value={scenDesc}
                  onChange={(e) => setScenDesc(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2 resize-none" + fieldErrorClass(scenarioSave, 'description')}
                />
                <FieldError status={scenarioSave} field="description" />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Expected Governance / AI Outcome
                </label>
                <input
                  value={scenOutcome}
                  onChange={(e) => setScenOutcome(e.target.value)}
                  placeholder="Zero orphan infra CIs + KB resolution runbook linked"
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(scenarioSave, 'expectedOutcome')}
                />
                <FieldError status={scenarioSave} field="expectedOutcome" />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--color-border-default)]">
                <button
                  type="button"
                  onClick={() => setScenarioModalOpen(false)}
                  className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold"
                >
                  Close
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CUSTOMER SERVICENOW INSTANCES MODAL */}
      {instanceModalCustomer && (() => {
        const custInstances = instances
          .filter((i) => i.customerId === instanceModalCustomer.id)
          .filter((inst, idx, arr) => arr.findIndex((x) => x.id === inst.id) === idx);
        return (
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`ServiceNow Instances for ${instanceModalCustomer.name}`}
          >
            <div className="ui-surface rounded-2xl w-full max-w-2xl p-6 max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto space-y-4 text-xs">
              <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border-default)] pb-3">
                <div>
                  <div className="text-[11px] font-mono text-[var(--color-link)] font-semibold">
                    {instanceModalCustomer.code} · ServiceNow Instance Status
                  </div>
                  <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                    {instanceModalCustomer.name} Instances ({custInstances.length})
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {perms.canConfigureServiceNowInstances && onOpenAdminServiceNow && (
                    <button
                      type="button"
                      onClick={() => {
                        setInstanceModalCustomer(null);
                        onOpenAdminServiceNow();
                      }}
                      className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold"
                    >
                      Manage in Admin › ServiceNow
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInstanceModalCustomer(null)}
                    className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                    aria-label="Close instances modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {instError && (
                <div className="p-2.5 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
                  {instError}
                </div>
              )}

              {custInstances.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-6 text-center text-[var(--color-text-secondary)]">
                  No ServiceNow instances configured for {instanceModalCustomer.name} yet. Only System Administrators can register ServiceNow connections in Admin › ServiceNow Setup.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {custInstances.map((inst) => {
                    const testRes = testResults[inst.id];
                    const isTesting = testingInstId === inst.id;
                    return (
                      <div
                        key={inst.id}
                        className="rounded-xl border border-[var(--color-border-default)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-sm text-[var(--color-text-primary)]">{inst.name}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                              {inst.environmentType.toUpperCase()} · {inst.releaseFamily}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-[var(--color-link)] truncate">
                            {inst.instanceHost}
                          </div>
                          <div className="text-[10px] text-[var(--color-text-secondary)]">
                            Auth: {inst.authMethod.replace(/_/g, ' ')} · Last scan: {inst.lastScannedAt || 'Never'}
                          </div>
                          {testRes && (
                            <div
                              className={`text-[10px] font-mono px-2 py-0.5 rounded inline-block ${
                                testRes.ok
                                  ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                                  : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                              }`}
                            >
                              {testRes.ok
                                ? `Reachable (${testRes.latencyMs}ms · ${testRes.releaseFamily || 'SN'} · ${(testRes.totalCis ?? 0).toLocaleString()} CIs${typeof testRes.policyActionsCount === 'number' ? ` · ${testRes.policyActionsCount} policy checks` : ''})`
                                : testRes.message}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <ServiceNowConnectionBadge
                            pdiConfig={INITIAL_PDI_CONFIG}
                            activeInstance={inst}
                            compact
                            showHost={false}
                            busy={isTesting}
                            onTestConnection={() => void handleTestCustomerInstance(inst.id)}
                            onConnect={() => void handleTestCustomerInstance(inst.id)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
