import React, { useState, useMemo } from 'react';
import { ConfigurationItem, CiRelationship } from '../../types/csdm';
import {
  Filter,
  MoreVertical,
  Search,
  CheckCircle2,
  Server,
  Layers,
} from 'lucide-react';

interface BusinessAppTreemapProps {
  businessApp: ConfigurationItem;
  supportingCis: ConfigurationItem[];
  relationships?: CiRelationship[];
  selectedCi: ConfigurationItem | null;
  onSelectCi: (ci: ConfigurationItem) => void;
  hoveredCiId: string | null;
  onHoverCi: (id: string | null) => void;
  simulatedOutageId?: string | null;
}

interface TreemapItem {
  id: string;
  name: string;
  ci: ConfigurationItem;
  category: string;
  relationCount: number;
}

interface TreemapGroup {
  id: 'app_components' | 'client_hosts' | 'pdu_groups';
  title: string;
  subtitle: string;
  count: number;
  headerBg: string;
  headerText: string;
  containerBg: string;
  items: TreemapItem[];
}

export const BusinessAppTreemap: React.FC<BusinessAppTreemapProps> = ({
  businessApp,
  supportingCis,
  relationships = [],
  selectedCi,
  onSelectCi,
  hoveredCiId,
  onHoverCi,
  simulatedOutageId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<
    'all' | 'app_components' | 'client_hosts' | 'pdu_groups'
  >('all');
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const relCountByCi = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of relationships) {
      map.set(r.sourceId, (map.get(r.sourceId) || 0) + 1);
      map.set(r.targetId, (map.get(r.targetId) || 0) + 1);
    }
    return map;
  }, [relationships]);

  const groups = useMemo<TreemapGroup[]>(() => {
    const appServiceSet = new Set([
      'app_component',
      'web_server',
      'database',
      'database_cluster',
      'microservice',
      'application_service',
      'technical_service',
      'technical_service_offering',
      'app_layer',
      'api_gateway',
      'load_balancer',
      'business_service',
      'business_service_offering',
      'business_application',
    ]);

    const computeSet = new Set([
      'virtual_host',
      'virtual_machine',
      'kubernetes_cluster',
      'k8s_pod',
    ]);

    const appCompItems: TreemapItem[] = [];
    const computeItems: TreemapItem[] = [];
    const foundationItems: TreemapItem[] = [];

    for (const ci of supportingCis) {
      const item: TreemapItem = {
        id: ci.id,
        name: ci.name,
        ci,
        category: ci.ciClass || ci.category,
        relationCount: relCountByCi.get(ci.id) || 0,
      };
      if (computeSet.has(ci.category)) {
        computeItems.push(item);
      } else if (appServiceSet.has(ci.category)) {
        appCompItems.push(item);
      } else {
        foundationItems.push(item);
      }
    }

    return [
      {
        id: 'app_components',
        title: 'Applications, Services & Databases',
        subtitle: 'Mapped applications, technical services, web servers and DB CIs from PDI',
        count: appCompItems.length,
        headerBg: 'bg-[var(--color-info-bg)] border-[var(--color-border-strong)]',
        headerText: 'text-[var(--color-info-text)]',
        containerBg: 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]',
        items: appCompItems,
      },
      {
        id: 'client_hosts',
        title: 'Servers, VMs & Compute Hosts',
        subtitle: 'Discovered compute servers, virtual machines and clusters',
        count: computeItems.length,
        headerBg: 'bg-[var(--color-warning-bg)] border-amber-500/40',
        headerText: 'text-[var(--color-warning-text)]',
        containerBg: 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]',
        items: computeItems,
      },
      {
        id: 'pdu_groups',
        title: 'Network, Storage & Foundation CIs',
        subtitle: 'Switches, datacenters, cloud storage, power and foundation records',
        count: foundationItems.length,
        headerBg: 'bg-[var(--color-success-bg)] border-[var(--color-action-primary)]/40',
        headerText: 'text-[var(--color-success-text)]',
        containerBg: 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]',
        items: foundationItems,
      },
    ];
  }, [supportingCis, relCountByCi]);

  const totalCount = supportingCis.length;

  const filteredGroups = useMemo(() => {
    return groups
      .filter((g) => activeFilter === 'all' || g.id === activeFilter)
      .map((g) => {
        if (!searchQuery.trim()) return g;
        const q = searchQuery.toLowerCase();
        const filteredItems = g.items.filter(
          (it) =>
            it.name.toLowerCase().includes(q) ||
            it.id.toLowerCase().includes(q) ||
            it.category.toLowerCase().includes(q) ||
            (it.ci.ipAddress || '').toLowerCase().includes(q),
        );
        return {
          ...g,
          items: filteredItems,
        };
      });
  }, [groups, activeFilter, searchQuery]);

  const unownedCount = supportingCis.filter((c) => !c.owner).length;

  return (
    <div className="ui-surface relative flex flex-col w-full h-full rounded-2xl overflow-hidden select-none">
      {/* Card Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface-raised)] z-20 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-[var(--color-action-primary)] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs md:text-sm font-semibold text-[var(--color-text-primary)] tracking-tight truncate">
              Supporting Infrastructure Breakdown
            </h3>
            <div className="text-[11px] font-mono text-[#0a76db] dark:text-[#6fb5f7] font-medium truncate tabular-nums">
              {businessApp.name}: {totalCount} linked CIs
            </div>
          </div>
        </div>

        {/* Top Right Actions */}
        <div className="flex items-center gap-1.5 relative shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsFilterOpen(!isFilterOpen)}
              className={`ui-btn-secondary p-1.5 rounded-lg flex items-center gap-1.5 text-xs cursor-pointer ${
                activeFilter !== 'all' ? '!border-[var(--color-action-primary)]' : ''
              }`}
              title="Filter Infrastructure Groups"
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="text-[10px] font-bold bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] px-1.5 py-0.2 rounded-full font-mono">
                {activeFilter === 'all' ? 'All' : 'Filtered'}
              </span>
            </button>

            {isFilterOpen && (
              <div className="ui-surface absolute right-0 top-full mt-1.5 w-60 rounded-xl p-2 z-50">
                <div className="text-[11px] font-semibold text-[var(--color-text-secondary)] px-2 py-1 uppercase tracking-wider">
                  Resource Subsets
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('all');
                    setIsFilterOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                    activeFilter === 'all'
                      ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold'
                      : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                  }`}
                >
                  <span>All Groups ({totalCount})</span>
                  {activeFilter === 'all' && <CheckCircle2 className="w-3.5 h-3.5" />}
                </button>
                {groups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => {
                      setActiveFilter(grp.id);
                      setIsFilterOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                      activeFilter === grp.id
                        ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    <span className="truncate pr-2">
                      {grp.title} ({grp.count})
                    </span>
                    {activeFilter === grp.id && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Treemap Options"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>

            {isMenuOpen && (
              <div className="ui-surface absolute right-0 top-full mt-1.5 w-44 rounded-xl p-1.5 z-50">
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('all');
                    setSearchQuery('');
                    setIsMenuOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] cursor-pointer"
                >
                  Reset View
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Search Input Bar */}
      <div className="px-4 py-2 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] flex items-center justify-between gap-2 flex-wrap">
        <div className="ui-input flex items-center rounded-lg px-2.5 py-1 w-64 max-w-full">
          <Search className="w-3 h-3 text-[var(--color-text-secondary)] mr-1.5 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter CIs by name, class, IP..."
            className="bg-transparent border-none text-[11px] text-[var(--color-text-primary)] placeholder-[var(--color-text-disabled)] outline-none w-full"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] text-[10px] cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>

        <div className="text-[11px] font-mono text-[var(--color-text-secondary)] flex items-center gap-3 tabular-nums">
          <span>
            Unowned CIs:{' '}
            <strong
              className={
                unownedCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-[var(--color-action-primary)]'
              }
            >
              {unownedCount}
            </strong>
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {totalCount === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--color-text-secondary)] border border-[var(--color-border-default)] rounded-xl bg-[var(--color-bg-subtle)]">
            No supporting <code className="text-[#0a76db] dark:text-[#6fb5f7]">cmdb_rel_ci</code> records linked to{' '}
            <strong className="text-[var(--color-text-primary)]">{businessApp.name}</strong> in the connected PDI.
          </div>
        ) : (
          filteredGroups.map((group) => (
            <div
              key={group.id}
              className={`rounded-xl border ${group.containerBg} p-3 transition-all duration-200`}
            >
              <div className="flex items-center justify-between mb-2.5 pb-1.5 border-b border-[var(--color-border-default)]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-xs font-mono font-bold px-2 py-0.5 rounded-md border ${group.headerBg} ${group.headerText} tabular-nums`}
                  >
                    {group.title}: {group.count}
                  </span>
                  <span className="text-[10px] text-[var(--color-text-secondary)]">
                    {group.subtitle}
                  </span>
                </div>
              </div>

              {group.items.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-[var(--color-text-disabled)] italic">
                  No CIs in this category match current filters.
                </div>
              ) : group.id === 'app_components' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {group.items.map((item) => {
                    const isSelected = selectedCi?.id === item.ci.id;
                    const isHovered = hoveredCiId === item.ci.id;
                    const isOutage = simulatedOutageId === item.ci.id;

                    return (
                      <div
                        key={item.id}
                        onClick={() => onSelectCi(item.ci)}
                        onMouseEnter={() => onHoverCi(item.ci.id)}
                        onMouseLeave={() => onHoverCi(null)}
                        className={`ui-interactive relative p-2 rounded-lg cursor-pointer text-left flex flex-col justify-between min-h-[58px] ${
                          isOutage
                            ? '!bg-[var(--color-danger-bg)] !border-red-500 text-[var(--color-danger-text)] ring-2 ring-red-500/40 animate-pulse'
                            : isSelected
                              ? '!bg-[var(--color-info-bg)] !border-[#0a76db] dark:!border-[#6fb5f7] ring-2 ring-[#0a76db]/35'
                              : isHovered
                                ? '!border-[var(--color-action-primary)]'
                                : ''
                        }`}
                      >
                        <div className="text-[11px] font-mono text-[var(--color-text-primary)] font-semibold line-clamp-2 leading-tight break-all">
                          {item.name}
                        </div>
                        {(item.ci.region || item.ci.attributes?.userCount) && (
                          <div className="text-[9px] font-mono text-[var(--color-text-secondary)] truncate mt-0.5">
                            {item.ci.region || ''}
                            {item.ci.region && item.ci.attributes?.userCount ? ' • ' : ''}
                            {item.ci.attributes?.userCount ? `${item.ci.attributes.userCount} users` : ''}
                          </div>
                        )}

                        <div className="mt-1.5 flex items-center justify-between text-[9px] font-mono border-t border-[var(--color-border-default)] pt-1">
                          <span className="truncate max-w-[95px] text-[var(--color-text-secondary)]">
                            {item.ci.ciClass || item.ci.category}
                          </span>
                          <span className="text-[#0a76db] dark:text-[#6fb5f7] font-semibold tabular-nums">
                            {item.ci.hasLiveTelemetry
                              ? `${item.ci.metrics.cpuUsage}%`
                              : `${item.relationCount} rels`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {group.items.map((item) => {
                    const isSelected = selectedCi?.id === item.ci.id;
                    const isHovered = hoveredCiId === item.ci.id;
                    const isOutage = simulatedOutageId === item.ci.id;

                    return (
                      <div
                        key={item.id}
                        onClick={() => onSelectCi(item.ci)}
                        onMouseEnter={() => onHoverCi(item.ci.id)}
                        onMouseLeave={() => onHoverCi(null)}
                        className={`ui-interactive relative p-3 rounded-xl cursor-pointer ${
                          isOutage
                            ? '!bg-[var(--color-danger-bg)] !border-red-500 text-[var(--color-danger-text)] ring-2 ring-red-500/40 animate-pulse'
                            : isSelected
                              ? '!bg-[var(--color-info-bg)] !border-[#0a76db] dark:!border-[#6fb5f7] ring-2 ring-[#0a76db]/35'
                              : isHovered
                                ? '!border-[var(--color-action-primary)]'
                                : ''
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5 gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {group.id === 'client_hosts' ? (
                              <Server className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : (
                              <Layers className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0" />
                            )}
                            <span className="font-mono font-bold text-[var(--color-text-primary)] text-xs truncate">
                              {item.name}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)] shrink-0 tabular-nums">
                            {item.relationCount} rels
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-1 text-[10px] font-mono text-[var(--color-text-secondary)] mt-2 border-t border-[var(--color-border-default)] pt-1.5">
                          <div className="truncate">
                            <span>Class: </span>
                            <span className="text-[var(--color-text-primary)]">
                              {item.ci.ciClass || item.ci.category}
                            </span>
                          </div>
                          <div className="truncate">
                            <span>IP: </span>
                            <span className="text-[var(--color-action-primary)]">
                              {item.ci.ipAddress || '-'}
                            </span>
                          </div>
                          <div className="truncate">
                            <span>Loc: </span>
                            <span className="text-[var(--color-text-primary)]">
                              {item.ci.region || '-'}
                            </span>
                          </div>
                          <div className="truncate">
                            <span>Owner: </span>
                            <span className="text-[var(--color-text-primary)]">
                              {item.ci.owner || 'Unassigned'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Bottom Summary Bar */}
      <div className="px-4 py-2 bg-[var(--color-bg-surface-raised)] border-t border-[var(--color-border-default)] flex items-center justify-between text-[11px] font-mono text-[var(--color-text-secondary)]">
        <div className="flex items-center gap-4 flex-wrap tabular-nums">
          <span>
            Apps/Services: <strong className="text-[#0a76db] dark:text-[#6fb5f7]">{groups[0].count}</strong>
          </span>
          <span>
            Compute/Hosts: <strong className="text-[var(--color-text-primary)]">{groups[1].count}</strong>
          </span>
          <span>
            Foundation/Infra: <strong className="text-[var(--color-action-primary)]">{groups[2].count}</strong>
          </span>
        </div>
        <div className="text-[var(--color-text-disabled)] text-[10px] hidden sm:block">
          Click any CI to inspect in Topology Graph
        </div>
      </div>
    </div>
  );
};
