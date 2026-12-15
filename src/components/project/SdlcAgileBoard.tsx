import React, { useState } from 'react';
import { runGuarded } from '../../services/submitGuard';
import {
  Kanban,
  ListTodo,
  Plus,
  ChevronLeft,
  ChevronRight,
  Trash2,
  X,
  Play,
  CheckCircle2,
  Layers,
} from 'lucide-react';
import {
  EnterpriseUser,
  ROLE_PERMISSIONS_MATRIX,
  StoryPriority,
  StoryRecord,
  StoryStatus,
  StoryType,
} from '../../types/enterprise';
import {
  ProjectWorkspaceData,
  createSprint,
  updateSprint,
  createStory,
  updateStory,
  deleteStory,
} from '../../services/enterpriseApi';
import { linesOf } from '../../services/autosave';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave, useThrottledRefresh } from '../ui/Autosave';

interface SdlcAgileBoardProps {
  workspace: ProjectWorkspaceData;
  currentUser: EnterpriseUser;
  allUsers: EnterpriseUser[];
  onRefreshWorkspace: () => Promise<void>;
}

const KANBAN_COLUMNS: { key: StoryStatus; label: string }[] = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'todo', label: 'To Do' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'in_review', label: 'In Review' },
  { key: 'done', label: 'Done' },
];

