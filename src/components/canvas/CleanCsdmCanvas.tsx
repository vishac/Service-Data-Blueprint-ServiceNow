import React, { useState, useRef, useMemo } from 'react';
import {
  ConfigurationItem,
  CiRelationship,
  CsdmDomain,
  CiStatus,
} from '../../types/csdm';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Search,
  LayoutGrid,
  GitBranch,
  Split,
  ChevronDown,
} from 'lucide-react';
import { InfrastructureToAppGraph } from './InfrastructureToAppGraph';
import { BusinessAppTreemap } from './BusinessAppTreemap';
import { DecisionPointsPanel } from './DecisionPointsPanel';
import { useTheme } from '../ui/ThemeContext';
import {
  getAvailableBusinessApps,
  getSupportingInfrastructureCis,
} from '../../services/graphHelpers';

interface CleanCsdmCanvasProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  activeDomains: Set<CsdmDomain>;
  selectedCi: ConfigurationItem | null;
  isolatedCiId: string | null;
  onSelectCi: (ci: ConfigurationItem) => void;
  activeIncident: { id: string; targetCiId: string; description: string } | null;
  onCaptureScreenshot?: () => void;
}

const TIER_CONFIG: {
  domain: CsdmDomain;
  tier: number;
  label: string;
  sublabel: string;
  badgeColor: string;
  borderColor: string;
  bgColor: string;
}[] = [
  {
    domain: 'sell_consume',
    tier: 1,
    label: 'Sell / Consume (Tier 1)',
    sublabel: 'Customer & Business Services, Offerings, SLAs',
    badgeColor: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-border-strong)]',
    borderColor: 'border-[#0a76db]/35 dark:border-[#6fb5f7]/35',
    bgColor: 'bg-[var(--color-bg-surface)]',
  },
  {
    domain: 'design',
    tier: 2,
    label: 'Design (Tier 2)',
    sublabel: 'Business Applications (APM), Models & Information Objects',
    badgeColor: 'bg-teal-500/15 text-teal-800 dark:text-teal-300 border-teal-500/35',
    borderColor: 'border-teal-600/35 dark:border-teal-400/35',
    bgColor: 'bg-[var(--color-bg-surface)]',
  },
  {
    domain: 'manage_technical_services',
    tier: 3,
    label: 'Manage Technical Services (Tier 3)',
    sublabel: 'Application Services (Prod/Dev/DR), Technical Service Offerings',
    badgeColor: 'bg-[var(--color-info-bg)] text-[#0a76db] dark:text-[#6fb5f7] border-[#0a76db]/35',
    borderColor: 'border-[#0a76db]/30 dark:border-[#6fb5f7]/30',
    bgColor: 'bg-[var(--color-bg-surface)]',
  },
  {
    domain: 'operate',
    tier: 4,
    label: 'Operate (Tier 4)',
    sublabel: 'Discovered Production Infrastructure: K8s, Microservices, DBs, Storage',
    badgeColor: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)]/40',
    borderColor: 'border-[var(--color-action-primary)]/35',
    bgColor: 'bg-[var(--color-bg-surface)]',
  },
  {
    domain: 'foundation',
    tier: 5,
    label: 'Foundation (Tier 5)',
    sublabel: 'Cloud Regions, Datacenters, Support Groups & Locations',
    badgeColor: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-amber-500/40',
    borderColor: 'border-amber-600/35 dark:border-amber-400/35',
    bgColor: 'bg-[var(--color-bg-surface)]',
  },
];

