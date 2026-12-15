import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  AccessRequestRecord,
  CustomerTableExceptionRecord,
  EnterpriseRole,
  EnterpriseUser,
  ProjectRole,
  ROLE_LABELS,
  ROLE_PERMISSIONS_MATRIX,
} from '../../types/enterprise';
import {
  CustomerWithStats,
  ProjectSummary,
  deleteTableException,
  reviewAccessRequest,
  reviewTableException,
  updateUserAdmin,
} from '../../services/enterpriseApi';

interface AdminUsersViewProps {
  currentUser: EnterpriseUser;
  users: EnterpriseUser[];
  projects: ProjectSummary[];
  customers: CustomerWithStats[];
  tableExceptions: CustomerTableExceptionRecord[];
  requests: AccessRequestRecord[];
  notice: string | null;
  error: string | null;
  setNotice: (msg: string | null) => void;
  setError: (msg: string | null) => void;
  onRefresh: () => Promise<void>;
  onDataChanged: () => Promise<void>;
  onNavigateToAdminAiDebrief?: () => void;
  isImpersonating?: boolean;
  onImpersonate?: (user: EnterpriseUser) => Promise<void>;
}

export const AdminUsersView: React.FC<AdminUsersViewProps> = ({
  currentUser,
  users,
  projects,
  customers,
  tableExceptions,
  requests,
  notice,
  error,
  setNotice,
  setError,
  onRefresh,
  onDataChanged,
  onNavigateToAdminAiDebrief,
  isImpersonating = false,
  onImpersonate,
}) => {
  const [busy, setBusy] = useState(false);
  const [approvalRoleMap, setApprovalRoleMap] = useState<Record<string, EnterpriseRole>>({});
  const [approvalProjectMap, setApprovalProjectMap] = useState<Record<string, string[]>>({});
  const [approvalProjRoleMap, setApprovalProjRoleMap] = useState<Record<string, ProjectRole>>({});

  const pendingRequests = requests.filter((r) => r.status === 'pending');

  const toggleProjectSelection = (reqId: string, projectId: string) => {
    setApprovalProjectMap((prev) => {
      const curr = prev[reqId] || [];
      return {
        ...prev,
        [reqId]: curr.includes(projectId) ? curr.filter((id) => id !== projectId) : [...curr, projectId],
      };
    });
  };

  const handleReview = async (req: AccessRequestRecord, decision: 'approved' | 'rejected') => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await reviewAccessRequest(req.id, {
        decision,
        assignedRole: approvalRoleMap[req.id] || req.requestedRole,
        projectIds: approvalProjectMap[req.id] || [],
        projectRole: approvalProjRoleMap[req.id] || 'cmdb_consultant',
      });
      await onDataChanged();
      await onRefresh();
      setNotice(
        decision === 'approved'
          ? `Approved ${req.fullName} (${req.email}) with 2FA TOTP provisioning enabled.`
          : `Rejected access request for ${req.email}.`,
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to process request.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateUser = async (
    userId: string,
    updates: { role?: EnterpriseRole; status?: string; reset2fa?: boolean },
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateUserAdmin(userId, updates);
      await onDataChanged();
      setNotice(
        updates.reset2fa
          ? 'Generated fresh 2FA TOTP secret for user; user will re-enroll on next Microsoft SSO sign-in.'
          : 'Updated user RBAC profile.',
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update user.');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewTableException = async (
    ex: CustomerTableExceptionRecord,
    status: 'approved' | 'rejected',
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await reviewTableException(ex.id, { status });
      await onDataChanged();
      setNotice(
        `Table exception for "${ex.tableName}" (${ex.csdmVersion.toUpperCase()}) marked ${status}. Exception-adjusted KPIs recalculated.`,
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update table exception.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTableException = async (ex: CustomerTableExceptionRecord) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteTableException(ex.id);
      await onDataChanged();
      setNotice(`Removed table exception record for "${ex.tableName}".`);
    } catch (err: any) {
      setError(err?.message || 'Failed to delete table exception.');
    } finally {
      setBusy(false);
    }
  };

  const sortedExceptions = [...tableExceptions].sort((a, b) => {
    const rank = (s: string) => (s === 'pending' ? 0 : s === 'approved' ? 1 : 2);
    return rank(a.status) - rank(b.status);
  });
  const pendingExceptionsCount = tableExceptions.filter((ex) => ex.status === 'pending').length;

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1320px]">
        <div className="border-b border-[var(--color-border-default)] pb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Users className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                User Management, RBAC &amp; Exception Approvals
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Approve corporate access requests, govern Customer Table Exceptions for CSDM 4/5 KPIs and manage 2FA lifecycle.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onNavigateToAdminAiDebrief && (
              <button
                type="button"
                onClick={onNavigateToAdminAiDebrief}
                className="ui-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Open Brutal AI Debrief</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="ui-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/30 text-xs text-[var(--color-success-text)] flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)]" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/25 text-xs text-[var(--color-danger-text)]"
          >
            {error}
          </div>
        )}

        {/* PENDING ACCESS REQUESTS QUEUE */}
        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Pending Access Approval Queue ({pendingRequests.length})
            </h2>
            <span className="text-xs text-[var(--color-text-secondary)]">
              Approved users receive automatic Microsoft Entra ID + TOTP 2FA enrollment
            </span>
          </div>

          {pendingRequests.length === 0 ? (
            <div className="p-6 text-xs text-[var(--color-text-secondary)]">
              No pending access requests right now. New requests submitted on the Login screen appear here immediately.
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)]">
              {pendingRequests.map((req) => {
                const chosenRole = approvalRoleMap[req.id] || req.requestedRole;
                const chosenProjects = approvalProjectMap[req.id] || [];
                const chosenProjRole = approvalProjRoleMap[req.id] || 'cmdb_consultant';
                return (
                  <div key={req.id} className="p-5 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-bold text-[var(--color-text-primary)]">
                          {req.fullName}{' '}
                          <span className="font-normal text-[var(--color-text-secondary)]">
                            ({req.email})
                          </span>
                        </div>
                        <div className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                          {req.jobTitle} · {req.department} · Requested: {ROLE_LABELS[req.requestedRole]}
                        </div>
                        <p className="text-xs text-[var(--color-text-primary)] mt-2 max-w-2xl">
                          Justification: {req.businessJustification}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReview(req, 'approved')}
                          className="ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve &amp; Provision</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReview(req, 'rejected')}
                          className="ui-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-[var(--color-danger-text)]"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-[var(--color-border-default)] text-xs">
                      <div>
                        <label className="block font-semibold text-[var(--color-text-secondary)] mb-1">
                          Grant Global RBAC Role
                        </label>
                        <select
                          value={chosenRole}
                          onChange={(e) =>
                            setApprovalRoleMap((prev) => ({
                              ...prev,
                              [req.id]: e.target.value as EnterpriseRole,
                            }))
                          }
                          className="ui-input w-full rounded-lg px-2.5 py-1.5"
                        >
                          <option value="admin">System Administrator</option>
                          <option value="project_manager">Project Manager</option>
                          <option value="cmdb_consultant">CMDB Consultant</option>
                          <option value="viewer">Viewer (Read-Only)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-[var(--color-text-secondary)] mb-1">
                          Project Scoped Role
                        </label>
                        <select
                          value={chosenProjRole}
                          onChange={(e) =>
                            setApprovalProjRoleMap((prev) => ({
                              ...prev,
                              [req.id]: e.target.value as ProjectRole,
                            }))
                          }
                          className="ui-input w-full rounded-lg px-2.5 py-1.5"
                        >
                          <option value="project_manager">Project Manager</option>
                          <option value="cmdb_consultant">CMDB Consultant</option>
                          <option value="architect">Enterprise Architect</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-[var(--color-text-secondary)] mb-1">
                          Assign Initial Projects
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {projects.map((p) => {
                            const selected = chosenProjects.includes(p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => toggleProjectSelection(req.id, p.id)}
                                className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold transition border ${
                                  selected
                                    ? 'bg-[var(--color-success-bg)] border-[var(--color-action-primary)] text-[var(--color-success-text)]'
                                    : 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                                }`}
                              >
                                {p.code}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* CUSTOMER TABLE EXCEPTIONS APPROVAL QUEUE */}
        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[var(--color-warning-text)]" />
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Customer Table Exceptions Register ({tableExceptions.length} total · {pendingExceptionsCount} pending)
              </h2>
            </div>
            <span className="text-xs text-[var(--color-text-secondary)]">
              Approved exceptions exclude unavailable tables from Exception-Adjusted KPIs while keeping Raw KPIs visible
            </span>
          </div>

          {sortedExceptions.length === 0 ? (
            <div className="p-6 text-xs text-[var(--color-text-secondary)]">
              No missing/restricted ServiceNow table exceptions logged yet. Consultants can log exceptions directly inside the PDI Table Matrix.
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)]">
              {sortedExceptions.map((ex) => {
                const cust = customers.find((c) => c.id === ex.customerId);
                return (
                  <div
                    key={ex.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-[var(--color-link)]">
                          {ex.tableName}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
                          {cust ? `${cust.code} · ${cust.name}` : ex.customerId}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)] uppercase">
                          {ex.csdmVersion}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] font-semibold">
                          {ex.reachabilityStatus.replace(/_/g, ' ')}
                        </span>
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.5 rounded uppercase font-bold ${
                            ex.status === 'approved'
                              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                              : ex.status === 'rejected'
                                ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                : 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]'
                          }`}
                        >
                          {ex.status}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[var(--color-text-primary)]">
                        Reason: {ex.reasonCategory}
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] max-w-3xl">
                        {ex.justification}
                      </p>
                      <div className="text-[11px] font-mono text-[var(--color-text-secondary)]">
                        Requested by {ex.requestedBy}
                        {ex.affectedKpiIds.length > 0 && ` · Affected KPIs: ${ex.affectedKpiIds.join(', ')}`}
                        {ex.approvedBy && ` · Reviewed by ${ex.approvedBy}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {ex.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReviewTableException(ex, 'approved')}
                          className="ui-btn-primary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                      )}
                      {ex.status !== 'rejected' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReviewTableException(ex, 'rejected')}
                          className="ui-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--color-danger-text)] whitespace-nowrap shrink-0"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteTableException(ex)}
                        title="Delete Exception Record"
                        aria-label={`Delete exception for ${ex.tableName}`}
                        className="ui-btn-secondary p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-[var(--color-danger-text)] shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ACTIVE CORPORATE USERS TABLE */}
        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--color-border-default)]">
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Provisioned Directory Users ({users.length})
            </h2>
          </div>
          <div className="ui-table-scroll">
            <table className="ui-table text-left text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider">
                  <th className="is-pinned-left">User &amp; Entra OID</th>
                  <th>Department</th>
                  <th>Global RBAC Role</th>
                  <th>Status</th>
                  <th>2FA / Last Login</th>
                  <th className="text-right">Security Controls</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="transition-colors">
                    <td className="is-pinned-left">
                      <div className="font-bold text-[var(--color-text-primary)]">{u.fullName}</div>
                      <div className="text-[11px] text-[var(--color-text-secondary)] font-mono">
                        {u.email} · {u.azureOid}
                      </div>
                    </td>
                    <td className="text-[var(--color-text-primary)]">
                      <div>{u.department}</div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">{u.jobTitle}</div>
                    </td>
                    <td>
                      <select
                        aria-label={`RBAC Role for ${u.fullName}`}
                        disabled={busy || u.id === currentUser.id}
                        value={u.role}
                        onChange={(e) => handleUpdateUser(u.id, { role: e.target.value as EnterpriseRole })}
                        className="ui-input rounded-lg px-2.5 py-1.5 disabled:opacity-60"
                      >
                        <option value="admin">System Administrator</option>
                        <option value="project_manager">Project Manager</option>
                        <option value="cmdb_consultant">CMDB Consultant</option>
                        <option value="viewer">Viewer (Read-Only)</option>
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`Account status for ${u.fullName}`}
                        disabled={busy || u.id === currentUser.id}
                        value={u.status}
                        onChange={(e) => handleUpdateUser(u.id, { status: e.target.value })}
                        className="ui-input rounded-lg px-2.5 py-1.5 capitalize disabled:opacity-60"
                      >
                        <option value="approved">Approved</option>
                        <option value="suspended">Suspended</option>
                        <option value="pending">Pending</option>
                      </select>
                    </td>
                    <td className="font-mono tabular-nums text-[11px] text-[var(--color-text-secondary)]">
                      <div className="font-semibold text-[var(--color-link)]">
                        {u.totpEnabled ? 'TOTP 2FA Enabled' : '2FA Pending'}
                      </div>
                      <div>{u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Never'}</div>
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {onImpersonate &&
                          !isImpersonating &&
                          u.id !== currentUser.id &&
                          u.role !== 'admin' &&
                          u.status === 'approved' && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Impersonate ${u.fullName}`}
                              onClick={async () => {
                                setBusy(true);
                                setError(null);
                                setNotice(null);
                                try {
                                  await onImpersonate(u);
                                } catch (err: any) {
                                  setError(err?.message || `Failed to impersonate ${u.fullName}.`);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="ui-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0"
                              title={`View workspace as ${u.fullName} (${ROLE_LABELS[u.role]})`}
                            >
                              <UserCheck className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                              <span>Impersonate</span>
                            </button>
                          )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleUpdateUser(u.id, { reset2fa: true })}
                          className="ui-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0"
                          title="Rotate TOTP 2FA Secret Key"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-[var(--color-warning-text)]" />
                          <span>Reset 2FA</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* RBAC CAPABILITY MATRIX */}
        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--color-border-default)]">
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Defined RBAC Permissions Matrix (Server-Enforced)
            </h2>
          </div>
          <div className="ui-table-scroll">
            <table className="ui-table text-left text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider">
                  <th className="is-pinned-left">Capability</th>
                  <th className="text-center">Admin</th>
                  <th className="text-center">Project Manager</th>
                  <th className="text-center">CMDB Consultant</th>
                  <th className="text-center">Viewer</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { key: 'canConfigureServiceNowInstances', label: 'Configure ServiceNow Instances, Credentials & Project Bindings' },
                  { key: 'canApproveRequests', label: 'Approve Access Requests & Manage Global Users' },
                  { key: 'canApproveTableExceptions', label: 'Approve Customer Table Exceptions for Dual KPI Scoring' },
                  { key: 'canProvisionPdi', label: 'Provision E2E CSDM Services & ITSM/KB Records to PDI' },
                  { key: 'canManageAzureAndDb', label: 'Azure Environment, PostgreSQL Export & Audit Logs' },
                  { key: 'canCreateCustomer', label: 'Create & Edit Customers and Projects' },
                  { key: 'canAssignProjectRoles', label: 'Assign Project Team Members & Scoped Roles' },
                  { key: 'canManageSdlc', label: 'Author Charter, Plans, Scrum Sprints, Kanban & Stories' },
                  { key: 'canManageCmdbAndPdi', label: 'ServiceNow PDI Sync, Scan & IRE Remediation' },
                  { key: 'canRunAiAdvisor', label: 'Run Decision Intelligence AI Advisor' },
                ].map((row) => (
                  <tr key={row.key}>
                    <td className="is-pinned-left font-semibold text-[var(--color-text-primary)]">
                      {row.label}
                    </td>
                    {(['admin', 'project_manager', 'cmdb_consultant', 'viewer'] as EnterpriseRole[]).map((r) => {
                      const allowed = (ROLE_PERMISSIONS_MATRIX[r] as any)[row.key];
                      return (
                        <td key={r} className="text-center font-mono">
                          {allowed ? (
                            <span className="text-[var(--color-link)] font-bold">Yes</span>
                          ) : (
                            <span className="text-[var(--color-text-disabled)]">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
