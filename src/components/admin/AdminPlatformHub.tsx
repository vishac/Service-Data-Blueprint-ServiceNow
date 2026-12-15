import React from 'react';
import {
  CustomerTableExceptionRecord,
  EnterpriseUser,
  ROLE_PERMISSIONS_MATRIX,
  WorkspaceSectionView,
} from '../../types/enterprise';
import type { CustomerWithStats, ProjectSummary } from '../../services/enterpriseApi';
import { WorkspaceHubTabs, type WorkspaceHubTab } from '../layout/WorkspaceHubTabs';
import { AdminConsoleViews } from './AdminConsoleViews';
import { AdminServiceNowView } from './AdminServiceNowView';
import { AssessmentModeView } from './AssessmentModeView';
import { BacklogView } from './BacklogView';
import type { PdiConfig } from '../../types/csdm';
import type { PdiSyncResponse } from '../../services/api';

export type AdminHubView =
  | 'admin_users'
  | 'admin_servicenow'
  | 'admin_database'
  | 'admin_audit'
  | 'admin_assessment'
  | 'admin_azure'
  | 'admin_backlog';

interface AdminPlatformHubProps {
  activeView: AdminHubView;
  currentUser: EnterpriseUser;
  users: EnterpriseUser[];
  projects: ProjectSummary[];
  customers: CustomerWithStats[];
  tableExceptions: CustomerTableExceptionRecord[];
  pdiConfig: PdiConfig;
  onPdiSynced: (res: PdiSyncResponse) => void;
  onSelectView: (view: WorkspaceSectionView) => void;
  onDataChanged: () => Promise<void>;
  isImpersonating?: boolean;
  onImpersonate?: (user: EnterpriseUser) => Promise<void>;
}

export const AdminPlatformHub: React.FC<AdminPlatformHubProps> = ({
  activeView,
  currentUser,
  users,
  projects,
  customers,
  tableExceptions,
  pdiConfig,
  onPdiSynced,
  onSelectView,
  onDataChanged,
  isImpersonating = false,
  onImpersonate,
}) => {
  const isDataGroup =
    activeView === 'admin_database' || activeView === 'admin_audit' || activeView === 'admin_assessment';
  const isSystemGroup = activeView === 'admin_azure' || activeView === 'admin_backlog';

  const dataTabs: WorkspaceHubTab<'admin_database' | 'admin_audit' | 'admin_assessment'>[] = [
    { id: 'admin_database', label: 'Data Export & PostgreSQL' },
    { id: 'admin_audit', label: 'Audit Logs' },
    { id: 'admin_assessment', label: 'Assessment Mode' },
  ];

  const systemTabs: WorkspaceHubTab<'admin_azure' | 'admin_backlog'>[] = [
    { id: 'admin_azure', label: 'Azure & System Settings' },
    {
      id: 'admin_backlog',
      label: 'Product Backlog',
      hidden: !ROLE_PERMISSIONS_MATRIX[currentUser.role]?.canManageBacklog,
    },
  ];

  const renderContent = () => {
    if (activeView === 'admin_servicenow') {
      return (
        <AdminServiceNowView
          currentUser={currentUser}
          customers={customers}
          projects={projects}
          pdiConfig={pdiConfig}
          onPdiSynced={onPdiSynced}
          onDataChanged={onDataChanged}
        />
      );
    }

    if (activeView === 'admin_assessment') {
      return currentUser.role === 'admin' ? (
        <AssessmentModeView />
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-sm text-[var(--color-text-secondary)]">
          Administrator privileges are required to change assessment mode.
        </div>
      );
    }

    if (activeView === 'admin_backlog') {
      return ROLE_PERMISSIONS_MATRIX[currentUser.role]?.canManageBacklog ? (
        <BacklogView />
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-sm text-[var(--color-text-secondary)]">
          Administrator privileges are required to view the product backlog.
        </div>
      );
    }

    return (
      <AdminConsoleViews
        mode={activeView}
        currentUser={currentUser}
        users={users}
        projects={projects}
        customers={customers}
        tableExceptions={tableExceptions}
        onDataChanged={onDataChanged}
        isImpersonating={isImpersonating}
        onImpersonate={onImpersonate}
      />
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      {isDataGroup && (
        <WorkspaceHubTabs
          tabs={dataTabs}
          activeTab={activeView}
          onSelect={(tab) => onSelectView(tab)}
          ariaLabel="Data, audit and assessment views"
        />
      )}
      {isSystemGroup && (
        <WorkspaceHubTabs
          tabs={systemTabs}
          activeTab={activeView}
          onSelect={(tab) => onSelectView(tab)}
          ariaLabel="System settings and backlog views"
        />
      )}
      {renderContent()}
    </div>
  );
};
