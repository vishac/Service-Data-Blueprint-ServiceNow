/**
 * Autosaving editors for the project pages: charter, milestones, risks and action plans.
 * Every change is saved on its own (see services/autosave.ts); there is no Save or Cancel button.
 * A new item is created as soon as its title is filled in and later edits update it.
 */
import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  ActionPlanRecord,
  ProjectCharterRecord,
  ProjectMilestoneRecord,
  ProjectRecord,
  ProjectRiskRecord,
} from '../../types/enterprise';
import {
  saveProjectCharter,
  createProjectMilestone,
  updateMilestone,
  createRisk,
  updateRisk,
  createActionPlan,
  updateActionPlan,
} from '../../services/enterpriseApi';
import { linesOf } from '../../services/autosave';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave } from '../ui/Autosave';

const label = 'block text-[var(--color-text-primary)] font-semibold mb-1';
const input = 'ui-input w-full rounded-lg px-3 py-2 disabled:opacity-65';
const rowInput = 'ui-input rounded-lg px-2.5 py-1.5 text-xs';

// ---------------------------------------------------------------------------------------------
// Draft rows: "+ Add" opens a blank row; once created, the row keeps editing that record and the
// same record is hidden from the server list so it is not shown twice.
// ---------------------------------------------------------------------------------------------
export function useDraftRows() {
  const [drafts, setDrafts] = useState<{ key: string; id: string | null }[]>([]);
  return {
    drafts,
    add: () => setDrafts((d) => [{ key: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, id: null }, ...d]),
    created: (key: string, id: string) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, id } : x))),
    remove: (key: string) => setDrafts((d) => d.filter((x) => x.key !== key)),
    hides: (id: string) => drafts.some((x) => x.id === id),
  };
}

/** Only an empty draft (nothing created yet) can be removed: a created record is already saved. */
const DraftClose: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="p-1 rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]"
    title="Remove this empty row"
    aria-label="Remove empty row"
  >
    <X className="w-3.5 h-3.5" />
  </button>
);

export const AddRowButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className="ui-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
  >
    <Plus className="w-3.5 h-3.5" />
    <span>{children}</span>
  </button>
);

