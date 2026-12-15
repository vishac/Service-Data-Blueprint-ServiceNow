import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Play,
  Plus,
  Trash2,
  Copy,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type {
  SdbAttributeRule,
  SdbAuditRun,
  SdbCsdmStage,
  SdbDataBlueprint,
  SdbFrameworkFamily,
  SdbRuleSeverity,
} from '../../types/sdb';
import type { SdbAiBriefResponse } from '../../server/sdbAiAdvisor';
import {
  createSdbBlueprint,
  deleteSdbBlueprint,
  fetchSdbAiBrief,
  fetchSdbAuditRuns,
  fetchSdbBlueprints,
  runSdbBlueprintAudit,
  updateSdbBlueprint,
} from '../../services/sdbApi';

interface SdbBlueprintHubProps {
  customerId?: string;
  projectId?: string | null;
  pdiInstanceUrl?: string;
  canEditBlueprints: boolean;
  canRunAudits: boolean;
  onOpenTasksWorkspace: () => void;
}

const STAGE_FILTERS: Array<'ALL' | SdbCsdmStage> = ['ALL', 'Foundation', 'Crawl', 'Walk', 'Run', 'Fly'];

function formatMetric(value: number | null, suffix = ''): string {
  if (value === null || Number.isNaN(value)) return 'Insufficient Data';
  return `${value.toLocaleString()}${suffix}`;
}