export const SdlcAgileBoard: React.FC<SdlcAgileBoardProps> = ({
  workspace,
  currentUser,
  allUsers,
  onRefreshWorkspace,
}) => {
  const perms = ROLE_PERMISSIONS_MATRIX[currentUser.role];
  const canManageSdlc = perms.canManageSdlc;
  const canMoveStories = perms.canUpdateAssignedStories;

  const { project, sprints, stories } = workspace;

  const [subTab, setSubTab] = useState<'kanban' | 'scrum'>('kanban');
  const [selectedSprintId, setSelectedSprintId] = useState<string>('all');
  const [draggedStoryId, setDraggedStoryId] = useState<string | null>(null);

  // Story Create/Edit Modal
  const [storyModalOpen, setStoryModalOpen] = useState(false);
  const [editingStory, setEditingStory] = useState<StoryRecord | null>(null);
  const [stTitle, setStTitle] = useState('');
  const [stDesc, setStDesc] = useState('');
  const [stEpic, setStEpic] = useState('Service Mapping');
  const [stType, setStType] = useState<StoryType>('story');
  const [stPriority, setStPriority] = useState<StoryPriority>('high');
  const [stPoints, setStPoints] = useState(5);
  const [stStatus, setStStatus] = useState<StoryStatus>('todo');
  const [stSprintId, setStSprintId] = useState<string>('');
  const [stAssigneeId, setStAssigneeId] = useState<string>('');
  const [stCsdmDomain, setStCsdmDomain] = useState('operate');
  const [stDueDate, setStDueDate] = useState('');
  const [stCriteria, setStCriteria] = useState('');

  // Sprint Create Modal
  const [sprintModalOpen, setSprintModalOpen] = useState(false);
  const [spName, setSpName] = useState('');
  const [spGoal, setSpGoal] = useState('');
  const [spStart, setSpStart] = useState(new Date().toISOString().slice(0, 10));
  const [spEnd, setSpEnd] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const [spVelocity, setSpVelocity] = useState(30);
  // A new key per opening of a modal: the autosave starts fresh (pending edits of the previous
  // record are saved first).
  const [storyFormKey, setStoryFormKey] = useState('story-closed');
  const [sprintFormKey, setSprintFormKey] = useState('sprint-closed');
  const refreshSoon = useThrottledRefresh(onRefreshWorkspace);

  const userName = (id: string | null) => allUsers.find((u) => u.id === id)?.fullName || 'Unassigned';

  const openNewStory = (defaultStatus: StoryStatus = 'todo') => {
    setEditingStory(null);
    setStTitle('');
    setStDesc('');
    setStEpic('CSDM Alignment');
    setStType('story');
    setStPriority('high');
    setStPoints(5);
    setStStatus(defaultStatus);
    setStSprintId(sprints.find((s) => s.status === 'active')?.id || '');
    setStAssigneeId(currentUser.id);
    setStCsdmDomain('operate');
    setStDueDate(project.targetEndDate);
    setStCriteria('');
    setStoryFormKey(`story-new-${Date.now()}`);
    setStoryModalOpen(true);
  };

  const openEditStory = (s: StoryRecord) => {
    setEditingStory(s);
    setStTitle(s.title);
    setStDesc(s.description);
    setStEpic(s.epic);
    setStType(s.type);
    setStPriority(s.priority);
    setStPoints(s.storyPoints);
    setStStatus(s.status);
    setStSprintId(s.sprintId || '');
    setStAssigneeId(s.assigneeId || '');
    setStCsdmDomain(s.csdmDomain);
    setStDueDate(s.dueDate || '');
    setStCriteria((s.acceptanceCriteria || []).join('\n'));
    setStoryFormKey(`story-${s.id}-${Date.now()}`);
    setStoryModalOpen(true);
  };

  // Story form: every change is saved on its own. A new story is created once it has a title.
  const storyValues = {
    title: stTitle,
    description: stDesc,
    epic: stEpic,
    type: stType,
    priority: stPriority,
    storyPoints: Number(stPoints) || 0,
    status: stStatus,
    sprintId: stSprintId || null,
    assigneeId: stAssigneeId || null,
    csdmDomain: stCsdmDomain,
    dueDate: stDueDate || null,
    acceptanceCriteria: linesOf(stCriteria),
  };
  const storySave = useAutosave(storyValues, {
    recordId: editingStory?.id || null,
    resetKey: storyFormKey,
    enabled: storyModalOpen && (editingStory ? canMoveStories : canManageSdlc),
    canCreate: (v) => v.title.trim().length > 0,
    create: async (v, key) => {
      const r = await createStory(project.id, v as Partial<StoryRecord>, { idempotencyKey: key });
      return { id: r.data.id };
    },
    update: (id, patch) => updateStory(id, patch as Partial<StoryRecord>),
    onSaved: refreshSoon,
  });
  const storyId = editingStory?.id || storySave.recordId;

  const handleMoveStatus = async (story: StoryRecord, nextStatus: StoryStatus) => {
    if (!canMoveStories || story.status === nextStatus) return;
    await runGuarded(`story-move-${story.id}`, async () => {
      await updateStory(story.id, { status: nextStatus });
      await onRefreshWorkspace();
    }, 'Move story');
  };

  const openNewSprint = () => {
    setSpName('');
    setSpGoal('');
    setSpStart(new Date().toISOString().slice(0, 10));
    setSpEnd(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
    setSpVelocity(30);
    setSprintFormKey(`sprint-new-${Date.now()}`);
    setSprintModalOpen(true);
  };

  // Sprint form: created once it has a name, then every change updates it.
  const sprintSave = useAutosave(
    { name: spName, goal: spGoal, startDate: spStart, endDate: spEnd, velocityTarget: Math.max(0, Math.round(Number(spVelocity) || 0)) },
    {
      recordId: null,
      resetKey: sprintFormKey,
      enabled: sprintModalOpen && canManageSdlc,
      canCreate: (v) => v.name.trim().length > 0,
      create: async (v, key) => {
        const r = await createSprint(project.id, { ...v, status: 'planned' }, { idempotencyKey: key });
        return { id: r.data.id };
      },
      update: (id, patch) => updateSprint(id, patch),
      onSaved: refreshSoon,
    },
  );

  const filteredStories = stories.filter((s) => {
    if (selectedSprintId === 'all') return true;
    if (selectedSprintId === 'unassigned') return !s.sprintId;
    return s.sprintId === selectedSprintId;
  });

  const totalPoints = filteredStories.reduce((acc, s) => acc + s.storyPoints, 0);
  const donePoints = filteredStories
    .filter((s) => s.status === 'done')
    .reduce((acc, s) => acc + s.storyPoints, 0);

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
        {/* Header Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
          <div>
            <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
              {project.code} · {project.methodology} SDLC Delivery · Velocity {donePoints}/{totalPoints} pts
            </div>
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)] mt-0.5">
              Scrum Sprints, Kanban Board &amp; User Stories
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Sub-tab Switcher */}
            <div
              role="tablist"
              aria-label="Agile view mode"
              className="flex items-center gap-1 p-1 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'kanban'}
                onClick={() => setSubTab('kanban')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  subTab === 'kanban'
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                <span>Kanban Board</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'scrum'}
                onClick={() => setSubTab('scrum')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  subTab === 'scrum'
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <ListTodo className="w-3.5 h-3.5" />
                <span>Scrum Sprints &amp; Backlog</span>
              </button>
            </div>

            {subTab === 'kanban' && (
              <select
                aria-label="Filter by sprint"
                value={selectedSprintId}
                onChange={(e) => setSelectedSprintId(e.target.value)}
                className="ui-input rounded-lg px-3 py-2 text-xs"
              >
                <option value="all">All Sprints &amp; Backlog</option>
                {sprints.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name} ({sp.status})
                  </option>
                ))}
                <option value="unassigned">Product Backlog (No Sprint)</option>
              </select>
            )}

            {canManageSdlc && (
              <>
                <button
                  type="button"
                  onClick={openNewSprint}
                  className="ui-btn-secondary px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap"
                >
                  + New Sprint
                </button>
                <button
                  type="button"
                  onClick={() => openNewStory('todo')}
                  className="ui-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Story</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* KANBAN BOARD VIEW */}
        {subTab === 'kanban' && (
          <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 items-start">
            {KANBAN_COLUMNS.map((col, colIdx) => {
              const colStories = filteredStories.filter((s) => s.status === col.key);
              const colPoints = colStories.reduce((acc, s) => acc + s.storyPoints, 0);
              return (
                <div
                  key={col.key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={async () => {
                    if (!draggedStoryId || !canMoveStories) return;
                    const dragged = stories.find((s) => s.id === draggedStoryId);
                    setDraggedStoryId(null);
                    if (dragged && dragged.status !== col.key) {
                      await handleMoveStatus(dragged, col.key);
                    }
                  }}
                  className="ui-surface rounded-xl p-3 space-y-2.5 min-h-[420px]"
                >
                  <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-2">
                    <span className="text-xs font-bold text-[var(--color-text-primary)]">
                      {col.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-[var(--color-text-secondary)]">
                      {colStories.length} · {colPoints}pt
                    </span>
                  </div>

                  {colStories.map((st) => {
                    const priColor =
                      st.priority === 'critical'
                        ? 'text-[var(--color-danger-text)]'
                        : st.priority === 'high'
                          ? 'text-[var(--color-warning-text)]'
                          : 'text-[var(--color-text-secondary)]';
                    return (
                      <div
                        key={st.id}
                        draggable={canMoveStories}
                        onDragStart={() => setDraggedStoryId(st.id)}
                        onClick={() => openEditStory(st)}
                        className="ui-interactive p-3 rounded-xl cursor-pointer space-y-2"
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="font-bold text-[var(--color-link)]">{st.storyKey}</span>
                          <span className={`capitalize font-semibold ${priColor}`}>
                            {st.priority} · {st.storyPoints}pt
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[var(--color-text-primary)] leading-snug">
                          {st.title}
                        </div>
                        <div className="text-[11px] text-[var(--color-text-secondary)] truncate">
                          {st.epic} · {userName(st.assigneeId)}
                        </div>

                        {canMoveStories && (
                          <div
                            className="flex items-center justify-between pt-1.5 border-t border-[var(--color-border-default)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={colIdx === 0}
                              onClick={() => handleMoveStatus(st, KANBAN_COLUMNS[colIdx - 1].key)}
                              className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] disabled:opacity-30"
                              title="Move to previous column"
                              aria-label="Move story to previous column"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[10px] font-mono text-[var(--color-text-secondary)] uppercase">
                              {st.type}
                            </span>
                            <button
                              type="button"
                              disabled={colIdx === KANBAN_COLUMNS.length - 1}
                              onClick={() => handleMoveStatus(st, KANBAN_COLUMNS[colIdx + 1].key)}
                              className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] disabled:opacity-30"
                              title="Advance to next column"
                              aria-label="Advance story to next column"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {canManageSdlc && (
                    <button
                      type="button"
                      onClick={() => openNewStory(col.key)}
                      className="w-full py-2 rounded-lg border border-dashed border-[var(--color-border-strong)] hover:border-[var(--color-action-primary)] text-[11px] font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-link)] transition"
                    >
                      + Add item
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* SCRUM SPRINTS & PRODUCT BACKLOG VIEW */}
        {subTab === 'scrum' && (
          <div className="space-y-5">
            {sprints.map((sp) => {
              const spStories = stories.filter((s) => s.sprintId === sp.id);
              const spDonePts = spStories.filter((s) => s.status === 'done').reduce((a, s) => a + s.storyPoints, 0);
              const spTotalPts = spStories.reduce((a, s) => a + s.storyPoints, 0);
              return (
                <div key={sp.id} className="ui-surface rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-semibold text-[var(--color-link)]">
                        {sp.status.toUpperCase()} · {sp.startDate} to {sp.endDate} · Target Velocity {sp.velocityTarget} pts
                      </div>
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">
                        {sp.name}
                      </h3>
                      <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">{sp.goal}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-xs">
                      <span className="font-mono tabular-nums font-semibold text-[var(--color-text-secondary)]">
                        {spDonePts}/{spTotalPts} pts done
                      </span>
                      {canManageSdlc && sp.status === 'planned' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await updateSprint(sp.id, { status: 'active' });
                            await onRefreshWorkspace();
                          }}
                          className="ui-btn-primary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold"
                        >
                          <Play className="w-3 h-3" />
                          <span>Start Sprint</span>
                        </button>
                      )}
                      {canManageSdlc && sp.status === 'active' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await updateSprint(sp.id, { status: 'completed' });
                            await onRefreshWorkspace();
                          }}
                          className="ui-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold"
                        >
                          <CheckCircle2 className="w-3 h-3 text-[var(--color-action-primary)]" />
                          <span>Complete Sprint</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="divide-y divide-[var(--color-border-default)] text-xs">
                    {spStories.map((st) => (
                      <div
                        key={st.id}
                        onClick={() => openEditStory(st)}
                        className="px-5 py-3 hover:bg-[var(--color-bg-hover)] cursor-pointer flex items-center justify-between gap-4 transition-colors"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[var(--color-link)] mr-2">
                            {st.storyKey}
                          </span>
                          <span className="font-semibold text-[var(--color-text-primary)]">
                            {st.title}
                          </span>
                          <span className="text-[var(--color-text-secondary)] ml-2">· {st.epic}</span>
                        </div>
                        <div className="flex items-center gap-4 shrink-0 text-[var(--color-text-secondary)] font-mono tabular-nums">
                          <span>{userName(st.assigneeId)}</span>
                          <span className="capitalize">{st.status.replace('_', ' ')}</span>
                          <span className="font-bold text-[var(--color-text-primary)]">
                            {st.storyPoints}pt
                          </span>
                        </div>
                      </div>
                    ))}
                    {spStories.length === 0 && (
                      <div className="px-5 py-5 text-[var(--color-text-secondary)]">
                        No stories assigned to this sprint yet.
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Unassigned Product Backlog */}
            <div className="ui-surface rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--color-border-default)] flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-[var(--color-text-primary)]">
                  <Layers className="w-4 h-4 text-[var(--color-action-primary)]" />
                  <span>Product Backlog (Unscheduled)</span>
                </div>
                <span className="text-xs font-mono tabular-nums text-[var(--color-text-secondary)]">
                  {stories.filter((s) => !s.sprintId).length} items
                </span>
              </div>
              <div className="divide-y divide-[var(--color-border-default)] text-xs">
                {stories
                  .filter((s) => !s.sprintId)
                  .map((st) => (
                    <div
                      key={st.id}
                      onClick={() => openEditStory(st)}
                      className="px-5 py-3 hover:bg-[var(--color-bg-hover)] cursor-pointer flex items-center justify-between gap-4 transition-colors"
                    >
                      <div>
                        <span className="font-mono font-bold text-[var(--color-link)] mr-2">
                          {st.storyKey}
                        </span>
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {st.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono tabular-nums text-[var(--color-text-secondary)]">
                        <span className="capitalize">{st.priority}</span>
                        <span className="font-bold text-[var(--color-text-primary)]">
                          {st.storyPoints}pt
                        </span>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* STORY CREATE / EDIT MODAL */}
      {storyModalOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingStory ? `${editingStory.storyKey} Story Details` : 'Create SDLC Story'}
        >
          <div className="ui-surface rounded-2xl w-full max-w-xl p-6 max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                {editingStory ? `${editingStory.storyKey} — Story Details` : storyId ? 'New SDLC Story / Task' : 'Create SDLC Story / Task'}
              </h2>
              <button
                type="button"
                onClick={() => setStoryModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); void storySave.flush(); }} className="space-y-3 text-xs">
              <div className="flex justify-end -mt-2">
                <AutosaveStatus
                  status={storySave}
                  idleHint={storyId ? undefined : 'Enter a title to create the story; every change saves automatically'}
                />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Title
                </label>
                <input
                  required
                  disabled={!canManageSdlc}
                  value={stTitle}
                  onChange={(e) => setStTitle(e.target.value)}
                  className={'ui-input w-full rounded-lg px-3 py-2 disabled:opacity-65' + fieldErrorClass(storySave, 'title')}
                />
                <FieldError status={storySave} field="title" />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  disabled={!canManageSdlc}
                  value={stDesc}
                  onChange={(e) => setStDesc(e.target.value)}
                  className="ui-input w-full rounded-lg px-3 py-2 disabled:opacity-65"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Status
                  </label>
                  <select
                    disabled={!canMoveStories}
                    value={stStatus}
                    onChange={(e) => setStStatus(e.target.value as StoryStatus)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    {KANBAN_COLUMNS.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Type
                  </label>
                  <select
                    disabled={!canManageSdlc}
                    value={stType}
                    onChange={(e) => setStType(e.target.value as StoryType)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="story">User Story</option>
                    <option value="task">Task</option>
                    <option value="deliverable">Deliverable</option>
                    <option value="spike">Architecture Spike</option>
                    <option value="bug">Defect / Bug</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Priority
                  </label>
                  <select
                    disabled={!canManageSdlc}
                    value={stPriority}
                    onChange={(e) => setStPriority(e.target.value as StoryPriority)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Story Points
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={21}
                    disabled={!canManageSdlc}
                    value={stPoints}
                    onChange={(e) => setStPoints(Number(e.target.value))}
                    className={'ui-input w-full rounded-lg px-2.5 py-2 font-mono' + fieldErrorClass(storySave, 'storyPoints')}
                  />
                  <FieldError status={storySave} field="storyPoints" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Sprint
                  </label>
                  <select
                    disabled={!canManageSdlc}
                    value={stSprintId}
                    onChange={(e) => setStSprintId(e.target.value)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="">Backlog (Unassigned)</option>
                    {sprints.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Assignee
                  </label>
                  <select
                    disabled={!canManageSdlc}
                    value={stAssigneeId}
                    onChange={(e) => setStAssigneeId(e.target.value)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  >
                    <option value="">Unassigned</option>
                    {allUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Epic
                  </label>
                  <input
                    disabled={!canManageSdlc}
                    value={stEpic}
                    onChange={(e) => setStEpic(e.target.value)}
                    className="ui-input w-full rounded-lg px-2.5 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Acceptance Criteria (one per line)
                </label>
                <textarea
                  rows={3}
                  disabled={!canManageSdlc}
                  value={stCriteria}
                  onChange={(e) => setStCriteria(e.target.value)}
                  className="ui-input w-full rounded-lg px-3 py-2 disabled:opacity-65"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--color-border-default)]">
                <div>
                  {storyId && canManageSdlc && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`Delete story "${stTitle}"? This cannot be undone.`)) return;
                        await runGuarded(`story-delete-${storyId}`, async () => {
                          await storySave.flush();
                          await deleteStory(storyId);
                          setStoryModalOpen(false);
                          await onRefreshWorkspace();
                        }, 'Delete story');
                      }}
                      className="inline-flex items-center gap-1 text-[var(--color-danger-text)] hover:underline font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Story</span>
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setStoryModalOpen(false)}
                    className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold"
                  >
                    Close
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NEW SPRINT MODAL */}
      {sprintModalOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create Scrum Sprint"
        >
          <div className="ui-surface rounded-2xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                Create Scrum Sprint
              </h2>
              <button
                type="button"
                onClick={() => setSprintModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); void sprintSave.flush(); }} className="space-y-3 text-xs">
              <div className="flex justify-end -mt-2">
                <AutosaveStatus status={sprintSave} idleHint="Enter a name to create the sprint; every change saves automatically" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Sprint Name
                </label>
                <input
                  required
                  value={spName}
                  onChange={(e) => setSpName(e.target.value)}
                  placeholder="Sprint 6 — Automated Attestation"
                  className={'ui-input w-full rounded-lg px-3 py-2' + fieldErrorClass(sprintSave, 'name')}
                />
                <FieldError status={sprintSave} field="name" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Sprint Goal
                </label>
                <textarea
                  rows={2}
                  value={spGoal}
                  onChange={(e) => setSpGoal(e.target.value)}
                  className="ui-input w-full rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Start
                  </label>
                  <input
                    type="date"
                    value={spStart}
                    onChange={(e) => setSpStart(e.target.value)}
                    className="ui-input w-full rounded-lg px-2 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    End
                  </label>
                  <input
                    type="date"
                    value={spEnd}
                    onChange={(e) => setSpEnd(e.target.value)}
                    className={'ui-input w-full rounded-lg px-2 py-2' + fieldErrorClass(sprintSave, 'endDate')}
                  />
                  <FieldError status={sprintSave} field="endDate" />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                    Target Pts
                  </label>
                  <input
                    type="number"
                    value={spVelocity}
                    onChange={(e) => setSpVelocity(Number(e.target.value))}
                    className="ui-input w-full rounded-lg px-2 py-2 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--color-border-default)]">
                <button
                  type="button"
                  onClick={() => setSprintModalOpen(false)}
                  className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold"
                >
                  Close
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