// ---------------------------------------------------------------------------------------------
// Charter
// ---------------------------------------------------------------------------------------------
export const CharterForm: React.FC<{
  project: ProjectRecord;
  charter: ProjectCharterRecord | null;
  canEdit: boolean;
  onSaved: () => void;
  onSignoffChange?: (s: 'draft' | 'in_review' | 'approved') => void;
}> = ({ project, charter, canEdit, onSaved, onSignoffChange }) => {
  const [executiveSummary, setExecSummary] = useState(charter?.executiveSummary || '');
  const [businessCase, setBusinessCase] = useState(charter?.businessCase || '');
  const [sponsorName, setSponsorName] = useState(charter?.sponsorName || '');
  const [signoffStatus, setSignoffStatus] = useState<'draft' | 'in_review' | 'approved'>(charter?.signoffStatus || 'draft');
  const [objectivesText, setObjectivesText] = useState((charter?.objectives || []).join('\n'));
  const [inScopeText, setInScopeText] = useState((charter?.inScope || []).join('\n'));
  const [outScopeText, setOutScopeText] = useState((charter?.outOfScope || []).join('\n'));
  const [criteriaText, setCriteriaText] = useState((charter?.successCriteria || []).join('\n'));

  const values = {
    executiveSummary,
    businessCase,
    sponsorName,
    signoffStatus,
    objectives: linesOf(objectivesText),
    inScope: linesOf(inScopeText),
    outOfScope: linesOf(outScopeText),
    successCriteria: linesOf(criteriaText),
  };
  // The charter is saved per project (PUT creates it if missing), so the project id is the record id.
  const status = useAutosave(values, {
    recordId: project.id,
    resetKey: project.id,
    enabled: canEdit,
    update: (id, patch) => saveProjectCharter(id, patch),
    onSaved,
  });

  const area = (
    field: string,
    title: string,
    value: string,
    set: (v: string) => void,
    rows = 4,
  ) => (
    <div>
      <label className={label} htmlFor={`charter-${field}`}>
        {title}
      </label>
      <textarea
        id={`charter-${field}`}
        rows={rows}
        disabled={!canEdit}
        value={value}
        onChange={(e) => set(e.target.value)}
        className={input + fieldErrorClass(status, field)}
      />
      <FieldError status={status} field={field} />
    </div>
  );

  return (
    <div className="ui-surface rounded-xl p-6 space-y-5">
      <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-4 gap-4">
        <div>
          <h2 className="text-base font-bold text-[var(--color-text-primary)]">Formal Project Charter</h2>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Authoritative scope, business case, success criteria and executive sponsor sign-off.
          </p>
        </div>
        {canEdit && <AutosaveStatus status={status} className="shrink-0" />}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="md:col-span-2">
          <label className={label} htmlFor="charter-sponsorName">
            Executive Sponsor
          </label>
          <input
            id="charter-sponsorName"
            disabled={!canEdit}
            value={sponsorName}
            onChange={(e) => setSponsorName(e.target.value)}
            className={input + fieldErrorClass(status, 'sponsorName')}
          />
          <FieldError status={status} field="sponsorName" />
        </div>
        <div>
          <label className={label} htmlFor="charter-signoffStatus">
            Sign-Off Status
          </label>
          <select
            id="charter-signoffStatus"
            disabled={!canEdit}
            value={signoffStatus}
            onChange={(e) => {
              const v = e.target.value as 'draft' | 'in_review' | 'approved';
              setSignoffStatus(v);
              onSignoffChange?.(v);
            }}
            className={input}
          >
            <option value="draft">Draft</option>
            <option value="in_review">In Executive Review</option>
            <option value="approved">Approved &amp; Baselined</option>
          </select>
          <FieldError status={status} field="signoffStatus" />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {area('executiveSummary', 'Executive Summary', executiveSummary, setExecSummary)}
        {area('businessCase', 'Business Case & ROI', businessCase, setBusinessCase)}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {area('objectives', 'Objectives (one per line)', objectivesText, setObjectivesText)}
        {area('successCriteria', 'Success Criteria (one per line)', criteriaText, setCriteriaText)}
        {area('inScope', 'In Scope (one per line)', inScopeText, setInScopeText, 3)}
        {area('outOfScope', 'Out of Scope (one per line)', outScopeText, setOutScopeText, 3)}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------------------------
function milestoneStatusFor(progressPct: number): ProjectMilestoneRecord['status'] {
  return progressPct >= 100 ? 'completed' : progressPct > 0 ? 'in_progress' : 'not_started';
}

export const MilestoneEditorRow: React.FC<{
  project: ProjectRecord;
  milestone: ProjectMilestoneRecord | null; // null = new
  ownerName: string;
  currentUserId: string;
  canEdit: boolean;
  onSaved: () => void;
  onCreated?: (id: string) => void;
  onClose?: () => void;
}> = ({ project, milestone, ownerName, currentUserId, canEdit, onSaved, onCreated, onClose }) => {
  const [phaseNumber, setPhase] = useState<1 | 2 | 3 | 4>(milestone?.phaseNumber || 1);
  const [title, setTitle] = useState(milestone?.title || '');
  const [dueDate, setDue] = useState(milestone?.dueDate || project.targetEndDate);
  const [deliverablesSummary, setDeliv] = useState(milestone?.deliverablesSummary || '');
  const [progressPct, setProgress] = useState(milestone?.progressPct ?? 0);
  const [status, setStatusValue] = useState<ProjectMilestoneRecord['status']>(milestone?.status || 'not_started');

  const values = { phaseNumber, title, dueDate, deliverablesSummary, progressPct, status };
  const save = useAutosave(values, {
    recordId: milestone?.id || null,
    resetKey: milestone?.id || 'new',
    enabled: canEdit,
    canCreate: (v) => v.title.trim().length > 0,
    create: async (v, key) => {
      const r = await createProjectMilestone(project.id, { ...v, ownerId: currentUserId }, { idempotencyKey: key });
      onCreated?.(r.data.id);
      return { id: r.data.id };
    },
    update: (id, patch) => updateMilestone(id, patch),
    onSaved,
  });

  if (!canEdit && milestone) {
    return (
      <div className="ui-surface rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 flex-1">
          <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
            Phase {milestone.phaseNumber} · Due {milestone.dueDate} · Owner: {ownerName}
          </div>
          <div className="text-sm font-bold text-[var(--color-text-primary)]">{milestone.title}</div>
          <div className="text-xs text-[var(--color-text-secondary)]">
            Deliverables: {milestone.deliverablesSummary || milestone.description}
          </div>
        </div>
        <div className="w-full md:w-64 shrink-0 text-xs font-mono tabular-nums text-right">
          <span className="capitalize text-[var(--color-text-secondary)]">{milestone.status.replace('_', ' ')}</span>{' '}
          <span className="font-bold text-[var(--color-link)]">{milestone.progressPct}%</span>
        </div>
      </div>
    );
  }

  return (
    <div className="ui-surface rounded-xl p-4 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
          {milestone ? `Owner: ${ownerName}` : 'New milestone'}
        </div>
        <div className="flex items-center gap-2">
          <AutosaveStatus status={save} idleHint={milestone ? undefined : 'Enter a title to create the milestone'} />
          {onClose && !save.recordId && <DraftClose onClick={onClose} />}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
        <select
          aria-label="Phase"
          value={phaseNumber}
          onChange={(e) => setPhase(Number(e.target.value) as 1 | 2 | 3 | 4)}
          className={rowInput}
        >
          <option value={1}>Phase 1 — Setup</option>
          <option value={2}>Phase 2 — CMDB &amp; Risk</option>
          <option value={3}>Phase 3 — Improvement</option>
          <option value={4}>Phase 4 — Compliance</option>
        </select>
        <div className="md:col-span-3">
          <input
            aria-label="Milestone title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Milestone title"
            className={`w-full font-semibold ${rowInput}${fieldErrorClass(save, 'title')}`}
          />
          <FieldError status={save} field="title" />
        </div>
        <div className="md:col-span-2">
          <input
            aria-label="Due date"
            type="date"
            value={dueDate}
            onChange={(e) => setDue(e.target.value)}
            className={`w-full ${rowInput}${fieldErrorClass(save, 'dueDate')}`}
          />
          <FieldError status={save} field="dueDate" />
        </div>
      </div>
      <div className="flex flex-col md:flex-row gap-3 md:items-center">
        <input
          aria-label="Deliverables"
          value={deliverablesSummary}
          onChange={(e) => setDeliv(e.target.value)}
          placeholder="Key deliverables & sign-off artifacts..."
          className={`flex-1 ${rowInput}`}
        />
        <div className="w-full md:w-64 shrink-0 space-y-1">
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="capitalize text-[var(--color-text-secondary)]">{status.replace('_', ' ')}</span>
            <span className="font-bold text-[var(--color-link)]">{progressPct}%</span>
          </div>
          <input
            aria-label="Progress"
            type="range"
            min={0}
            max={100}
            step={5}
            value={progressPct}
            onChange={(e) => {
              const p = Number(e.target.value);
              setProgress(p);
              setStatusValue(milestoneStatusFor(p));
            }}
            className="w-full accent-[var(--color-action-primary)] cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Risks
// ---------------------------------------------------------------------------------------------
type RiskCategory = ProjectRiskRecord['category'];

export const RiskEditorRow: React.FC<{
  project: ProjectRecord;
  risk: ProjectRiskRecord | null;
  canEdit: boolean;
  onSaved: () => void;
  onCreated?: (id: string) => void;
  onClose?: () => void;
}> = ({ project, risk, canEdit, onSaved, onCreated, onClose }) => {
  const [title, setTitle] = useState(risk?.title || '');
  const [category, setCategory] = useState<RiskCategory>(risk?.category || 'Architecture');
  const [likelihood, setLikelihood] = useState<number>(risk?.likelihood || 3);
  const [impact, setImpact] = useState<number>(risk?.impact || 4);
  const [mitigationPlan, setMitigation] = useState(risk?.mitigationPlan || '');
  const [status, setStatus] = useState<ProjectRiskRecord['status']>(risk?.status || 'open');

  const values = { title, category, likelihood, impact, mitigationPlan, status };
  const save = useAutosave(values, {
    recordId: risk?.id || null,
    resetKey: risk?.id || 'new',
    enabled: canEdit,
    canCreate: (v) => v.title.trim().length > 0,
    create: async (v, key) => {
      const r = await createRisk(project.id, v as any, { idempotencyKey: key });
      onCreated?.(r.data.id);
      return { id: r.data.id };
    },
    update: (id, patch) => updateRisk(id, patch as any),
    onSaved,
  });

  if (!canEdit && risk) {
    return (
      <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-mono font-bold text-[var(--color-warning-text)]">
            {risk.riskKey} · {risk.category} · Score {risk.severityScore}/25 (L{risk.likelihood} × I{risk.impact})
          </div>
          <div className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">{risk.title}</div>
          <div className="text-xs text-[var(--color-text-secondary)] mt-1">{risk.mitigationPlan}</div>
        </div>
        <span className="text-xs capitalize font-semibold text-[var(--color-text-secondary)]">{risk.status}</span>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs font-mono font-bold text-[var(--color-warning-text)]">
          {risk ? `${risk.riskKey} · ` : 'New risk · '}Score {likelihood * impact}/25 (L{likelihood} × I{impact})
        </div>
        <div className="flex items-center gap-2">
          <AutosaveStatus status={save} idleHint={risk ? undefined : 'Enter a title to log the risk'} />
          {onClose && !save.recordId && <DraftClose onClick={onClose} />}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
        <div className="md:col-span-3">
          <input
            aria-label="Risk title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Risk title"
            className={`w-full font-semibold ${rowInput}${fieldErrorClass(save, 'title')}`}
          />
          <FieldError status={save} field="title" />
        </div>
        <select aria-label="Risk category" value={category} onChange={(e) => setCategory(e.target.value as RiskCategory)} className={rowInput}>
          <option value="Architecture">Architecture</option>
          <option value="CMDB Quality">CMDB Quality</option>
          <option value="SIAM / Vendor">SIAM / Vendor</option>
          <option value="Security / Compliance">Security / Compliance</option>
          <option value="Schedule">Schedule</option>
        </select>
        <div className="flex gap-2">
          <select aria-label="Risk likelihood" value={likelihood} onChange={(e) => setLikelihood(Number(e.target.value))} className={`flex-1 ${rowInput}`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                L{n}
              </option>
            ))}
          </select>
          <select aria-label="Risk impact" value={impact} onChange={(e) => setImpact(Number(e.target.value))} className={`flex-1 ${rowInput}`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                I{n}
              </option>
            ))}
          </select>
        </div>
        <select
          aria-label={`Status for ${risk?.riskKey || 'new risk'}`}
          value={status}
          onChange={(e) => setStatus(e.target.value as ProjectRiskRecord['status'])}
          className={rowInput}
        >
          <option value="open">Open</option>
          <option value="mitigating">Mitigating</option>
          <option value="closed">Closed</option>
        </select>
      </div>
      <input
        aria-label="Mitigation plan"
        value={mitigationPlan}
        onChange={(e) => setMitigation(e.target.value)}
        placeholder="Mitigation plan..."
        className={`w-full ${rowInput}${fieldErrorClass(save, 'mitigationPlan')}`}
      />
      <FieldError status={save} field="mitigationPlan" />
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Action plans
// ---------------------------------------------------------------------------------------------
type ActionCategory = ActionPlanRecord['category'];

export const ActionEditorRow: React.FC<{
  project: ProjectRecord;
  action: ActionPlanRecord | null;
  canEdit: boolean;
  onSaved: () => void;
  onCreated?: (id: string) => void;
  onClose?: () => void;
}> = ({ project, action, canEdit, onSaved, onCreated, onClose }) => {
  const [title, setTitle] = useState(action?.title || '');
  const [category, setCategory] = useState<ActionCategory>(action?.category || 'CSDM Alignment');
  const [csdmTableRef, setTable] = useState(action?.csdmTableRef || 'cmdb_ci_service_auto');
  const [dueDate, setDue] = useState(action?.dueDate || project.targetEndDate);
  const [status, setStatus] = useState<ActionPlanRecord['status']>(action?.status || 'open');
  const [priority] = useState(action?.priority || 'high');

  const values = { title, category, csdmTableRef, dueDate, status, priority };
  const save = useAutosave(values, {
    recordId: action?.id || null,
    resetKey: action?.id || 'new',
    enabled: canEdit,
    canCreate: (v) => v.title.trim().length > 0,
    create: async (v, key) => {
      const r = await createActionPlan(project.id, v as any, { idempotencyKey: key });
      onCreated?.(r.data.id);
      return { id: r.data.id };
    },
    update: (id, patch) => updateActionPlan(id, patch as any),
    onSaved,
  });

  if (!canEdit && action) {
    return (
      <div className="p-4 flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-bold text-[var(--color-text-primary)]">{action.title}</div>
          <div className="text-xs text-[var(--color-text-secondary)] font-mono mt-1">
            {action.category} · {action.csdmTableRef} · Due {action.dueDate}
          </div>
        </div>
        <span className="text-xs capitalize font-semibold text-[var(--color-text-secondary)]">{action.status}</span>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-2 text-xs">
      <div className="flex items-center justify-end gap-2">
        <AutosaveStatus status={save} idleHint={action ? undefined : 'Describe the action to create it'} />
        {onClose && !save.recordId && <DraftClose onClick={onClose} />}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
        <div className="md:col-span-2">
          <input
            aria-label="Remediation action"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Remediation action description..."
            className={`w-full font-semibold ${rowInput}${fieldErrorClass(save, 'title')}`}
          />
          <FieldError status={save} field="title" />
        </div>
        <select aria-label="Action category" value={category} onChange={(e) => setCategory(e.target.value as ActionCategory)} className={rowInput}>
          <option value="CSDM Alignment">CSDM Alignment</option>
          <option value="IRE Governance">IRE Governance</option>
          <option value="Discovery">Discovery</option>
          <option value="AI Readiness">AI Readiness</option>
          <option value="Regulatory Evidence">Regulatory Evidence</option>
          <option value="SDLC Delivery">SDLC Delivery</option>
        </select>
        <div>
          <input
            aria-label="Table"
            value={csdmTableRef}
            onChange={(e) => setTable(e.target.value)}
            placeholder="cmdb_ci table"
            className={`w-full font-mono ${rowInput}${fieldErrorClass(save, 'csdmTableRef')}`}
          />
          <FieldError status={save} field="csdmTableRef" />
        </div>
        <div>
          <input
            aria-label="Due date"
            type="date"
            value={dueDate}
            onChange={(e) => setDue(e.target.value)}
            className={`w-full ${rowInput}${fieldErrorClass(save, 'dueDate')}`}
          />
          <FieldError status={save} field="dueDate" />
        </div>
        <select
          aria-label={`Status for ${title || 'new action'}`}
          value={status}
          onChange={(e) => setStatus(e.target.value as ActionPlanRecord['status'])}
          className={rowInput}
        >
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
        </select>
      </div>
    </div>
  );
};