export const SdbBlueprintHub: React.FC<SdbBlueprintHubProps> = ({
  customerId,
  projectId,
  pdiInstanceUrl,
  canEditBlueprints,
  canRunAudits,
  onOpenTasksWorkspace,
}) => {
  const [blueprints, setBlueprints] = useState<SdbDataBlueprint[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<'ALL' | SdbCsdmStage>('ALL');
  const [auditRuns, setAuditRuns] = useState<SdbAuditRun[]>([]);
  const [activeRun, setActiveRun] = useState<SdbAuditRun | null>(null);
  const [aiBrief, setAiBrief] = useState<SdbAiBriefResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningAudit, setRunningAudit] = useState(false);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newStage, setNewStage] = useState<SdbCsdmStage>('Crawl');
  const [newFramework, setNewFramework] = useState<SdbFrameworkFamily>('CSDM 5');
  const [newTable, setNewTable] = useState('cmdb_ci_service_discovered');
  const [newDescription, setNewDescription] = useState('');

  const [newRuleField, setNewRuleField] = useState('owned_by');
  const [newRuleLabel, setNewRuleLabel] = useState('');
  const [newRuleSeverity, setNewRuleSeverity] = useState<SdbRuleSeverity>('high');
  const [newRuleFix, setNewRuleFix] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [bps, runs] = await Promise.all([
        fetchSdbBlueprints({ customerId, projectId }),
        fetchSdbAuditRuns(projectId),
      ]);
      setBlueprints(bps);
      setAuditRuns(runs);
      setSelectedId((prev) => (prev && bps.some((b) => b.id === prev) ? prev : bps[0]?.id || ''));
      setActiveRun((prev) => {
        if (prev && runs.some((r) => r.id === prev.id)) return prev;
        return runs[0] || null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Service Data Blueprint models.');
    } finally {
      setLoading(false);
    }
  }, [customerId, projectId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredBlueprints = useMemo(() => {
    if (stageFilter === 'ALL') return blueprints;
    return blueprints.filter((b) => b.csdmStage === stageFilter);
  }, [blueprints, stageFilter]);

  const selectedBlueprint = useMemo(
    () => blueprints.find((b) => b.id === selectedId) || filteredBlueprints[0] || null,
    [blueprints, filteredBlueprints, selectedId],
  );

  const selectedBlueprintRuns = useMemo(() => {
    if (!selectedBlueprint) return auditRuns;
    const matching = auditRuns.filter((r) => r.blueprintId === selectedBlueprint.id);
    return matching.length > 0 ? matching : auditRuns;
  }, [auditRuns, selectedBlueprint]);

  useEffect(() => {
    if (!selectedBlueprint) return;
    const latestForBlueprint = auditRuns.find((r) => r.blueprintId === selectedBlueprint.id);
    if (latestForBlueprint) {
      setActiveRun(latestForBlueprint);
      setAiBrief(null);
    }
  }, [selectedBlueprint?.id, auditRuns]);

  const handleRunAudit = async () => {
    if (!selectedBlueprint) return;
    setRunningAudit(true);
    setErrorMsg(null);
    setStatusNote(null);
    setAiBrief(null);
    try {
      const res = await runSdbBlueprintAudit({
        blueprintId: selectedBlueprint.id,
        customerId,
        projectId,
      });
      setAuditRuns((prev) => [res.auditRun, ...prev]);
      setActiveRun(res.auditRun);
      setStatusNote(
        `Audit completed across ${res.auditRun.exactUniverseCount.toLocaleString()} universe CIs with ${res.tasksCreated.toLocaleString()} stakeholder tasks updated.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Audit execution failed.');
    } finally {
      setRunningAudit(false);
    }
  };

  const handleGenerateBrief = async () => {
    if (!activeRun) return;
    setLoadingBrief(true);
    setErrorMsg(null);
    try {
      const brief = await fetchSdbAiBrief(activeRun.id);
      setAiBrief(brief);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate remediation brief.');
    } finally {
      setLoadingBrief(false);
    }
  };

  const handleCreateBlueprint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setErrorMsg(null);
    try {
      const created = await createSdbBlueprint({
        customerId,
        projectId,
        name: newName.trim(),
        csdmStage: newStage,
        frameworkFamily: newFramework,
        description: newDescription.trim() || `Custom ${newStage} governance blueprint for ${newTable}.`,
        nodes: [
          {
            id: `node_${Date.now()}`,
            tableName: newTable.trim() || 'cmdb_ci',
            label: newTable.trim() || 'Configuration Item',
            csdmLayer: newStage,
            x: 80,
            y: 80,
            attributeRules: [
              {
                id: `rule_${Date.now()}`,
                field: 'owned_by',
                label: 'Active CI Owner Required',
                ruleType: 'active_owner',
                severity: 'high',
                plainEnglishFix: 'Assign an active ServiceNow user as the CI owner.',
              },
            ],
          },
        ],
        relationships: [],
      });
      setBlueprints((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setShowCreateForm(false);
      setNewName('');
      setNewDescription('');
      setStatusNote(`Blueprint "${created.name}" created.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create blueprint.');
    }
  };

  const handleCloneSelected = async () => {
    if (!selectedBlueprint) return;
    setErrorMsg(null);
    try {
      const cloned = await createSdbBlueprint({
        customerId,
        projectId,
        name: `${selectedBlueprint.name} (Custom Copy)`,
        csdmStage: selectedBlueprint.csdmStage,
        frameworkFamily: selectedBlueprint.frameworkFamily,
        description: selectedBlueprint.description,
        scheduleCron: selectedBlueprint.scheduleCron,
        nodes: selectedBlueprint.nodes,
        relationships: selectedBlueprint.relationships,
      });
      setBlueprints((prev) => [cloned, ...prev]);
      setSelectedId(cloned.id);
      setStatusNote(`Cloned "${selectedBlueprint.name}" into an editable custom blueprint.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clone blueprint.');
    }
  };

  const handleToggleActive = async (bp: SdbDataBlueprint) => {
    try {
      const updated = await updateSdbBlueprint(bp.id, { active: !bp.active });
      setBlueprints((prev) => prev.map((item) => (item.id === bp.id ? updated : item)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update blueprint.');
    }
  };

  const handleDeleteBlueprint = async (bp: SdbDataBlueprint) => {
    try {
      await deleteSdbBlueprint(bp.id);
      const remaining = blueprints.filter((item) => item.id !== bp.id);
      setBlueprints(remaining);
      setSelectedId(remaining[0]?.id || '');
      setStatusNote(`Deleted custom blueprint "${bp.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete blueprint.');
    }
  };

  const handleAddRuleToFirstNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBlueprint || !newRuleLabel.trim() || selectedBlueprint.nodes.length === 0) return;
    const rule: SdbAttributeRule = {
      id: `rule_${Date.now()}`,
      field: newRuleField.trim() || 'owned_by',
      label: newRuleLabel.trim(),
      ruleType: newRuleField === 'owned_by' ? 'active_owner' : newRuleField === 'support_group' ? 'active_group_with_members' : 'mandatory',
      severity: newRuleSeverity,
      plainEnglishFix: newRuleFix.trim() || `Populate ${newRuleField.trim() || 'field'} according to CSDM standard.`,
    };
    const updatedNodes = selectedBlueprint.nodes.map((node, index) =>
      index === 0 ? { ...node, attributeRules: [...node.attributeRules, rule] } : node,
    );
    try {
      const updated = await updateSdbBlueprint(selectedBlueprint.id, { nodes: updatedNodes });
      setBlueprints((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setNewRuleLabel('');
      setNewRuleFix('');
      setStatusNote(`Added rule "${rule.label}" to ${updated.name}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save attribute rule.');
    }
  };

  const cleanHost = pdiInstanceUrl ? pdiInstanceUrl.replace(/\/$/, '') : '';

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--color-border)]">
        <div className="space-y-1 max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--color-text-primary)]">
            Service Data Blueprint & ROI
          </h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Model multi-hop CSDM 4 and CSDM 5 data contracts, measure exact universe compliance without row sampling and link rule gaps directly to MTTR, change risk and unused SAM licenses.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)] pt-1">
            <span>Zero row-cap sampling</span>
            <span aria-hidden="true">·</span>
            <span>Native CMDB Workspace companion</span>
            {cleanHost && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={`${cleanHost}/now/cmdb/home`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--color-action-primary)] hover:underline"
                >
                  Open CMDB Workspace <ExternalLink className="w-3 h-3" />
                </a>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenTasksWorkspace}
            className="px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
          >
            Actionable CI Tasks
          </button>
          {canEditBlueprints && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Blueprint
            </button>
          )}
          <button
            type="button"
            disabled={!canRunAudits || !selectedBlueprint || runningAudit}
            onClick={() => void handleRunAudit()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)] disabled:opacity-50 whitespace-nowrap"
          >
            {runningAudit ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {runningAudit ? 'Auditing Universe' : 'Run Exact Audit'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusNote && (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-3 text-sm text-[var(--color-text-primary)] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--color-action-primary)]" />
          <span>{statusNote}</span>
        </div>
      )}

      {showCreateForm && canEditBlueprints && (
        <form
          onSubmit={handleCreateBlueprint}
          className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1">Blueprint Name</label>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Payments Walk Service Map"
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1">CSDM Stage</label>
            <select
              value={newStage}
              onChange={(e) => setNewStage(e.target.value as SdbCsdmStage)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-3 py-2 text-sm"
            >
              <option value="Foundation">Foundation</option>
              <option value="Crawl">Crawl</option>
              <option value="Walk">Walk</option>
              <option value="Run">Run</option>
              <option value="Fly">Fly</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1">Framework</label>
            <select
              value={newFramework}
              onChange={(e) => setNewFramework(e.target.value as SdbFrameworkFamily)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-3 py-2 text-sm"
            >
              <option value="CSDM 5">CSDM 5</option>
              <option value="CSDM 4">CSDM 4</option>
              <option value="DORA">DORA</option>
              <option value="AI Governance">AI Governance</option>
              <option value="Custom">Custom</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1">Primary Table</label>
            <input
              type="text"
              value={newTable}
              onChange={(e) => setNewTable(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1">Scope Description</label>
            <input
              type="text"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Explain governance intent and stakeholder target."
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-end justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-2 rounded-lg border border-[var(--color-border)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)]"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-8 text-sm text-[var(--color-text-muted)]">
          Loading Service Data Blueprint models and exact audit telemetry...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] overflow-hidden">
            <div className="p-3 border-b border-[var(--color-border)] flex flex-wrap gap-1">
              {STAGE_FILTERS.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  onClick={() => setStageFilter(stage)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    stageFilter === stage
                      ? 'bg-[var(--color-action-primary)] text-white'
                      : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                  }`}
                >
                  {stage}
                </button>
              ))}
            </div>

            <div className="divide-y divide-[var(--color-border)]">
              {filteredBlueprints.length === 0 ? (
                <div className="p-6 text-sm text-[var(--color-text-muted)]">No blueprints match this CSDM stage.</div>
              ) : (
                filteredBlueprints.map((bp) => {
                  const isSelected = selectedBlueprint?.id === bp.id;
                  const ruleTotal =
                    bp.nodes.reduce((acc, n) => acc + n.attributeRules.length, 0) + bp.relationships.length;
                  return (
                    <button
                      key={bp.id}
                      type="button"
                      onClick={() => setSelectedId(bp.id)}
                      className={`w-full text-left p-4 transition-colors ${
                        isSelected ? 'bg-[var(--color-bg-subtle)]' : 'hover:bg-[var(--color-bg-subtle)]/60'
                      }`}
                    >
                      <div className="text-sm font-semibold text-[var(--color-text-primary)]">{bp.name}</div>
                      <div className="mt-1 text-xs text-[var(--color-text-muted)] flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span>{bp.csdmStage}</span>
                        <span aria-hidden="true">·</span>
                        <span>{bp.frameworkFamily}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ruleTotal} rules</span>
                        <span aria-hidden="true">·</span>
                        <span>{bp.active ? 'Active' : 'Paused'}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="xl:col-span-8 space-y-6">
            {selectedBlueprint && (
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--color-text-primary)]">{selectedBlueprint.name}</h2>
                    <p className="text-sm text-[var(--color-text-secondary)] mt-1">{selectedBlueprint.description}</p>
                    <div className="mt-2 text-xs text-[var(--color-text-muted)] flex flex-wrap items-center gap-2">
                      <span>{selectedBlueprint.nodes.length} entity nodes</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedBlueprint.relationships.length} relationship hops</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Cron {selectedBlueprint.scheduleCron}</span>
                    </div>
                  </div>
                  {canEditBlueprints && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCloneSelected()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[var(--color-border)] text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Clone
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(selectedBlueprint)}
                        className="px-2.5 py-1.5 rounded border border-[var(--color-border)] text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
                      >
                        {selectedBlueprint.active ? 'Pause' : 'Activate'}
                      </button>
                      {!selectedBlueprint.isTemplate && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteBlueprint(selectedBlueprint)}
                          className="p-1.5 rounded border border-[var(--color-border)] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                          title="Delete blueprint"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[var(--color-border)]">
                  {selectedBlueprint.nodes.map((node) => (
                    <div key={node.id} className="rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] p-3">
                      <div className="text-xs font-semibold text-[var(--color-text-primary)]">{node.label}</div>
                      <div className="text-[11px] font-mono text-[var(--color-text-muted)] mt-0.5">{node.tableName}</div>
                      <ul className="mt-2 space-y-1 text-xs text-[var(--color-text-secondary)]">
                        {node.attributeRules.map((rule) => (
                          <li key={rule.id} className="truncate" title={rule.plainEnglishFix}>
                            {rule.label} ({rule.severity})
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

                {selectedBlueprint.relationships.length > 0 && (
                  <div className="text-xs text-[var(--color-text-secondary)] space-y-1 pt-2 border-t border-[var(--color-border)]">
                    <div className="font-semibold text-[var(--color-text-primary)]">Required CSDM Traversal Hops</div>
                    {selectedBlueprint.relationships.map((rel) => (
                      <div key={rel.id} className="font-mono text-[11px] text-[var(--color-text-muted)]">
                        {rel.sourceTable} —[{rel.relType}]→ {rel.targetTable} (min {rel.minCardinality})
                      </div>
                    ))}
                  </div>
                )}

                {canEditBlueprints && !selectedBlueprint.isTemplate && (
                  <form onSubmit={handleAddRuleToFirstNode} className="pt-3 border-t border-[var(--color-border)] grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      value={newRuleField}
                      onChange={(e) => setNewRuleField(e.target.value)}
                      placeholder="Column (owned_by)"
                      className="rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={newRuleLabel}
                      onChange={(e) => setNewRuleLabel(e.target.value)}
                      placeholder="Rule label"
                      className="rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={newRuleSeverity}
                      onChange={(e) => setNewRuleSeverity(e.target.value as SdbRuleSeverity)}
                      className="rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                    </select>
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)]"
                    >
                      Add Rule
                    </button>
                  </form>
                )}
              </div>
            )}

            {activeRun ? (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4">
                    <div className="text-xs text-[var(--color-text-muted)]">Exact Universe Compliance</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">{activeRun.overallCompliancePct}%</div>
                    <div className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      {activeRun.exactUniverseCount.toLocaleString()} CIs audited
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4">
                    <div className="text-xs text-[var(--color-text-muted)]">Blast Radius Score</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">{activeRun.totalBlastRadiusScore.toLocaleString()}</div>
                    <div className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      {activeRun.failCount.toLocaleString()} failing checks
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4">
                    <div className="text-xs text-[var(--color-text-muted)]">MTTR Delta (Linked vs Unlinked)</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">
                      {formatMetric(activeRun.roiMetrics.mttrDeltaMin, ' min')}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      Emergency changes: {formatMetric(activeRun.roiMetrics.emergencyChangePct, '%')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4">
                    <div className="text-xs text-[var(--color-text-muted)]">Measured Annual ROI</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">
                      {activeRun.roiMetrics.estimatedAnnualRoiUsd !== null
                        ? `$${activeRun.roiMetrics.estimatedAnnualRoiUsd.toLocaleString()}`
                        : 'Insufficient Data'}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      Unused SAM licenses: {activeRun.roiMetrics.unusedLicenseCount.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[var(--color-border)] flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold">Rule Compliance & Business Service Impact</div>
                    <div className="flex items-center gap-2">
                      {selectedBlueprintRuns.length > 1 && (
                        <select
                          value={activeRun.id}
                          onChange={(e) => {
                            const found = auditRuns.find((r) => r.id === e.target.value);
                            if (found) setActiveRun(found);
                          }}
                          className="rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] px-2 py-1 text-xs font-mono"
                        >
                          {selectedBlueprintRuns.map((run) => (
                            <option key={run.id} value={run.id}>
                              {run.executedAt.slice(0, 19).replace('T', ' ')} ({run.overallCompliancePct}%)
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        disabled={loadingBrief}
                        onClick={() => void handleGenerateBrief()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--color-border)] bg-[var(--color-bg-canvas)] text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {loadingBrief ? 'Analyzing' : 'Remediation Brief'}
                      </button>
                    </div>
                  </div>

                  {aiBrief && (
                    <div className="px-4 py-3 border-b border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 space-y-1.5 text-xs">
                      <div className="font-semibold text-[var(--color-text-primary)]">{aiBrief.headline}</div>
                      <ul className="list-disc pl-5 space-y-0.5 text-[var(--color-text-secondary)]">
                        {aiBrief.priorityActions.map((act, idx) => (
                          <li key={idx}>{act}</li>
                        ))}
                      </ul>
                      <div className="text-[11px] text-[var(--color-text-muted)]">{aiBrief.guardrailNote}</div>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--color-border)] text-[var(--color-text-muted)]">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Rule</th>
                          <th className="py-2.5 px-3 font-medium">Table</th>
                          <th className="py-2.5 px-3 font-medium">Severity</th>
                          <th className="py-2.5 px-3 font-medium text-right">Pass</th>
                          <th className="py-2.5 px-3 font-medium text-right">Fail</th>
                          <th className="py-2.5 px-3 font-medium text-right">Compliance</th>
                          <th className="py-2.5 px-4 font-medium text-right">Blast Radius</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {activeRun.ruleResults.map((rr) => (
                          <tr key={rr.ruleId} className="hover:bg-[var(--color-bg-subtle)]/40">
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-[var(--color-text-primary)]">{rr.ruleLabel}</div>
                              {rr.impactedBusinessServices.length > 0 && (
                                <div className="text-[11px] text-[var(--color-text-muted)] mt-0.5">
                                  Impacts: {rr.impactedBusinessServices.join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[var(--color-text-secondary)]">{rr.tableName}</td>
                            <td className="py-2.5 px-3 capitalize">{rr.severity}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{rr.passedCount.toLocaleString()}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-medium">{rr.failedCount.toLocaleString()}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{rr.compliancePct}%</td>
                            <td className="py-2.5 px-4 text-right tabular-nums">{rr.blastRadiusScore.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-8 text-center space-y-3">
                <div className="text-sm font-medium text-[var(--color-text-primary)]">
                  No Service Data Blueprint audit runs recorded yet
                </div>
                <p className="text-xs text-[var(--color-text-muted)] max-w-md mx-auto">
                  Select any CSDM 4 or CSDM 5 blueprint on the left and run an exact audit to measure compliance, upstream blast radius and ROI.
                </p>
                <button
                  type="button"
                  disabled={!canRunAudits || !selectedBlueprint || runningAudit}
                  onClick={() => void handleRunAudit()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)] disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run First Audit
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
