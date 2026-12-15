import React, { useState } from 'react';
import {
  Search,
  CalendarClock,
  CheckCircle2,
  ArrowRight,
  AlertTriangle,
  BookOpen,
  Scale,
} from 'lucide-react';
import {
  ActionPlanRecord,
  ProjectRiskRecord,
  StoryRecord,
  EnterpriseUser,
} from '../../types/enterprise';
import { ProjectSummary, updateActionPlan } from '../../services/enterpriseApi';

const CSDM_GLOSSARY = [
  { term: 'CSDM 5.0', domain: 'Framework', definition: 'ServiceNow Common Service Data Model prescribing standard CMDB tables and relationships across the Foundation, Ideation & Strategy, Design & Planning, Build & Integration, Service Delivery and Service Consumption domains (plus Manage Portfolio). AI assets are modeled inside these domains, not as a separate domain.' },
  { term: 'Service Instance vs. Application Service', domain: 'CSDM 4 → 5 Drift', definition: 'In CSDM 5, Service Instance is the new parent label over Application Service (cmdb_ci_service_auto / discovered), though underlying tables are unchanged, no Service Instance creation UI ships yet and new Service Instance types are excluded from Event Impact Analysis.' },
  { term: 'Technology Management Service', domain: 'CSDM 4 → 5 Drift', definition: 'CSDM 5 label replacing Technical Service (cmdb_ci_service_technical) and Technical Service Offering; audit legacy records to separate true infrastructure platform services from app services and support groups.' },
  { term: 'Digital Product vs. Business Application', domain: 'CSDM 4 → 5 Drift', definition: 'Business Application (cmdb_ci_business_app) & Application Owner shift semantically toward Digital Product & Digital Portfolio Owner while underlying table names remain unchanged.' },
  { term: 'Consumes::Consumed by vs. Uses::Used by', domain: 'Paper vs. Product', definition: 'CSDM 5 white paper documents Uses::Used by from Business Application to Application Service, whereas ServiceNow product EA/SPM still relies on Consumes::Consumed by unless updated on your release.' },
  { term: 'PI 2.0 & Life Cycle Stage / Status', domain: 'CSDM 5 Life Cycle', definition: 'Replaces ~8 legacy status attributes (install_status, operational_status) with life_cycle_stage and life_cycle_stage_status. Ongoing sync stops after Xanadu and disabling PI 2.0 risks irreversible data loss.' },
  { term: 'IRE (Identification & Reconciliation Engine)', domain: 'Governance', definition: 'Centralized ServiceNow framework that uniquely identifies incoming CI payloads across multi-source feeds and resolves attribute conflicts via precedence and Data Refresh rules.' },
  { term: '3Cs CMDB Health vs. Use-Case Truth', domain: 'Operations', definition: 'Completeness, Correctness and Compliance metrics must be paired with actual Incident/Change/KB CI association metrics to detect Watermelon Effects (green fields hiding inaccurate relationships or ghost ownership).' },
  { term: 'SIAM (Service Integration & Management)', domain: 'Governance', definition: 'Multi-provider governance discipline coordinating external vendors, discovery feeds and end-to-end SLA/XLA accountability.' },
  { term: 'SBOM & AI Digital Asset (cmdb_ci_function_ai)', domain: 'CSDM 5.0 AI', definition: 'Software Bill of Materials (sn_sbom_doc, sn_sbom_component) and governed AI assets tracked via cmdb_ci_function_ai (consumed), cmdb_ci_appl_ai_application (self-hosted) and the alm_ai_*_digital_asset asset tables. Prompts and datasets have digital assets and product models but no CI class.' },
];

const STANDARDS_LIST = [
  { name: 'ServiceNow CSDM 5.0', category: 'Data Architecture', coverage: 'Foundation, Ideation & Strategy, Design & Planning, Build & Integration, Service Delivery, Service Consumption', status: 'Active Standard' },
  { name: 'ITIL (Version 5) & SIAM Governance', category: 'Service Management', coverage: 'Multi-provider reconciliation, change enablement, SLA/XLA service attribution', status: 'Active Standard' },
  { name: 'DORA (EU Digital Operational Resilience Act)', category: 'Regulatory Compliance', coverage: 'ICT third-party dependency mapping, blast-radius testing and audit evidence packs', status: 'Mapped to Phase 4' },
  { name: 'ISO/IEC 27001 & 22301', category: 'Security & Continuity', coverage: 'Configuration asset inventory, RBAC least-privilege controls and 2FA enforcement', status: 'Aligned (not certified)' },
  { name: 'NIST AI RMF (Govern function)', category: 'AI Governance', coverage: 'Named human accountability owner on AI assets; AI output grounded on scanned data and reviewed by a human', status: 'Aligned (not certified)' },
];

