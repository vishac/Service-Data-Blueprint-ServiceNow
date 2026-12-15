import React from 'react';
import type {
  ActionPlanRecord,
  CustomerRecord,
  EnterpriseUser,
  ProjectPhaseView,
  ProjectRecord,
  ProjectRiskRecord,
  StoryRecord,
  WorkspaceSectionView,
} from '../../types/enterprise';
import { WorkspaceHubTabs, type WorkspaceHubTab } from '../layout/WorkspaceHubTabs';
import { PortfolioView } from './PortfolioView';
import { PortfolioLibraryView } from '../workspace/LibraryViews';

export type DeliveryHubView =
  | 'engagement_portfolio'
  | 'upcoming_activities'
  | 'pipeline_board'
  | 'risk_heatmap'
  | 'action_plans';

interface DeliveryHubProps {
  activeView: DeliveryHubView;
  canViewPortfolio: boolean;
  customers: CustomerRecord[];
  projects: ProjectRecord[];
  stories: StoryRecord[];
  risks: ProjectRiskRecord[];
  actionPlans: ActionPlanRecord[];
  users: EnterpriseUser[];
  onSelectView: (view: WorkspaceSectionView) => void;
  onOpenProject: (projectId: string, view: ProjectPhaseView) => void;
  onDataChanged: () => Promise<void>;
}

export const DeliveryHub: React.FC<DeliveryHubProps> = ({
  activeView,
  canViewPortfolio,
  customers,
  projects,
  stories,
  risks,
  actionPlans,
  users,
  onSelectView,
  onOpenProject,
  onDataChanged,
}) => {
  const tabs: WorkspaceHubTab<DeliveryHubView>[] = [
    { id: 'engagement_portfolio', label: 'Portfolio Overview', hidden: !canViewPortfolio },
    { id: 'upcoming_activities', label: 'Milestones & Activities' },
    { id: 'pipeline_board', label: 'Pipeline Board' },
    { id: 'risk_heatmap', label: 'Risk Heatmap' },
    { id: 'action_plans', label: 'All Fix Items' },
  ];

  const effectiveView: DeliveryHubView =
    activeView === 'engagement_portfolio' && !canViewPortfolio ? 'upcoming_activities' : activeView;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <WorkspaceHubTabs
        tabs={tabs}
        activeTab={effectiveView}
        onSelect={(tab) => onSelectView(tab)}
        ariaLabel="Portfolio and delivery sections"
      />

      {effectiveView === 'engagement_portfolio' ? (
        <PortfolioView
          customers={customers}
          canView={canViewPortfolio}
          onOpenProject={onOpenProject}
        />
      ) : (
        <PortfolioLibraryView
          mode={effectiveView}
          projects={projects}
          stories={stories}
          risks={risks}
          actionPlans={actionPlans}
          users={users}
          onOpenProject={(pid) => onOpenProject(pid, 'project_sdlc')}
          onDataChanged={onDataChanged}
        />
      )}
    </div>
  );
};