export const CleanCsdmCanvas: React.FC<CleanCsdmCanvasProps> = ({
  cis,
  relationships,
  activeDomains,
  selectedCi,
  isolatedCiId,
  onSelectCi,
  activeIncident,
}) => {
  const { resolvedTheme } = useTheme();
  const [viewLayout, setViewLayout] = useState<
    'dual_canvas' | 'csdm_swimlanes' | 'graph_focus' | 'treemap_focus'
  >('dual_canvas');

  const [targetBusinessAppId, setTargetBusinessAppId] = useState<string>('');
  const [isAppDropdownOpen, setIsAppDropdownOpen] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [hoveredCiId, setHoveredCiId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [simulatedOutageId, setSimulatedOutageId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);

  const availableBusinessApps = useMemo(() => getAvailableBusinessApps(cis), [cis]);

  const currentBusinessApp = useMemo(() => {
    return (
      cis.find((c) => c.id === targetBusinessAppId) ||
      availableBusinessApps[0]
    );
  }, [cis, targetBusinessAppId, availableBusinessApps]);

  const supportingInfrastructureCis = useMemo(
    () => getSupportingInfrastructureCis(currentBusinessApp, cis, relationships),
    [currentBusinessApp, cis, relationships],
  );

  const filteredCis = useMemo(() => {
    return cis.filter((ci) => {
      if (!activeDomains.has(ci.domain)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          ci.name.toLowerCase().includes(q) ||
          ci.id.toLowerCase().includes(q) ||
          ci.category.toLowerCase().includes(q) ||
          ci.owner.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [cis, activeDomains, searchQuery]);

  const activeFocusId = hoveredCiId || selectedCi?.id || isolatedCiId;
  const { upstreamSet, downstreamSet } = useMemo(() => {
    const up = new Set<string>();
    const down = new Set<string>();
    if (!activeFocusId) return { upstreamSet: up, downstreamSet: down };

    const traverseUp = (currId: string) => {
      relationships.forEach((rel) => {
        if (rel.targetId === currId && !up.has(rel.sourceId)) {
          up.add(rel.sourceId);
          traverseUp(rel.sourceId);
        }
      });
    };

    const traverseDown = (currId: string) => {
      relationships.forEach((rel) => {
        if (rel.sourceId === currId && !down.has(rel.targetId)) {
          down.add(rel.targetId);
          traverseDown(rel.targetId);
        }
      });
    };

    traverseUp(activeFocusId);
    traverseDown(activeFocusId);

    return { upstreamSet: up, downstreamSet: down };
  }, [activeFocusId, relationships]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.ci-card')) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPan({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleZoom = (delta: number) => {
    setZoom((prev) => Math.min(1.8, Math.max(0.6, prev + delta)));
  };

  const handleReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const getStatusIcon = (status: CiStatus) => {
    switch (status) {
      case 'operational':
        return <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0" />;
      case 'degraded':
        return <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
      case 'critical':
        return <Flame className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 animate-pulse" />;
      default:
        return <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-text-disabled)] shrink-0" />;
    }
  };

  const dotColor = resolvedTheme === 'dark' ? '#1b4332' : '#cbd5e1';

  return (
    <div className="relative w-full h-full bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] overflow-hidden select-none flex flex-col">
      {/* Top Application Bar with Target App Selector & View Modes */}
      <div className="z-30 px-4 py-2.5 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Left: Target Business Application Selector */}
        <div className="flex items-center gap-2 relative">
          <span className="text-[11px] font-mono text-[var(--color-text-secondary)] uppercase tracking-wider hidden sm:inline">
            Business App:
          </span>

          <div className="relative">
            <button
              type="button"
              onClick={() => setIsAppDropdownOpen(!isAppDropdownOpen)}
              disabled={!currentBusinessApp}
              className="ui-btn-secondary flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <div className="w-2 h-2 rounded-full bg-[var(--color-action-primary)] animate-pulse" />
              <span className="text-[var(--color-text-primary)]">
                {currentBusinessApp ? currentBusinessApp.name : 'No CIs Synced Yet'}
              </span>
              <span className="text-[10px] font-mono bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-border-default)] px-1.5 py-0.2 rounded tabular-nums">
                {supportingInfrastructureCis.length} CIs
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-secondary)] ml-0.5" />
            </button>

            {isAppDropdownOpen && (
              <div className="ui-surface absolute left-0 top-full mt-1.5 w-72 rounded-xl p-1.5 z-50 max-h-80 overflow-y-auto">
                <div className="text-[10px] font-semibold text-[var(--color-text-secondary)] px-2.5 py-1 uppercase tracking-wider">
                  Select Business Application
                </div>
                {availableBusinessApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setTargetBusinessAppId(app.id);
                      setIsAppDropdownOpen(false);
                      onSelectCi(app);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition cursor-pointer ${
                      currentBusinessApp?.id === app.id
                        ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold border border-[var(--color-border-strong)]'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-medium truncate">{app.name}</div>
                    </div>
                    {currentBusinessApp?.id === app.id && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Center: View Layout Switcher */}
        <div className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-1 text-xs gap-1">
          <button
            type="button"
            onClick={() => setViewLayout('dual_canvas')}
            className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1.5 transition cursor-pointer ${
              viewLayout === 'dual_canvas'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
            title="Split view: Infrastructure Radial Graph + Resource Breakdown"
          >
            <Split className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span>Dual Canvas (Reference)</span>
          </button>

          <button
            type="button"
            onClick={() => setViewLayout('csdm_swimlanes')}
            className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1.5 transition cursor-pointer ${
              viewLayout === 'csdm_swimlanes'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
            title="CSDM 5.0 5-Tier Swimlanes View"
          >
            <Layers className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
            <span>CSDM 5.0 Swimlanes</span>
          </button>

          <button
            type="button"
            onClick={() => setViewLayout('graph_focus')}
            className={`px-2.5 py-1 rounded-lg font-medium hidden md:flex items-center gap-1.5 transition cursor-pointer ${
              viewLayout === 'graph_focus'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
            title="Full Topology Graph"
          >
            <GitBranch className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span>Topology</span>
          </button>

          <button
            type="button"
            onClick={() => setViewLayout('treemap_focus')}
            className={`px-2.5 py-1 rounded-lg font-medium hidden md:flex items-center gap-1.5 transition cursor-pointer ${
              viewLayout === 'treemap_focus'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
            title="Full Resource Allocation Breakdown"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span>Treemap</span>
          </button>
        </div>

        {/* Right: Quick Search */}
        <div className="flex items-center gap-2">
          <div className="ui-input flex items-center rounded-xl px-2.5 py-1.5 w-44 md:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] shrink-0 mr-1.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search CIs & resources..."
              className="bg-transparent border-none text-xs text-[var(--color-text-primary)] placeholder-[var(--color-text-disabled)] outline-none w-full"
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
        </div>
      </div>

      {/* EMPTY STATE WHEN NO PDI CIS ARE LOADED */}
      {viewLayout !== 'csdm_swimlanes' && !currentBusinessApp && (
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <div className="ui-surface max-w-md rounded-2xl p-6 space-y-2">
            <div className="text-sm font-bold text-[var(--color-text-primary)]">
              No Configuration Items Synced
            </div>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Connect and scan your ServiceNow PDI using the top header controls to render live CMDB &amp; CSDM 5.0 dependencies.
            </p>
          </div>
        </div>
      )}

      {/* VIEW MODE 1: DUAL CANVAS */}
      {viewLayout === 'dual_canvas' && currentBusinessApp && (
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3 gap-3 pb-6">
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-3 min-h-[772px] lg:min-h-[440px]">
            <div className="w-full h-full min-h-[380px] flex flex-col overflow-hidden">
              <InfrastructureToAppGraph
                businessApp={currentBusinessApp}
                supportingCis={supportingInfrastructureCis}
                relationships={relationships}
                selectedCi={selectedCi}
                onSelectCi={onSelectCi}
                hoveredCiId={hoveredCiId}
                onHoverCi={setHoveredCiId}
                simulatedOutageId={simulatedOutageId}
              />
            </div>

            <div className="w-full h-full min-h-[380px] flex flex-col overflow-hidden">
              <BusinessAppTreemap
                businessApp={currentBusinessApp}
                supportingCis={supportingInfrastructureCis}
                relationships={relationships}
                selectedCi={selectedCi}
                onSelectCi={onSelectCi}
                hoveredCiId={hoveredCiId}
                onHoverCi={setHoveredCiId}
                simulatedOutageId={simulatedOutageId}
              />
            </div>
          </div>

          <div className="shrink-0">
            <DecisionPointsPanel
              businessApp={currentBusinessApp}
              supportingCis={supportingInfrastructureCis}
              relationships={relationships}
              selectedCi={selectedCi}
              onSelectCi={onSelectCi}
              simulatedOutageId={simulatedOutageId}
              onSimulateOutage={setSimulatedOutageId}
            />
          </div>
        </div>
      )}

      {/* VIEW MODE 2: TOPOLOGY FOCUS */}
      {viewLayout === 'graph_focus' && currentBusinessApp && (
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3 gap-3 pb-6">
          <div className="flex-1 w-full min-h-[440px] flex flex-col overflow-hidden">
            <InfrastructureToAppGraph
              businessApp={currentBusinessApp}
              supportingCis={supportingInfrastructureCis}
              relationships={relationships}
              selectedCi={selectedCi}
              onSelectCi={onSelectCi}
              hoveredCiId={hoveredCiId}
              onHoverCi={setHoveredCiId}
              simulatedOutageId={simulatedOutageId}
            />
          </div>
          <div className="shrink-0">
            <DecisionPointsPanel
              businessApp={currentBusinessApp}
              supportingCis={supportingInfrastructureCis}
              relationships={relationships}
              selectedCi={selectedCi}
              onSelectCi={onSelectCi}
              simulatedOutageId={simulatedOutageId}
              onSimulateOutage={setSimulatedOutageId}
            />
          </div>
        </div>
      )}

      {/* VIEW MODE 3: TREEMAP FOCUS */}
      {viewLayout === 'treemap_focus' && currentBusinessApp && (
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3 gap-3 pb-6">
          <div className="flex-1 w-full min-h-[440px] flex flex-col overflow-hidden">
            <BusinessAppTreemap
              businessApp={currentBusinessApp}
              supportingCis={supportingInfrastructureCis}
              relationships={relationships}
              selectedCi={selectedCi}
              onSelectCi={onSelectCi}
              hoveredCiId={hoveredCiId}
              onHoverCi={setHoveredCiId}
              simulatedOutageId={simulatedOutageId}
            />
          </div>
          <div className="shrink-0">
            <DecisionPointsPanel
              businessApp={currentBusinessApp}
              supportingCis={supportingInfrastructureCis}
              relationships={relationships}
              selectedCi={selectedCi}
              onSelectCi={onSelectCi}
              simulatedOutageId={simulatedOutageId}
              onSimulateOutage={setSimulatedOutageId}
            />
          </div>
        </div>
      )}

      {/* VIEW MODE 4: CSDM 5.0 5-TIER SWIMLANES VIEW */}
      {viewLayout === 'csdm_swimlanes' && (
        <div className="flex-1 relative w-full h-full overflow-hidden">
          {/* Floating Zoom & Reset */}
          <div className="ui-surface absolute top-4 right-4 z-20 flex items-center gap-1.5 rounded-xl p-1.5 text-xs">
            <button
              type="button"
              onClick={() => handleZoom(0.15)}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-mono text-[var(--color-text-primary)] px-1 min-w-[40px] text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleZoom(-0.15)}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-px h-4 bg-[var(--color-border-default)] mx-1" />
            <button
              type="button"
              onClick={handleReset}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Reset View"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Active Legend / Upstream-Downstream Indicator */}
          {activeFocusId && (
            <div className="ui-surface absolute bottom-4 left-4 z-20 rounded-xl px-3.5 py-2 text-[11px] flex items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0a76db] dark:bg-[#6fb5f7]" />
                <span className="text-[var(--color-text-primary)] font-medium">Selected CI</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0a76db] dark:bg-[#6fb5f7] ring-2 ring-[#0a76db]/30" />
                <span className="text-[#0a76db] dark:text-[#6fb5f7] font-medium">
                  Upstream Dependents ({upstreamSet.size})
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-action-primary)] ring-2 ring-[var(--color-action-primary)]/30" />
                <span className="text-[var(--color-action-primary)] font-medium">
                  Downstream Infrastructure ({downstreamSet.size})
                </span>
              </div>
            </div>
          )}

          {/* Main Swimlanes Surface */}
          <div
            ref={canvasRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            className={`w-full h-full cursor-${isDragging ? 'grabbing' : 'grab'} overflow-auto p-8 relative flex flex-col justify-start items-center`}
            style={{
              backgroundImage: `radial-gradient(${dotColor} 0.75px, transparent 0.75px)`,
              backgroundSize: '24px 24px',
            }}
          >
            <div
              className="transition-transform duration-75 origin-top w-full max-w-6xl space-y-6 pt-8 pb-24"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
            >
              {TIER_CONFIG.map((tierCfg) => {
                if (!activeDomains.has(tierCfg.domain)) return null;

                const tierCis = filteredCis.filter((c) => c.tier === tierCfg.tier);

                return (
                  <div
                    key={tierCfg.domain}
                    className={`ui-surface rounded-2xl border ${tierCfg.borderColor} ${tierCfg.bgColor} p-4`}
                  >
                    <div className="flex items-center justify-between mb-3 border-b border-[var(--color-border-default)] pb-2 gap-2 flex-wrap">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span
                          className={`text-xs font-mono font-bold px-2.5 py-0.5 rounded-full border ${tierCfg.badgeColor}`}
                        >
                          {tierCfg.label}
                        </span>
                        <span className="text-[11px] text-[var(--color-text-secondary)] font-medium">
                          {tierCfg.sublabel}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-[var(--color-text-secondary)] bg-[var(--color-bg-subtle)] px-2 py-0.5 rounded-md border border-[var(--color-border-default)] tabular-nums">
                        {tierCis.length} CIs Mapped
                      </span>
                    </div>

                    {tierCis.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--color-text-disabled)] italic">
                        No configuration items match active filters in this domain.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {tierCis.map((ci) => {
                          const isSelected = selectedCi?.id === ci.id;
                          const isHovered = hoveredCiId === ci.id;
                          const isUpstream = upstreamSet.has(ci.id);
                          const isDownstream = downstreamSet.has(ci.id);
                          const isIncidentTarget = activeIncident?.targetCiId === ci.id;

                          const isDimmed =
                            activeFocusId &&
                            !isSelected &&
                            !isHovered &&
                            !isUpstream &&
                            !isDownstream;

                          return (
                            <div
                              key={ci.id}
                              onClick={() => onSelectCi(ci)}
                              onMouseEnter={() => setHoveredCiId(ci.id)}
                              onMouseLeave={() => setHoveredCiId(null)}
                              className={`ci-card ui-interactive relative p-3.5 rounded-xl border cursor-pointer text-xs ${
                                isSelected
                                  ? '!bg-[var(--color-info-bg)] !border-[#0a76db] dark:!border-[#6fb5f7] ring-2 ring-[#0a76db]/35'
                                  : isIncidentTarget
                                    ? '!bg-[var(--color-danger-bg)] !border-red-500 ring-2 ring-red-500/40 animate-pulse'
                                    : isUpstream
                                      ? '!bg-[var(--color-info-bg)]/60 !border-[#0a76db]/60'
                                      : isDownstream
                                        ? '!bg-[var(--color-success-bg)]/60 !border-[var(--color-action-primary)]'
                                        : ''
                              } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {getStatusIcon(ci.status)}
                                  <span className="font-semibold text-[var(--color-text-primary)] text-xs truncate">
                                    {ci.name}
                                  </span>
                                </div>
                                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-secondary)] shrink-0">
                                  {ci.category.replace(/_/g, ' ')}
                                </span>
                              </div>

                              <div className="text-[11px] text-[var(--color-text-secondary)] space-y-1 mb-2.5">
                                <div className="flex items-center justify-between text-[10px] font-mono">
                                  <span className="text-[var(--color-text-disabled)]">ID: {ci.id}</span>
                                  <span className="text-[var(--color-text-primary)] capitalize">{ci.environment}</span>
                                </div>
                                <div className="truncate text-[var(--color-text-secondary)] text-[10px]">
                                  Owner: <span className="text-[var(--color-text-primary)]">{ci.owner}</span>
                                </div>
                              </div>

                              <div className="pt-2 border-t border-[var(--color-border-default)] flex items-center justify-between text-[10px] font-mono">
                                {ci.hasLiveTelemetry ? (
                                  <>
                                    <div className="flex items-center gap-1 text-[var(--color-text-secondary)] tabular-nums">
                                      <span>CPU:</span>
                                      <span
                                        className={`font-semibold ${
                                          ci.metrics.cpuUsage > 80
                                            ? 'text-red-600 dark:text-red-400'
                                            : ci.metrics.cpuUsage > 60
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-[var(--color-action-primary)]'
                                        }`}
                                      >
                                        {ci.metrics.cpuUsage}%
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1 text-[var(--color-text-secondary)] tabular-nums">
                                      <span>Lat:</span>
                                      <span className="text-[#0a76db] dark:text-[#6fb5f7] font-semibold">
                                        {ci.metrics.latencyMs}ms
                                      </span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="truncate text-[var(--color-text-secondary)] max-w-[115px]">
                                      {ci.ciClass || ci.category}
                                    </div>
                                    <div className="truncate text-[#0a76db] dark:text-[#6fb5f7] max-w-[100px]">
                                      {ci.discoverySource || 'No source'}
                                    </div>
                                  </>
                                )}

                                <div className="flex items-center gap-1">
                                  <span
                                    className={`px-1.5 py-0.2 rounded font-semibold capitalize ${
                                      ci.criticality === 'mission_critical'
                                        ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                                        : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]'
                                    }`}
                                  >
                                    {ci.criticality.replace(/_/g, ' ')}
                                  </span>
                                </div>
                              </div>

                              {isUpstream && (
                                <div className="absolute -top-2 -right-2 bg-[#0a76db] text-white font-bold text-[9px] px-1.5 py-0.5 rounded-full shadow">
                                  UPSTREAM
                                </div>
                              )}
                              {isDownstream && (
                                <div className="absolute -bottom-2 -right-2 bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] font-bold text-[9px] px-1.5 py-0.5 rounded-full shadow">
                                  ROOT CAUSE
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