interface PortfolioLibraryViewProps {
  mode: 'upcoming_activities' | 'action_plans' | 'pipeline_board' | 'risk_heatmap' | 'standards' | 'glossary';
  projects: ProjectSummary[];
  stories: StoryRecord[];
  risks: ProjectRiskRecord[];
  actionPlans: ActionPlanRecord[];
  users: EnterpriseUser[];
  onOpenProject: (projectId: string) => void;
  onDataChanged: () => Promise<void>;
}

export const PortfolioLibraryView: React.FC<PortfolioLibraryViewProps> = ({
  mode,
  projects,
  stories,
  risks,
  actionPlans,
  users,
  onOpenProject,
  onDataChanged,
}) => {
  const [glossarySearch, setGlossarySearch] = useState('');

  const userName = (id: string | null) => users.find((u) => u.id === id)?.fullName || 'Unassigned';
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name || 'Project';

  if (mode === 'upcoming_activities') {
    const upcomingStories = [...stories]
      .filter((s) => s.status !== 'done')
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));

    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Upcoming Activities &amp; Deliverables
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Consolidated schedule of open SDLC stories, deliverables and remediation deadlines across your projects.
            </p>
          </div>
          <div className="space-y-3">
            {upcomingStories.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onOpenProject(st.projectId)}
                className="ui-interactive w-full text-left px-5 py-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
                    {st.storyKey} · {st.priority.toUpperCase()} · {projectName(st.projectId)}
                  </div>
                  <div className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">
                    {st.title}
                  </div>
                  <div className="text-xs text-[var(--color-text-secondary)] mt-1">
                    Owner: {userName(st.assigneeId)} · Stage: {st.status.replace('_', ' ')} · Epic: {st.epic}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs font-mono tabular-nums text-[var(--color-text-secondary)]">
                  <CalendarClock className="w-4 h-4 text-[var(--color-action-primary)]" />
                  <span>{st.dueDate || 'No due date'}</span>
                  <ArrowRight className="w-4 h-4 text-[var(--color-action-primary)]" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'action_plans') {
    const handleCycleStatus = async (ap: ActionPlanRecord) => {
      const next = ap.status === 'open' ? 'in_progress' : ap.status === 'in_progress' ? 'completed' : 'open';
      await updateActionPlan(ap.id, { status: next });
      await onDataChanged();
    };

    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Remediation Action Plan
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Track cross-project CMDB data quality, IRE reconciliation and Azure migration action items. Click a status button to advance progress.
            </p>
          </div>

          <div className="ui-surface rounded-xl overflow-hidden">
            <div className="ui-table-scroll">
              <table className="ui-table text-left text-xs">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider">
                    <th className="is-pinned-left">Action Item</th>
                    <th>Project / Table Ref</th>
                    <th>Owner</th>
                    <th>Due Date</th>
                    <th className="text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {actionPlans.map((ap) => (
                    <tr key={ap.id} className="transition-colors">
                      <td className="is-pinned-left">
                        <div className="font-bold text-[var(--color-text-primary)]">{ap.title}</div>
                        <div className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                          {ap.category} · Priority: {ap.priority}
                        </div>
                      </td>
                      <td>
                        <div className="font-semibold text-[var(--color-text-primary)]">
                          {projectName(ap.projectId)}
                        </div>
                        <div className="font-mono text-[11px] text-[var(--color-link)]">
                          {ap.csdmTableRef}
                        </div>
                      </td>
                      <td className="text-[var(--color-text-primary)]">{userName(ap.ownerId)}</td>
                      <td className="font-mono tabular-nums text-[var(--color-text-secondary)]">
                        {ap.dueDate}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => handleCycleStatus(ap)}
                          className={`px-3 py-1 rounded-lg font-semibold capitalize transition ${
                            ap.status === 'completed'
                              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                              : ap.status === 'in_progress'
                                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                                : 'ui-btn-secondary'
                          }`}
                        >
                          {ap.status.replace('_', ' ')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'pipeline_board') {
    const cols: Array<{ key: 'planning' | 'active' | 'on_hold' | 'completed'; label: string }> = [
      { key: 'planning', label: 'Planning & Discovery' },
      { key: 'active', label: 'Active Delivery' },
      { key: 'on_hold', label: 'On Hold / Blocked' },
      { key: 'completed', label: 'Completed & Handover' },
    ];
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Portfolio Pipeline Board
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              End-to-end delivery stage view across all customer CSDM 5.0 engagements.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {cols.map((col) => {
              const items = projects.filter((p) => p.status === col.key);
              return (
                <div key={col.key} className="ui-surface rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-2.5">
                    <span className="text-xs font-bold text-[var(--color-text-primary)]">
                      {col.label}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-bold text-[var(--color-link)]">
                      {items.length}
                    </span>
                  </div>
                  {items.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onOpenProject(p.id)}
                      className="ui-interactive w-full text-left p-3.5 rounded-xl space-y-1.5"
                    >
                      <div className="text-[11px] font-mono font-semibold text-[var(--color-link)]">
                        {p.code} · {p.customerName}
                      </div>
                      <div className="text-xs font-bold text-[var(--color-text-primary)] leading-snug">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">
                        {p.methodology} · CSDM {p.targetCsdmStage} · €{p.budgetUsd.toLocaleString()}
                      </div>
                    </button>
                  ))}
                  {items.length === 0 && (
                    <div className="text-xs text-[var(--color-text-secondary)] py-6 text-center">
                      No engagements in stage
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'risk_heatmap') {
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Enterprise Risk Heatmap (5×5 Matrix)
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Likelihood vs. Impact severity distribution across all active customer CMDB &amp; SIAM risk registers.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 5x5 Matrix */}
            <div className="ui-surface rounded-xl p-5">
              <div className="text-xs font-bold text-[var(--color-text-primary)] mb-3">
                Likelihood (Y-Axis) × Impact (X-Axis)
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[5, 4, 3, 2, 1].map((likelihood) =>
                  [1, 2, 3, 4, 5].map((impact) => {
                    const score = likelihood * impact;
                    const cellRisks = risks.filter(
                      (r) => r.likelihood === likelihood && r.impact === impact && r.status !== 'closed',
                    );
                    const cellBg =
                      score >= 15
                        ? 'bg-[var(--color-danger-bg)] border-[var(--color-danger-text)]/30 text-[var(--color-danger-text)]'
                        : score >= 8
                          ? 'bg-[var(--color-warning-bg)] border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)]'
                          : 'bg-[var(--color-success-bg)] border-[var(--color-border-default)] text-[var(--color-success-text)]';
                    return (
                      <div
                        key={`${likelihood}-${impact}`}
                        className={`h-16 rounded-lg border p-2 flex flex-col justify-between ${cellBg}`}
                      >
                        <div className="text-[10px] font-mono opacity-80">
                          L{likelihood}·I{impact}
                        </div>
                        <div className="text-xs font-mono tabular-nums font-bold">
                          {cellRisks.length > 0 ? `${cellRisks.length} Risk${cellRisks.length > 1 ? 's' : ''}` : '—'}
                        </div>
                      </div>
                    );
                  }),
                )}
              </div>
            </div>

            {/* Risk Register List */}
            <div className="ui-surface rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--color-border-default)] font-bold text-sm text-[var(--color-text-primary)] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--color-warning-text)]" />
                <span>Active Portfolio Risks ({risks.length})</span>
              </div>
              <div className="p-3 space-y-2.5">
                {risks.map((rk) => (
                  <button
                    key={rk.id}
                    type="button"
                    onClick={() => onOpenProject(rk.projectId)}
                    className="ui-interactive w-full text-left px-4 py-3 rounded-xl"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-[var(--color-warning-text)]">
                        {rk.riskKey} · Score {rk.severityScore}/25
                      </span>
                      <span className="text-[var(--color-text-secondary)] capitalize font-medium">
                        {rk.status}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">
                      {rk.title}
                    </div>
                    <div className="text-xs text-[var(--color-text-secondary)] mt-1">
                      {rk.mitigationPlan}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'standards') {
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
            <Scale className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                Standards &amp; Governance Frameworks
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Authoritative industry frameworks embedded across CMDB diagnostics, SDLC phases and AI Guardrails.
              </p>
            </div>
          </div>
          <div className="ui-surface rounded-xl divide-y divide-[var(--color-border-default)]">
            {STANDARDS_LIST.map((st) => (
              <div key={st.name} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-[var(--color-text-primary)]">{st.name}</div>
                  <div className="text-xs text-[var(--color-text-secondary)] mt-1">{st.coverage}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs text-[var(--color-text-secondary)]">{st.category}</div>
                  <div className="text-xs text-[var(--color-link)] font-semibold flex items-center gap-1 justify-end mt-0.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{st.status}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Glossary
  const filteredGlossary = CSDM_GLOSSARY.filter(
    (g) =>
      g.term.toLowerCase().includes(glossarySearch.toLowerCase()) ||
      g.definition.toLowerCase().includes(glossarySearch.toLowerCase()),
  );

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                CSDM 5.0 &amp; CMDB Glossary
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Standardized definitions across Enterprise Architecture, SIAM, ITIL 5 and ServiceNow CMDB classes.
              </p>
            </div>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={glossarySearch}
              onChange={(e) => setGlossarySearch(e.target.value)}
              placeholder="Search terminology..."
              className="ui-input rounded-lg pl-8 pr-3 py-2 text-xs w-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredGlossary.map((item) => (
            <div key={item.term} className="ui-surface rounded-xl p-5">
              <div className="text-[11px] font-semibold text-[var(--color-link)]">{item.domain}</div>
              <h3 className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">{item.term}</h3>
              <p className="text-xs text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                {item.definition}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
