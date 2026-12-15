import React from 'react';
import type {
  CiRelationship,
  ConfigurationItem,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import type {
  ActionPlanRecord,
  EnterpriseUser,
  ProjectRecord,
  WorkspaceSectionView,
} from '../../types/enterprise';
import { ROLE_PERMISSIONS_MATRIX } from '../../types/enterprise';
import type { DrillTarget } from '../../services/executiveInsights';
import { WorkspaceHubTabs, type WorkspaceHubTab } from '../layout/WorkspaceHubTabs';
import { ExecutiveDashboard } from '../dashboard/ExecutiveDashboard';
import { ValueCaseView } from '../value/ValueCaseView';
import { BenchmarksView, RegulatoryEvidenceView } from './AssuranceViews';
import type { SafeServiceNowInstance } from '../../services/platformApi';

export type AssuranceHubView = 'overview' | 'benchmarks' | 'value_case' | 'regulatory_evidence';

interface AssuranceHubProps {
  activeView: AssuranceHubView;
  overviewMode: 'executive' | 'operator';
  onChangeOverviewMode: (mode: 'executive' | 'operator') => void;
  renderOperatorDetail: () => React.ReactNode;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData: PdiOperationalData;
  pdiConfig: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  connectingPdi?: boolean;
  dedupTasks: any[];
  healthIssues: any[];
  projects: ProjectRecord[];
  activeProjectId: string | null;
  currentUser: EnterpriseUser;
  onSelectView: (view: WorkspaceSectionView) => void;
  onDrill: (target: DrillTarget) => void;
  onInspectCi: (ci: ConfigurationItem) => void;
  onTestOrConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

export const AssuranceHub: React.FC<AssuranceHubProps> = ({
  activeView,
  overviewMode,
  onChangeOverviewMode,
  renderOperatorDetail,
  cis,
  relationships,
  operationalData,
  pdiConfig,
  activeInstance = null,
  connectingPdi = false,
  dedupTasks,
  healthIssues,
  projects,
  activeProjectId,
  currentUser,
  onSelectView,
  onDrill,
  onInspectCi,
  onTestOrConnect,
  onOpenAdminServiceNow,
}) => {
  const perms = ROLE_PERMISSIONS_MATRIX[currentUser.role];

  const tabs: WorkspaceHubTab<AssuranceHubView>[] = [
    { id: 'overview', label: 'Executive Overview' },
    { id: 'benchmarks', label: 'Benchmarks & Trend' },
    { id: 'value_case', label: 'Value & ROI' },
    { id: 'regulatory_evidence', label: 'Regulatory Evidence' },
  ];

  const overviewModeSwitch =
    activeView === 'overview' ? (
      <div role="tablist" aria-label="Dashboard view" className="inline-flex p-0.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] gap-0.5 text-[11px]">
        {(['executive', 'operator'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={overviewMode === m}
            onClick={() => onChangeOverviewMode(m)}
            className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition ${
              overviewMode === m
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            {m === 'executive' ? 'Executive view' : 'Operator detail'}
          </button>
        ))}
      </div>
    ) : undefined;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <WorkspaceHubTabs
        tabs={tabs}
        activeTab={activeView}
        onSelect={(tab) => onSelectView(tab)}
        ariaLabel="Assurance views"
        rightSlot={overviewModeSwitch}
      />

      {activeView === 'overview' &&
        (overviewMode === 'executive' ? (
          <div className="ui-page-scroll text-xs select-text">
            <div className="ui-page-container">
              <ExecutiveDashboard
                cis={cis}
                relationships={relationships}
                operationalData={operationalData}
                pdiConfig={pdiConfig}
                projects={projects}
                activeProjectId={activeProjectId}
                onDrill={onDrill}
                onInspectCi={onInspectCi}
              />
            </div>
          </div>
        ) : (
          renderOperatorDetail()
        ))}

      {activeView === 'benchmarks' && (
        <BenchmarksView
          cis={cis}
          relationships={relationships}
          operationalData={operationalData}
          pdiConfig={pdiConfig}
          canRecord={Boolean(perms?.canManageCmdbAndPdi)}
          canManageConsent={Boolean(perms?.canManageBenchmarkConsent)}
          refreshKey={pdiConfig.lastSyncTimestamp || ''}
        />
      )}

      {activeView === 'value_case' && (
        <ValueCaseView
          cis={cis}
          relationships={relationships}
          dedupTasks={dedupTasks}
          healthIssues={healthIssues}
          pdiConfig={pdiConfig}
          activeInstance={activeInstance}
          canConfigureServiceNow={Boolean(perms?.canConfigureServiceNowInstances)}
          connectingPdi={connectingPdi}
          operationalData={operationalData}
          onNavigateWorkspace={onSelectView}
          onTestOrConnect={onTestOrConnect}
          onOpenAdminServiceNow={onOpenAdminServiceNow}
          projects={projects}
          activeProjectId={activeProjectId}
          canEdit={Boolean(perms?.canManageSdlc || perms?.canUpdateAssignedStories)}
        />
      )}

      {activeView === 'regulatory_evidence' && (
        <RegulatoryEvidenceView
          cis={cis}
          relationships={relationships}
          operationalData={operationalData}
          pdiConfig={pdiConfig}
          onOpenFixes={() => onSelectView('fix_work')}
          onSetScope={() => onSelectView('visualizer')}
        />
      )}
    </div>
  );
};
