import React, { useState, useEffect } from 'react';
import {
  X,
  Crosshair,
  Activity,
  Server,
  Edit3,
  Check,
  ShieldAlert,
  ArrowUpRight,
  ArrowDownRight,
  BookOpen,
  Users,
} from 'lucide-react';
import { ConfigurationItem, CiRelationship, PdiOperationalData, UserRole } from '../../types/csdm';
import { saveCiOverride } from '../../services/enterpriseApi';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave } from './Autosave';

interface NodeInspectorDrawerProps {
  ci: ConfigurationItem | null;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  onClose: () => void;
  onSelectCi: (ci: ConfigurationItem) => void;
  onIsolateCi: (ciId: string | null) => void;
  isIsolated: boolean;
  onOpenBlastRadius: (ci: ConfigurationItem) => void;
  userRole: UserRole;
  onCiUpdated: (updatedCi: ConfigurationItem) => void;
  /**
   * The open project. CI edits are saved to the database for that project's customer and shown
   * over the CI data from then on. Without a project, attributes are read-only.
   */
  projectId?: string | null;
  projectLabel?: string;
}

export const NodeInspectorDrawer: React.FC<NodeInspectorDrawerProps> = ({
  ci,
  cis,
  relationships,
  operationalData,
  onClose,
  onSelectCi,
  onIsolateCi,
  isIsolated,
  onOpenBlastRadius,
  userRole,
  onCiUpdated,
  projectId = null,
  projectLabel,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editedOwner, setEditedOwner] = useState(ci?.owner || '');
  const [editedCriticality, setEditedCriticality] = useState(ci?.criticality || 'operational');
  const [formKey, setFormKey] = useState('closed');

  useEffect(() => {
    if (ci) {
      setEditedOwner(ci.owner);
      setEditedCriticality(ci.criticality);
      setIsEditing(false);
    }
  }, [ci?.id]);

  const canEditRole = userRole === 'enterprise_architect' || userRole === 'sre_operations';
  const canEdit = canEditRole && Boolean(projectId);

  // Edits save themselves (no Save button) to the project's customer in the database. Nothing is
  // written to ServiceNow.
  const ciSave = useAutosave(
    { owner: editedOwner, criticality: editedCriticality },
    {
      recordId: ci?.id || null,
      resetKey: formKey,
      enabled: isEditing && canEdit && Boolean(ci),
      update: async (ciId, patch) => {
        const current = ci!;
        const r = await saveCiOverride(projectId!, ciId, { ...(patch as Record<string, string>), ciName: current.name });
        onCiUpdated({
          ...current,
          ...(r.data.owner !== undefined ? { owner: r.data.owner } : {}),
          ...(r.data.criticality ? { criticality: r.data.criticality } : {}),
        });
        return r;
      },
    },
  );

  if (!ci) return null;

  const upstreamRels = relationships.filter((r) => r.targetId === ci.id);
  const upstreamCis = upstreamRels
    .map((r) => ({ rel: r, ci: cis.find((c) => c.id === r.sourceId) }))
    .filter((item): item is { rel: CiRelationship; ci: ConfigurationItem } => !!item.ci);

  const downstreamRels = relationships.filter((r) => r.sourceId === ci.id);
  const downstreamCis = downstreamRels
    .map((r) => ({ rel: r, ci: cis.find((c) => c.id === r.targetId) }))
    .filter((item): item is { rel: CiRelationship; ci: ConfigurationItem } => !!item.ci);


  const getStatusPill = (status: string) => {
    if (status === 'critical') {
      return 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-red-500/40';
    }
    if (status === 'degraded') {
      return 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-amber-500/40';
    }
    return 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-border-strong)]';
  };

  return (
    <aside
      aria-label="Configuration Item Inspector"
      className="fixed top-14 right-0 bottom-[var(--demo-banner-h,0px)] w-full sm:w-96 md:w-[420px] max-w-full bg-[var(--color-bg-surface)] border-l border-[var(--color-border-strong)] shadow-2xl z-30 flex flex-col overflow-hidden text-xs"
    >
      {/* Drawer Header */}
      <div className="p-4 border-b border-[var(--color-border-default)] flex items-start justify-between bg-[var(--color-bg-surface-raised)]">
        <div className="min-w-0 pr-2">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#0a76db] dark:text-[#6fb5f7] font-semibold">
              Tier {ci.tier} • {ci.domain.replace(/_/g, ' ')}
            </span>
            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase ${getStatusPill(ci.status)}`}>
              {ci.status}
            </span>
          </div>
          <h2 className="text-sm font-bold text-[var(--color-text-primary)] leading-snug break-words">
            {ci.name}
          </h2>
          <span className="text-[11px] font-mono text-[var(--color-text-secondary)]">{ci.id}</span>
        </div>
        <button
          id="btn-close-drawer"
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="ui-btn-secondary p-1.5 rounded-lg shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Action Bar */}
      <div className="p-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] flex items-center gap-2">
        <button
          id="btn-isolate-ci"
          type="button"
          onClick={() => onIsolateCi(isIsolated ? null : ci.id)}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg font-semibold transition cursor-pointer ${
            isIsolated ? 'ui-btn-primary' : 'ui-btn-secondary'
          }`}
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>{isIsolated ? 'Clear Isolation' : 'Isolate Subgraph'}</span>
        </button>

        <button
          id="btn-blast-radius-action"
          type="button"
          onClick={() => onOpenBlastRadius(ci)}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg font-semibold bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-red-500/40 hover:border-red-500 transition cursor-pointer"
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Blast Radius</span>
        </button>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Telemetry or Factual CMDB Discovery Summary */}
        {ci.hasLiveTelemetry ? (
          <div className="ui-surface rounded-xl p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                Live Telemetry Gauges
              </span>
              <span className="text-[10px] font-mono text-[var(--color-action-primary)] font-semibold tabular-nums">
                {ci.metrics?.uptimePercentage ?? 0}% Uptime
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)] mb-1 flex items-center justify-between">
                  <span>CPU Load</span>
                  <span className="font-mono text-[var(--color-text-primary)] font-bold tabular-nums">
                    {ci.metrics?.cpuUsage ?? 0}%
                  </span>
                </div>
                <div className="w-full bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] h-1.5 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      (ci.metrics?.cpuUsage ?? 0) > 80
                        ? 'bg-red-500'
                        : (ci.metrics?.cpuUsage ?? 0) > 60
                        ? 'bg-amber-500'
                        : 'bg-[var(--color-action-primary)]'
                    }`}
                    style={{ width: `${ci.metrics?.cpuUsage ?? 0}%` }}
                  />
                </div>
              </div>

              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)] mb-1 flex items-center justify-between">
                  <span>Memory</span>
                  <span className="font-mono text-[var(--color-text-primary)] font-bold tabular-nums">
                    {ci.metrics?.memoryUsage ?? 0}%
                  </span>
                </div>
                <div className="w-full bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] h-1.5 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      (ci.metrics?.memoryUsage ?? 0) > 80
                        ? 'bg-red-500'
                        : (ci.metrics?.memoryUsage ?? 0) > 60
                        ? 'bg-amber-500'
                        : 'bg-[#0a76db] dark:bg-[#6fb5f7]'
                    }`}
                    style={{ width: `${ci.metrics?.memoryUsage ?? 0}%` }}
                  />
                </div>
              </div>

              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Latency</div>
                <div className="text-sm font-mono font-bold text-[var(--color-text-primary)] mt-0.5 tabular-nums">
                  {ci.metrics?.latencyMs ?? 0}{' '}
                  <span className="text-[10px] text-[var(--color-text-disabled)]">ms</span>
                </div>
              </div>

              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Traffic / Error</div>
                <div className="text-sm font-mono font-bold text-[var(--color-text-primary)] mt-0.5 tabular-nums">
                  {(ci.metrics?.requestsPerSec ?? 0).toLocaleString()}
                  <span className="text-[10px] text-[var(--color-text-disabled)] font-normal"> rps</span>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 ml-1">
                    ({ci.metrics?.errorRate ?? 0}%)
                  </span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="ui-surface rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                PDI Discovery &amp; Governance
              </span>
              <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                {ci.ciClass || ci.category}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Discovery Source</div>
                <div className="text-[var(--color-text-primary)] font-medium truncate mt-0.5">
                  {ci.discoverySource || 'Unrecorded'}
                </div>
              </div>
              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Last Updated</div>
                <div className="text-[var(--color-text-primary)] font-mono truncate mt-0.5">
                  {typeof ci.lastDiscoveredDaysAgo === 'number'
                    ? `${ci.lastDiscoveredDaysAgo}d ago`
                    : ci.sysUpdatedOn || 'Unknown'}
                </div>
              </div>
              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Support Group</div>
                <div className="text-[var(--color-text-primary)] truncate mt-0.5">
                  {ci.supportGroup || 'Unassigned'}
                </div>
              </div>
              <div className="bg-[var(--color-bg-subtle)] p-2 rounded-lg border border-[var(--color-border-default)]">
                <div className="text-[10px] text-[var(--color-text-secondary)]">Serial Number</div>
                <div className="text-[var(--color-text-primary)] font-mono truncate mt-0.5">
                  {ci.serialNumber || '-'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Upstream Dependents */}
        <div className="ui-surface rounded-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
              <ArrowUpRight className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
              Upstream Dependents ({upstreamCis.length})
            </span>
            <span className="text-[10px] text-[var(--color-text-disabled)]">Impacted if fails</span>
          </div>

          {upstreamCis.length === 0 ? (
            <div className="text-[11px] text-[var(--color-text-secondary)] italic p-2 bg-[var(--color-bg-subtle)] rounded-lg border border-[var(--color-border-default)]">
              Top-level service with no upstream consumers.
            </div>
          ) : (
            <div className="space-y-1.5">
              {upstreamCis.map(({ rel, ci: upCi }) => (
                <button
                  key={upCi.id}
                  type="button"
                  onClick={() => onSelectCi(upCi)}
                  className="ui-interactive w-full text-left p-2 rounded-lg flex items-center justify-between group cursor-pointer"
                >
                  <div className="truncate pr-2">
                    <div className="text-[var(--color-text-primary)] font-medium group-hover:text-[var(--color-link)] truncate">
                      {upCi.name}
                    </div>
                    <div className="text-[10px] text-[var(--color-text-secondary)]">
                      {rel.label || rel.type.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded border uppercase font-mono shrink-0 ${getStatusPill(upCi.status)}`}>
                    {upCi.status}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Downstream Dependencies */}
        <div className="ui-surface rounded-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5">
              <ArrowDownRight className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              Downstream Dependencies ({downstreamCis.length})
            </span>
            <span className="text-[10px] text-[var(--color-text-disabled)]">Required infrastructure</span>
          </div>

          {downstreamCis.length === 0 ? (
            <div className="text-[11px] text-[var(--color-text-secondary)] italic p-2 bg-[var(--color-bg-subtle)] rounded-lg border border-[var(--color-border-default)]">
              Foundation layer with no downstream dependencies.
            </div>
          ) : (
            <div className="space-y-1.5">
              {downstreamCis.map(({ rel, ci: downCi }) => (
                <button
                  key={downCi.id}
                  type="button"
                  onClick={() => onSelectCi(downCi)}
                  className="ui-interactive w-full text-left p-2 rounded-lg flex items-center justify-between group cursor-pointer"
                >
                  <div className="truncate pr-2">
                    <div className="text-[var(--color-text-primary)] font-medium group-hover:text-[var(--color-link)] truncate">
                      {downCi.name}
                    </div>
                    <div className="text-[10px] text-[var(--color-text-secondary)]">
                      {rel.label || rel.type.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded border uppercase font-mono shrink-0 ${getStatusPill(downCi.status)}`}>
                    {downCi.status}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Linked Knowledge Articles & Subscribers */}
        {operationalData && (() => {
          const matchedKb = (operationalData.knowledgeArticles || []).filter(
            (kb) =>
              kb.cmdbCiId === ci.id ||
              (kb.cmdbCiName && kb.cmdbCiName.toLowerCase() === ci.name.toLowerCase()),
          );
          const matchedSubscribers = (operationalData.subscribers || []).filter(
            (sub) =>
              sub.serviceId === ci.id ||
              (sub.serviceName && sub.serviceName.toLowerCase() === ci.name.toLowerCase()),
          );
          if (matchedKb.length === 0 && matchedSubscribers.length === 0) return null;
          return (
            <div className="ui-surface rounded-xl p-3 space-y-2.5">
              {matchedKb.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5 mb-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                    <span>Knowledge Articles ({matchedKb.length})</span>
                  </div>
                  <div className="space-y-1">
                    {matchedKb.map((kb) => (
                      <div
                        key={kb.sysId || kb.number}
                        className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[10px]"
                      >
                        <div className="font-mono font-bold text-[var(--color-link)]">
                          {kb.number} · {kb.workflowState}
                        </div>
                        <div className="text-[var(--color-text-primary)] truncate">
                          {kb.shortDescription}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {matchedSubscribers.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-[var(--color-text-primary)] flex items-center gap-1.5 mb-1.5">
                    <Users className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                    <span>Subscribed Locations &amp; Depts ({matchedSubscribers.length})</span>
                  </div>
                  <div className="space-y-1">
                    {matchedSubscribers.map((sub) => (
                      <div
                        key={sub.sysId}
                        className="p-2 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] flex items-center justify-between text-[10px]"
                      >
                        <span className="text-[var(--color-text-primary)] truncate pr-2">
                          {sub.subscriberName || sub.departmentName || sub.locationName || 'Subscriber'}
                        </span>
                        <span className="font-mono text-[var(--color-link)] shrink-0">
                          {sub.userCountEstimate > 0 ? `${sub.userCountEstimate} users` : sub.sourceTable}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Configuration Item Metadata & RBAC Editing */}
        <div className="ui-surface rounded-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-[var(--color-text-primary)]">
              CMDB Attributes
            </span>
            {canEdit && !isEditing && (
              <button
                id="btn-edit-ci"
                type="button"
                onClick={() => {
                  setEditedOwner(ci.owner);
                  setEditedCriticality(ci.criticality);
                  setFormKey(`${projectId}:${ci.id}:${Date.now()}`);
                  setIsEditing(true);
                }}
                className="text-[var(--color-link)] hover:underline flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
              >
                <Edit3 className="w-3 h-3" /> Edit
              </button>
            )}
            {canEditRole && !projectId && (
              <span className="text-[10px] text-[var(--color-text-secondary)]">Open a project to edit</span>
            )}
            {isEditing && (
              <div className="flex items-center gap-2">
                <AutosaveStatus status={ciSave} />
                <button
                  type="button"
                  onClick={() => {
                    void ciSave.flush();
                    setIsEditing(false);
                  }}
                  className="ui-btn-secondary px-2 py-0.5 rounded flex items-center gap-0.5 text-[11px] cursor-pointer"
                >
                  <Check className="w-3 h-3" /> Done
                </button>
              </div>
            )}
          </div>
          {isEditing && (
            <p className="text-[10px] text-[var(--color-text-secondary)] mb-2">
              Saved for {projectLabel || 'this project'}'s customer in CI Compass only. Not written to ServiceNow.
            </p>
          )}

          <div className="space-y-2 text-[11px]">
            <div className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
              <span className="text-[var(--color-text-secondary)]">Category:</span>
              <span className="text-[var(--color-text-primary)] capitalize font-medium">
                {ci.category.replace(/_/g, ' ')}
              </span>
            </div>

            <div className="flex justify-between items-center py-1 border-b border-[var(--color-border-default)]">
              <span className="text-[var(--color-text-secondary)]">Criticality:</span>
              {isEditing ? (
                <select
                  value={editedCriticality}
                  aria-label="Criticality"
                  onChange={(e) => setEditedCriticality(e.target.value as ConfigurationItem['criticality'])}
                  className={`ui-input rounded px-1.5 py-0.5 text-[10px] ${fieldErrorClass(ciSave, 'criticality')}`}
                >
                  <option value="mission_critical">Mission Critical</option>
                  <option value="business_critical">Business Critical</option>
                  <option value="operational">Operational</option>
                  <option value="non_critical">Non Critical</option>
                </select>
              ) : (
                <span className="text-[var(--color-text-primary)] capitalize font-medium">
                  {ci.criticality.replace(/_/g, ' ')}
                </span>
              )}
            </div>

            <div className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
              <span className="text-[var(--color-text-secondary)]">Environment:</span>
              <span className="text-[var(--color-text-primary)] uppercase font-mono">{ci.environment}</span>
            </div>

            <div className="flex justify-between items-center py-1 border-b border-[var(--color-border-default)]">
              <span className="text-[var(--color-text-secondary)]">Owner:</span>
              {isEditing ? (
                <input
                  type="text"
                  value={editedOwner}
                  aria-label="Owner"
                  maxLength={200}
                  onChange={(e) => setEditedOwner(e.target.value)}
                  className={`ui-input rounded px-1.5 py-0.5 text-[10px] w-44 ${fieldErrorClass(ciSave, 'owner')}`}
                />
              ) : (
                <span className="text-[var(--color-text-primary)] font-medium truncate max-w-[160px]">
                  {ci.owner}
                </span>
              )}
            </div>

            <div className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
              <span className="text-[var(--color-text-secondary)]">Cost Center:</span>
              <span className="text-[var(--color-text-primary)] font-mono">{ci.costCenter}</span>
            </div>

            {ci.cloudProvider && (
              <div className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
                <span className="text-[var(--color-text-secondary)]">Provider &amp; Region:</span>
                <span className="text-[var(--color-text-primary)] font-mono">
                  {ci.cloudProvider} {ci.region ? `(${ci.region})` : ''}
                </span>
              </div>
            )}

            {ci.ipAddress && (
              <div className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
                <span className="text-[var(--color-text-secondary)]">IP Address:</span>
                <span className="text-[var(--color-text-primary)] font-mono">{ci.ipAddress}</span>
              </div>
            )}

            {ci.attributes &&
              Object.entries(ci.attributes).map(([key, val]) => (
                <div key={key} className="flex justify-between py-1 border-b border-[var(--color-border-default)]">
                  <span className="text-[var(--color-text-secondary)] capitalize">
                    {key.replace(/([A-Z])/g, ' $1')}:
                  </span>
                  <span className="text-[var(--color-text-primary)] font-mono truncate max-w-[160px]">
                    {String(val)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      </div>
    </aside>
  );
};
