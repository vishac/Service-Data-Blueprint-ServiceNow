import React, { useEffect, useState } from 'react';
import {
  AccessRequestRecord,
  AuditLogRecord,
  AzureEnvironmentConfig,
  CustomerTableExceptionRecord,
  EnterpriseUser,
} from '../../types/enterprise';
import {
  AzureConfigResponse,
  CustomerWithStats,
  DatabaseSchemaResponse,
  ProjectSummary,
  fetchAccessRequests,
  fetchAuditLogs,
  fetchAzureConfig,
  fetchDatabaseSchema,
} from '../../services/enterpriseApi';
import { AdminAuditView } from './AdminAuditView';
import { AdminAzureView } from './AdminAzureView';
import { AdminDatabaseView } from './AdminDatabaseView';
import { AdminUsersView } from './AdminUsersView';

interface AdminConsoleViewsProps {
  mode: 'admin_users' | 'admin_database' | 'admin_audit' | 'admin_azure';
  currentUser: EnterpriseUser;
  users: EnterpriseUser[];
  projects: ProjectSummary[];
  customers?: CustomerWithStats[];
  tableExceptions?: CustomerTableExceptionRecord[];
  onNavigateToAdminAiDebrief?: () => void;
  onDataChanged: () => Promise<void>;
  isImpersonating?: boolean;
  onImpersonate?: (user: EnterpriseUser) => Promise<void>;
}

export const AdminConsoleViews: React.FC<AdminConsoleViewsProps> = ({
  mode,
  currentUser,
  users,
  projects,
  customers = [],
  tableExceptions = [],
  onNavigateToAdminAiDebrief,
  onDataChanged,
  isImpersonating = false,
  onImpersonate,
}) => {
  const [requests, setRequests] = useState<AccessRequestRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [dbSchema, setDbSchema] = useState<DatabaseSchemaResponse | null>(null);
  const [azureRes, setAzureRes] = useState<AzureConfigResponse | null>(null);
  const [azureDraft, setAzureDraft] = useState<AzureEnvironmentConfig | null>(null);
  const [domainsInput, setDomainsInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadModeData = async () => {
    setError(null);
    try {
      if (mode === 'admin_users') {
        const res = await fetchAccessRequests();
        setRequests(res.data || []);
      } else if (mode === 'admin_database') {
        const res = await fetchDatabaseSchema();
        setDbSchema(res);
      } else if (mode === 'admin_audit') {
        const res = await fetchAuditLogs();
        setAuditLogs(res.data || []);
      } else if (mode === 'admin_azure') {
        const res = await fetchAzureConfig();
        setAzureRes(res);
        setAzureDraft(res.data);
        setDomainsInput((res.data?.allowedDomains || []).join(', '));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load administrative data.');
    }
  };

  useEffect(() => {
    setNotice(null);
    loadModeData();
  }, [mode]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="flex-1 flex items-center justify-center p-8 bg-[var(--color-bg-canvas)] text-sm text-[var(--color-text-secondary)]">
        Administrator privileges are required to access this control plane.
      </div>
    );
  }

  if (mode === 'admin_users') {
    return (
      <AdminUsersView
        currentUser={currentUser}
        users={users}
        projects={projects}
        customers={customers}
        tableExceptions={tableExceptions}
        requests={requests}
        notice={notice}
        error={error}
        setNotice={setNotice}
        setError={setError}
        onRefresh={loadModeData}
        onDataChanged={onDataChanged}
        onNavigateToAdminAiDebrief={onNavigateToAdminAiDebrief}
        isImpersonating={isImpersonating}
        onImpersonate={onImpersonate}
      />
    );
  }

  if (mode === 'admin_database') {
    return (
      <AdminDatabaseView
        dbSchema={dbSchema}
        notice={notice}
        error={error}
        setNotice={setNotice}
        setError={setError}
      />
    );
  }

  if (mode === 'admin_audit') {
    return <AdminAuditView auditLogs={auditLogs} />;
  }

  return (
    <AdminAzureView
      currentUser={currentUser}
      azureRes={azureRes}
      azureDraft={azureDraft}
      setAzureDraft={setAzureDraft}
      domainsInput={domainsInput}
      setDomainsInput={setDomainsInput}
      notice={notice}
      error={error}
    />
  );
};
