import React, { useState } from 'react';
import { runGuarded } from '../../services/submitGuard';
import {
  Trash2,
  Users,
  AlertTriangle,
  Crosshair,
  History,
  FileCheck2,
  CalendarClock,
} from 'lucide-react';
import {
  EnterpriseUser,
  ProjectPhaseView,
  ProjectRole,
  ROLE_PERMISSIONS_MATRIX,
} from '../../types/enterprise';
import {
  ProjectWorkspaceData,
  assignProjectMember,
  removeProjectMember,
} from '../../services/enterpriseApi';
import { useThrottledRefresh } from '../ui/Autosave';
import {
  ActionEditorRow,
  AddRowButton,
  CharterForm,
  MilestoneEditorRow,
  RiskEditorRow,
  useDraftRows,
} from './ProjectAutosaveEditors';

interface ProjectSetupViewsProps {
  view: ProjectPhaseView;
  workspace: ProjectWorkspaceData;
  currentUser: EnterpriseUser;
  allUsers: EnterpriseUser[];
  onRefreshWorkspace: () => Promise<void>;
  onOpenBlastRadius: () => void;
}

export const ProjectSetupViews: React.FC<ProjectSetupViewsProps> = ({
  view,
  workspace,
  currentUser,
  allUsers,
  onRefreshWorkspace,
  onOpenBlastRadius,
}) => {
  const perms = ROLE_PERMISSIONS_MATRIX[currentUser.role];
  const canEditSdlc = perms.canManageSdlc;
  const canAssignTeam = perms.canAssignProjectRoles;
  const canMutateOps = perms.canUpdateAssignedStories;

  const { project, customer, charter, milestones, members, risks, actionPlans, auditLogs } = workspace;

  // Every edit below saves itself; lists reload at most every 1.5 s while someone is typing.
  const refreshSoon = useThrottledRefresh(onRefreshWorkspace);
  const [signoffOverride, setSignoffStatus] = useState<'draft' | 'in_review' | 'approved' | null>(null);
  const signoffStatus = signoffOverride || charter?.signoffStatus || 'draft';
  const milestoneDrafts = useDraftRows();
  const riskDrafts = useDraftRows();
  const actionDrafts = useDraftRows();

  // Assign Team Member form
  const [selectedUserId, setSelectedUserId] = useState(allUsers[0]?.id || '');
  const [selectedProjectRole, setSelectedProjectRole] = useState<ProjectRole>('cmdb_consultant');

  // =============================================
  // 1. OVERVIEW & PROJECT CHARTER
  // =============================================
  if (view === 'project_overview') {
    const doneStories = workspace.stories.filter((s) => s.status === 'done').length;
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--color-border-default)] pb-5">
            <div>
              <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
                {project.code} · {customer?.name} · {project.methodology} · Target CSDM {project.targetCsdmStage}
              </div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)] mt-1">
                {project.name}
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-1 max-w-3xl">
                {project.description}
              </p>
            </div>
            <div className="flex items-center gap-5 text-xs font-mono tabular-nums shrink-0">
              <div>
                <div className="text-[var(--color-text-secondary)]">Budget</div>
                <div className="text-base font-bold text-[var(--color-text-primary)]">
                  €{project.budgetUsd.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[var(--color-text-secondary)]">Stories</div>
                <div className="text-base font-bold text-[var(--color-link)]">
                  {doneStories}/{workspace.stories.length}
                </div>
              </div>
              <div>
                <div className="text-[var(--color-text-secondary)]">Charter</div>
                <div className="text-base font-bold text-[var(--color-text-primary)] capitalize">
                  {signoffStatus.replace('_', ' ')}
                </div>
              </div>
            </div>
          </div>

          <CharterForm
            key={project.id}
            project={project}
            charter={charter}
            canEdit={canEditSdlc}
            onSaved={refreshSoon}
            onSignoffChange={setSignoffStatus}
          />
        </div>
      </div>
    );
  }

  // =============================================
  // 2. PLANNING & TIMELINE (4-PHASE MILESTONES)
  // =============================================
  if (view === 'project_timeline') {
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)] flex items-center gap-2.5">
              <CalendarClock className="w-6 h-6 text-[var(--color-action-primary)]" />
              <span>Project Plan &amp; 4-Phase Timeline</span>
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Track phase gates from Project Setup through CMDB Analysis, CSDM Improvement and Executive Compliance Sign-Off.
            </p>
          </div>

          {canEditSdlc && (
            <div className="flex justify-end">
              <AddRowButton onClick={milestoneDrafts.add}>Add Milestone</AddRowButton>
            </div>
          )}
          <div className="space-y-3">
            {milestoneDrafts.drafts.map((d) => (
              <MilestoneEditorRow
                key={d.key}
                project={project}
                milestone={null}
                ownerName={currentUser.fullName}
                currentUserId={currentUser.id}
                canEdit={canEditSdlc}
                onSaved={refreshSoon}
                onCreated={(id) => milestoneDrafts.created(d.key, id)}
                onClose={() => milestoneDrafts.remove(d.key)}
              />
            ))}
            {milestones
              .filter((ms) => !milestoneDrafts.hides(ms.id))
              .map((ms) => (
                <MilestoneEditorRow
                  key={ms.id}
                  project={project}
                  milestone={ms}
                  ownerName={allUsers.find((u) => u.id === ms.ownerId)?.fullName || 'PM'}
                  currentUserId={currentUser.id}
                  canEdit={canEditSdlc}
                  onSaved={refreshSoon}
                />
              ))}
          </div>
        </div>
      </div>
    );
  }

  // =============================================
  // 3. STAKEHOLDERS & PROJECT TEAM RBAC
  // =============================================
  if (view === 'project_stakeholders') {
    const handleAddMember = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedUserId) return;
      await runGuarded('member-add', async () => {
        await assignProjectMember(project.id, selectedUserId, selectedProjectRole);
        await onRefreshWorkspace();
      }, 'Add member');
    };

    const handleRemove = async (memberId: string) => {
      await runGuarded(`member-remove-${memberId}`, async () => {
        await removeProjectMember(project.id, memberId);
        await onRefreshWorkspace();
      }, 'Remove member');
    };

    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
            <Users className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                Stakeholders &amp; Project Team RBAC
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Project Managers and Administrators can assign team members and define project-scoped roles.
              </p>
            </div>
          </div>

          {canAssignTeam && (
            <form
              onSubmit={handleAddMember}
              className="ui-surface rounded-xl p-5 flex flex-col sm:flex-row items-end gap-3 text-xs"
            >
              <div className="flex-1 w-full">
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Approved Corporate User
                </label>
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="ui-input w-full rounded-lg px-3 py-2"
                >
                  {allUsers
                    .filter((u) => u.status === 'approved')
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} — {u.email} ({u.role})
                      </option>
                    ))}
                </select>
              </div>
              <div className="w-full sm:w-56">
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Assigned Project Role
                </label>
                <select
                  value={selectedProjectRole}
                  onChange={(e) => setSelectedProjectRole(e.target.value as ProjectRole)}
                  className="ui-input w-full rounded-lg px-3 py-2"
                >
                  <option value="project_manager">Project Manager</option>
                  <option value="cmdb_consultant">CMDB Consultant</option>
                  <option value="architect">Enterprise Architect</option>
                  <option value="viewer">Viewer (Read-Only)</option>
                </select>
              </div>
              <button
                type="submit"
                className="ui-btn-primary px-4 py-2 rounded-lg font-semibold whitespace-nowrap"
              >
                Assign / Update Role
              </button>
            </form>
          )}

          <div className="ui-surface rounded-xl overflow-hidden">
            <div className="ui-table-scroll">
              <table className="ui-table text-left text-xs">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider">
                    <th className="is-pinned-left">Team Member</th>
                    <th>Department &amp; Title</th>
                    <th>Project Role</th>
                    <th>Assigned Date</th>
                    {canAssignTeam && <th className="text-right">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} className="transition-colors">
                      <td className="is-pinned-left">
                        <div className="font-bold text-[var(--color-text-primary)]">
                          {m.user?.fullName || 'Unknown'}
                        </div>
                        <div className="text-[11px] text-[var(--color-text-secondary)]">
                          {m.user?.email}
                        </div>
                      </td>
                      <td className="text-[var(--color-text-primary)]">
                        <div>{m.user?.jobTitle}</div>
                        <div className="text-[11px] text-[var(--color-text-secondary)]">
                          {m.user?.department}
                        </div>
                      </td>
                      <td className="font-semibold text-[var(--color-link)] capitalize">
                        {m.projectRole.replace('_', ' ')}
                      </td>
                      <td className="font-mono tabular-nums text-[var(--color-text-secondary)]">
                        {m.assignedAt.slice(0, 10)}
                      </td>
                      {canAssignTeam && (
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => handleRemove(m.id)}
                            className="ui-btn-secondary p-1.5 rounded-lg hover:text-[var(--color-danger-text)]"
                            title="Remove from project"
                            aria-label={`Remove ${m.user?.fullName || 'member'} from project`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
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

  // =============================================
  // 4. RISK REGISTER & BLAST RADIUS
  // =============================================
  if (view === 'project_risks') {
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 text-[var(--color-warning-text)]" />
              <div>
                <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                  Project Risk Register &amp; Blast Radius
                </h1>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  Log CMDB architecture, vendor SIAM and regulatory compliance risks alongside live CI impact simulations.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenBlastRadius}
              className="ui-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-[var(--color-danger-text)] whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Run Live Blast Radius Analyzer</span>
            </button>
          </div>

          {canMutateOps && (
            <div className="flex justify-end">
              <AddRowButton onClick={riskDrafts.add}>Log New Risk</AddRowButton>
            </div>
          )}
          <div className="ui-surface rounded-xl divide-y divide-[var(--color-border-default)]">
            {riskDrafts.drafts.map((d) => (
              <RiskEditorRow
                key={d.key}
                project={project}
                risk={null}
                canEdit={canMutateOps}
                onSaved={refreshSoon}
                onCreated={(id) => riskDrafts.created(d.key, id)}
                onClose={() => riskDrafts.remove(d.key)}
              />
            ))}
            {risks
              .filter((rk) => !riskDrafts.hides(rk.id))
              .map((rk) => (
                <RiskEditorRow key={rk.id} project={project} risk={rk} canEdit={canMutateOps} onSaved={refreshSoon} />
              ))}
          </div>
        </div>
      </div>
    );
  }

  // =============================================
  // 5. ACTION PLAN & ROADMAP
  // =============================================
  if (view === 'project_action_plan') {
    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Project Remediation Action Plan
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1">
              Actionable CMDB table &amp; CSDM relationship fixes linked directly to this project engagement.
            </p>
          </div>

          {canMutateOps && (
            <div className="flex justify-end">
              <AddRowButton onClick={actionDrafts.add}>Add Action</AddRowButton>
            </div>
          )}
          <div className="ui-surface rounded-xl divide-y divide-[var(--color-border-default)]">
            {actionDrafts.drafts.map((d) => (
              <ActionEditorRow
                key={d.key}
                project={project}
                action={null}
                canEdit={canMutateOps}
                onSaved={refreshSoon}
                onCreated={(id) => actionDrafts.created(d.key, id)}
                onClose={() => actionDrafts.remove(d.key)}
              />
            ))}
            {actionPlans
              .filter((ap) => !actionDrafts.hides(ap.id))
              .map((ap) => (
                <ActionEditorRow key={ap.id} project={project} action={ap} canEdit={canMutateOps} onSaved={refreshSoon} />
              ))}
          </div>
        </div>
      </div>
    );
  }

  // =============================================
  // 6. COMPLIANCE & SIGN-OFF + AUDIT EVIDENCE
  // =============================================
  if (view === 'project_compliance') {
    const completedMilestones = milestones.filter((m) => m.status === 'completed').length;
    const completedStories = workspace.stories.filter((s) => s.status === 'done').length;
    const closedRisks = risks.filter((r) => r.status === 'closed').length;

    return (
      <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
        <div className="ui-page-container">
          <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
            <FileCheck2 className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                Compliance &amp; Executive Sign-Off
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Verification gate checklist for DORA, ITIL 5, CSDM 5.0 attestation and production handover.
              </p>
            </div>
          </div>

          <div className="ui-surface rounded-xl divide-y divide-[var(--color-border-default)] text-xs">
            <div className="p-4 flex items-center justify-between">
              <div>
                <div className="font-bold text-[var(--color-text-primary)]">
                  1. Project Charter Executive Sponsor Approval
                </div>
                <div className="text-[var(--color-text-secondary)] mt-0.5">
                  Sponsor: {charter?.sponsorName || 'Not assigned'}
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  charter?.signoffStatus === 'approved'
                    ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                    : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                }`}
              >
                {charter?.signoffStatus === 'approved' ? 'Approved' : 'Pending Approval'}
              </span>
            </div>
            <div className="p-4 flex items-center justify-between">
              <div>
                <div className="font-bold text-[var(--color-text-primary)]">
                  2. Phase Milestones Completion Gate
                </div>
                <div className="text-[var(--color-text-secondary)] mt-0.5">
                  All 4 CSDM delivery phases verified
                </div>
              </div>
              <span className="font-mono tabular-nums font-bold text-[var(--color-text-primary)]">
                {completedMilestones} / {milestones.length} Complete
              </span>
            </div>
            <div className="p-4 flex items-center justify-between">
              <div>
                <div className="font-bold text-[var(--color-text-primary)]">
                  3. SDLC Deliverables &amp; Acceptance Criteria
                </div>
                <div className="text-[var(--color-text-secondary)] mt-0.5">
                  Stories &amp; CMDB remediation tasks verified done
                </div>
              </div>
              <span className="font-mono tabular-nums font-bold text-[var(--color-text-primary)]">
                {completedStories} / {workspace.stories.length} Done
              </span>
            </div>
            <div className="p-4 flex items-center justify-between">
              <div>
                <div className="font-bold text-[var(--color-text-primary)]">
                  4. Risk Register Mitigation Verification
                </div>
                <div className="text-[var(--color-text-secondary)] mt-0.5">
                  Critical &amp; High risks mitigated or accepted
                </div>
              </div>
              <span className="font-mono tabular-nums font-bold text-[var(--color-text-primary)]">
                {closedRisks} / {risks.length} Closed
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Project Audit & Evidence (Frozen Header + Pinned Left Timestamp Column)
  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
        <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
          <History className="w-6 h-6 text-[var(--color-action-primary)]" />
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Project Audit Trail &amp; Evidence
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
              Immutable server-recorded trail of Charter updates, RBAC assignments, Sprint planning and SDLC transitions.
            </p>
          </div>
        </div>

        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="ui-table-scroll">
            <table className="ui-table text-left text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider">
                  <th className="is-pinned-left">Timestamp (UTC)</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((al) => (
                  <tr key={al.id} className="transition-colors">
                    <td className="is-pinned-left font-mono tabular-nums text-[var(--color-text-secondary)] whitespace-nowrap">
                      {al.createdAt.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="font-semibold text-[var(--color-text-primary)]">{al.actorEmail}</td>
                    <td className="font-mono font-semibold text-[var(--color-link)]">{al.action}</td>
                    <td className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                      {JSON.stringify(al.details)}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-[var(--color-text-secondary)]">
                      No project-specific audit events recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
