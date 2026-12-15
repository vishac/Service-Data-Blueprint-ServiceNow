import React, { useState, useRef, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ConfigurationItem,
  CiRelationship,
} from '../../types/csdm';
import {
  Filter,
  MoreVertical,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  ExternalLink,
  X,
  Search,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useTheme } from '../ui/ThemeContext';

export type VisualCategory =
  | 'web_server'
  | 'app_component'
  | 'pdu'
  | 'virtual_host'
  | 'database'
  | 'app_layer';

export const CATEGORY_COLORS: Record<VisualCategory, { fill: string; dot: string; label: string }> = {
  web_server: {
    fill: '#0a76db',
    dot: 'bg-[#0a76db]',
    label: 'Web Server',
  },
  app_component: {
    fill: '#0d9488',
    dot: 'bg-[#0d9488]',
    label: 'Application Component',
  },
  pdu: {
    fill: '#1f4b99',
    dot: 'bg-[var(--color-action-primary)]',
    label: 'PDU',
  },
  virtual_host: {
    fill: '#d97706',
    dot: 'bg-[#d97706]',
    label: 'VM on Virtual Host',
  },
  database: {
    fill: '#6e6e6e',
    dot: 'bg-[#6e6e6e]',
    label: 'Database',
  },
  app_layer: {
    fill: '#dc2626',
    dot: 'bg-[#dc2626]',
    label: 'Application Layer',
  },
};

interface GraphNode {
  ci: ConfigurationItem;
  x: number;
  y: number;
  radius: number;
  category: VisualCategory;
  level: number;
}

interface GraphLink {
  source: GraphNode;
  target: GraphNode;
  type: string;
  isSpofEdge?: boolean;
}

interface InfrastructureToAppGraphProps {
  businessApp: ConfigurationItem;
  supportingCis: ConfigurationItem[];
  relationships: CiRelationship[];
  selectedCi: ConfigurationItem | null;
  onSelectCi: (ci: ConfigurationItem) => void;
  hoveredCiId: string | null;
  onHoverCi: (id: string | null) => void;
  simulatedOutageId?: string | null;
  isWindowMode?: boolean;
  onCloseWindow?: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.5;
const DEFAULT_ZOOM = 0.95;

export const InfrastructureToAppGraph: React.FC<InfrastructureToAppGraphProps> = ({
  businessApp,
  supportingCis,
  relationships,
  selectedCi,
  onSelectCi,
  hoveredCiId,
  onHoverCi,
  simulatedOutageId,
  isWindowMode = false,
  onCloseWindow,
}) => {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(isWindowMode ? 1.05 : DEFAULT_ZOOM);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPopoutOpen, setIsPopoutOpen] = useState(false);

  const [filterClass, setFilterClass] = useState<string>('all');
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [activeSearch, setActiveSearch] = useState('');

  const getCiVisualCategory = (ci: ConfigurationItem): VisualCategory => {
    if (ci.category === 'web_server') return 'web_server';
    if (ci.category === 'pdu') return 'pdu';
    if (ci.category === 'virtual_host') return 'virtual_host';
    if (ci.category === 'database' || ci.category === 'database_cluster') return 'database';
    if (ci.category === 'app_layer') return 'app_layer';
    if (ci.category === 'app_component') return 'app_component';

    const nameLower = ci.name.toLowerCase();
    if (nameLower.includes('apache') || nameLower.includes('nginx') || nameLower.includes('http')) return 'web_server';
    if (nameLower.includes('pdu') || nameLower.includes('power')) return 'pdu';
    if (nameLower.includes('esxi') || nameLower.includes('host') || ci.category === 'virtual_machine') return 'virtual_host';
    if (nameLower.includes('mysql') || nameLower.includes('postgres') || nameLower.includes('db')) return 'database';
    if (nameLower.includes('tomcat') || nameLower.includes('pod') || nameLower.includes('service') || nameLower.includes('sim')) return 'app_component';

    return 'app_component';
  };

  const displayCis = useMemo(() => {
    return supportingCis.filter((ci) => {
      if (filterClass !== 'all' && getCiVisualCategory(ci) !== filterClass) return false;
      if (activeSearch.trim()) {
        const q = activeSearch.toLowerCase();
        return ci.name.toLowerCase().includes(q) || ci.id.toLowerCase().includes(q);
      }
      return true;
    });
  }, [supportingCis, filterClass, activeSearch]);

  const { nodes, links } = useMemo(() => {
    const width = 680;
    const height = 580;
    const centerX = width / 2;
    const centerY = height / 2;

    const nodeList: GraphNode[] = [];
    const nodeMap = new Map<string, GraphNode>();

    const rootNode: GraphNode = {
      ci: businessApp,
      x: centerX,
      y: centerY,
      radius: 28,
      category: 'app_layer',
      level: 0,
    };
    nodeList.push(rootNode);
    nodeMap.set(businessApp.id, rootNode);

    const appLayerCis = displayCis.filter((c) => getCiVisualCategory(c) === 'app_layer');
    const appCompCis = displayCis.filter((c) => getCiVisualCategory(c) === 'app_component');
    const webServerCis = displayCis.filter((c) => getCiVisualCategory(c) === 'web_server');
    const dbCis = displayCis.filter((c) => getCiVisualCategory(c) === 'database');
    const hostCis = displayCis.filter((c) => getCiVisualCategory(c) === 'virtual_host');
    const pduCis = displayCis.filter((c) => getCiVisualCategory(c) === 'pdu');

    appLayerCis.forEach((ci, idx) => {
      const angle = (idx / Math.max(1, appLayerCis.length)) * 2 * Math.PI - Math.PI / 2;
      const node: GraphNode = {
        ci,
        x: centerX + 75 * Math.cos(angle),
        y: centerY + 75 * Math.sin(angle),
        radius: 18,
        category: getCiVisualCategory(ci),
        level: 1,
      };
      nodeList.push(node);
      nodeMap.set(ci.id, node);
    });

    const ring2Items = [...webServerCis, ...appCompCis, ...dbCis];
    ring2Items.forEach((ci, idx) => {
      const angle = (idx / Math.max(1, ring2Items.length)) * 2 * Math.PI;
      const r = 165 + (idx % 3) * 28;
      const node: GraphNode = {
        ci,
        x: centerX + r * Math.cos(angle),
        y: centerY + r * Math.sin(angle),
        radius: 13,
        category: getCiVisualCategory(ci),
        level: 2,
      };
      nodeList.push(node);
      nodeMap.set(ci.id, node);
    });

    hostCis.forEach((ci, idx) => {
      const angle = (idx / Math.max(1, hostCis.length)) * 2 * Math.PI + Math.PI / 4;
      const node: GraphNode = {
        ci,
        x: centerX + 265 * Math.cos(angle),
        y: centerY + 265 * Math.sin(angle),
        radius: 17,
        category: 'virtual_host',
        level: 3,
      };
      nodeList.push(node);
      nodeMap.set(ci.id, node);
    });

    pduCis.forEach((ci, idx) => {
      const angle = (idx / Math.max(1, pduCis.length)) * Math.PI + Math.PI * 0.75;
      const node: GraphNode = {
        ci,
        x: centerX + 315 * Math.cos(angle),
        y: centerY + 315 * Math.sin(angle),
        radius: 16,
        category: 'pdu',
        level: 4,
      };
      nodeList.push(node);
      nodeMap.set(ci.id, node);
    });

    const linkList: GraphLink[] = [];
    relationships.forEach((rel) => {
      const src = nodeMap.get(rel.sourceId);
      const tgt = nodeMap.get(rel.targetId);
      if (src && tgt) {
        linkList.push({
          source: src,
          target: tgt,
          type: rel.type,
          isSpofEdge:
            src.ci.status === 'critical' ||
            tgt.ci.status === 'critical' ||
            (Boolean(simulatedOutageId) &&
              (src.ci.id === simulatedOutageId || tgt.ci.id === simulatedOutageId)),
        });
      }
    });

    nodeList.forEach((n) => {
      if (n.ci.id !== businessApp.id) {
        const hasConnection = linkList.some((l) => l.source.ci.id === n.ci.id || l.target.ci.id === n.ci.id);
        if (!hasConnection) {
          linkList.push({
            source: rootNode,
            target: n,
            type: 'supports',
          });
        }
      }
    });

    return { nodes: nodeList, links: linkList };
  }, [businessApp, displayCis, relationships, simulatedOutageId]);

  useEffect(() => {
    if (!isPopoutOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPopoutOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPopoutOpen]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.graph-node')) return;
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

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.12 : -0.12;
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((z + factor).toFixed(2)))));
  };

  const handleReset = () => {
    setZoom(isWindowMode ? 1.05 : DEFAULT_ZOOM);
    setPan({ x: 0, y: 0 });
  };

  const newWindowHref = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'graph-window');
    url.searchParams.set('appId', businessApp.id);
    return url.toString();
  }, [businessApp.id]);

  // Theme-aware SVG tokens
  const svgDotColor = resolvedTheme === 'dark' ? '#173e2d' : '#d1d5db';
  const orbitRingStroke = resolvedTheme === 'dark' ? '#245943' : '#cbd5e1';
  const linkDefaultStroke = resolvedTheme === 'dark' ? '#36755a' : '#94a3b8';
  const linkHighlightStroke = resolvedTheme === 'dark' ? '#60a5fa' : '#1f4b99';
  const nodeBaseStroke = resolvedTheme === 'dark' ? '#0b111a' : '#ffffff';
  const nodeSelectStroke = resolvedTheme === 'dark' ? '#93c5fd' : '#111827';
  const labelDefaultFill = resolvedTheme === 'dark' ? '#cbd5e1' : '#111827';
  const labelSelectFill = resolvedTheme === 'dark' ? '#60a5fa' : '#1f4b99';

  return (
    <div className="ui-surface relative flex flex-col w-full h-full rounded-2xl overflow-hidden select-none">
      {/* Card Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface-raised)] z-20 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-[#0a76db] dark:bg-[#6fb5f7] animate-pulse shrink-0" />
          <h3 className="text-xs md:text-sm font-semibold text-[var(--color-text-primary)] tracking-tight truncate">
            Infrastructure to Supported Business App
          </h3>
          <span className="text-[11px] font-mono bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-border-default)] px-2 py-0.5 rounded-full shrink-0 tabular-nums">
            {nodes.length} Nodes
          </span>
        </div>

        {/* Top Right Action Icons */}
        <div className="flex items-center gap-1.5 relative shrink-0">
          {!isWindowMode && (
            <>
              <button
                type="button"
                onClick={() => setIsPopoutOpen(true)}
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                title="Expand graph in a full-screen zoomable window"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                <span className="hidden sm:inline">Expand Window</span>
              </button>

              <a
                href={newWindowHref}
                target="_blank"
                rel="opener"
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium"
                title="Open this graph in a new browser window/tab"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                <span className="hidden xl:inline">New Window</span>
              </a>
            </>
          )}

          {isWindowMode && (
            <>
              {typeof window !== 'undefined' &&
                new URLSearchParams(window.location.search).get('view') !== 'graph-window' && (
                  <a
                    href={newWindowHref}
                    target="_blank"
                    rel="opener"
                    className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium"
                    title="Open in a standalone browser window/tab"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                    <span>New Tab</span>
                  </a>
                )}
              {onCloseWindow && (
                <button
                  type="button"
                  onClick={onCloseWindow}
                  className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
                  title="Close Graph Window (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </>
          )}

          {/* Filter Badge */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsFilterMenuOpen(!isFilterMenuOpen)}
              className={`ui-btn-secondary p-1.5 rounded-lg flex items-center gap-1.5 text-xs cursor-pointer ${
                filterClass !== 'all' ? '!border-[var(--color-action-primary)]' : ''
              }`}
              title="Filter by Infrastructure Category"
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="text-[10px] font-bold bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] px-1.5 py-0.2 rounded-full font-mono">
                {filterClass === 'all' ? 'All' : 'Filtered'}
              </span>
            </button>

            {isFilterMenuOpen && (
              <div className="ui-surface absolute right-0 top-full mt-1.5 w-52 rounded-xl p-2 z-50">
                <div className="text-[11px] font-semibold text-[var(--color-text-secondary)] px-2 py-1 uppercase tracking-wider">
                  Filter Category
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFilterClass('all');
                    setIsFilterMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                    filterClass === 'all'
                      ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold'
                      : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                  }`}
                >
                  <span>All Categories ({supportingCis.length})</span>
                  {filterClass === 'all' && <CheckCircle2 className="w-3.5 h-3.5" />}
                </button>
                {Object.entries(CATEGORY_COLORS).map(([catKey, catVal]) => (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => {
                      setFilterClass(catKey);
                      setIsFilterMenuOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                      filterClass === catKey
                        ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${catVal.dot}`} />
                      <span>{catVal.label}</span>
                    </div>
                    {filterClass === catKey && <CheckCircle2 className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3-dots Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMoreMenuOpen(!isMoreMenuOpen)}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Graph Options"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>

            {isMoreMenuOpen && (
              <div className="ui-surface absolute right-0 top-full mt-1.5 w-52 rounded-xl p-1.5 z-50">
                {!isWindowMode && (
                  <a
                    href={newWindowHref}
                    target="_blank"
                    rel="opener"
                    onClick={() => setIsMoreMenuOpen(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[var(--color-link)] hover:bg-[var(--color-bg-hover)] flex items-center justify-between"
                  >
                    <span>Open in New Window</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowLabels(!showLabels);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span>Toggle Node Labels</span>
                  <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                    {showLabels ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleReset();
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] cursor-pointer"
                >
                  Reset Pan &amp; Zoom
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating Search Control */}
      <div className="absolute top-14 left-4 z-20 flex items-center gap-2 pointer-events-auto">
        <div className="ui-input flex items-center rounded-lg px-2.5 py-1 shadow-sm w-48">
          <Search className="w-3 h-3 text-[var(--color-text-secondary)] mr-1.5 shrink-0" />
          <input
            type="text"
            value={activeSearch}
            onChange={(e) => setActiveSearch(e.target.value)}
            placeholder="Search nodes..."
            className="bg-transparent border-none text-[11px] text-[var(--color-text-primary)] placeholder-[var(--color-text-disabled)] outline-none w-full"
          />
          {activeSearch && (
            <button
              type="button"
              onClick={() => setActiveSearch('')}
              className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] text-[10px] cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Zoom / Pan Controls */}
      <div className="ui-surface absolute bottom-12 left-4 z-20 flex items-center gap-1 rounded-xl p-1">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.2).toFixed(2))))}
          className="p-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
          title="Zoom In (+)"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <span className="text-[10px] font-mono text-[var(--color-text-primary)] px-1.5 min-w-[38px] text-center tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.2).toFixed(2))))}
          className="p-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
          title="Zoom Out (-)"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="p-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
          title="Reset Pan & Zoom"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
        <span className="hidden sm:inline text-[10px] text-[var(--color-text-secondary)] pl-1.5 pr-1 border-l border-[var(--color-border-default)]">
          Scroll to zoom • Drag to pan
        </span>
      </div>

      {/* Main SVG Graph Surface */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        className={`w-full h-full cursor-${isDragging ? 'grabbing' : 'grab'} bg-[var(--color-bg-canvas)] flex items-center justify-center relative overflow-hidden`}
        style={{
          backgroundImage: `radial-gradient(${svgDotColor} 1px, transparent 1px)`,
          backgroundSize: '20px 20px',
        }}
      >
        <svg
          viewBox="0 0 680 580"
          className="w-full h-full transition-transform duration-75 origin-center"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          <circle cx={340} cy={290} r={75} fill="none" stroke={orbitRingStroke} strokeWidth="0.9" strokeDasharray="3 3" opacity="0.55" />
          <circle cx={340} cy={290} r={175} fill="none" stroke={orbitRingStroke} strokeWidth="0.9" strokeDasharray="3 3" opacity="0.45" />
          <circle cx={340} cy={290} r={265} fill="none" stroke={orbitRingStroke} strokeWidth="0.9" strokeDasharray="3 3" opacity="0.35" />
          <circle cx={340} cy={290} r={315} fill="none" stroke={orbitRingStroke} strokeWidth="0.9" strokeDasharray="3 3" opacity="0.28" />

          <g className="links-layer">
            {links.map((link, idx) => {
              const isHighlighted =
                selectedCi?.id === link.source.ci.id ||
                selectedCi?.id === link.target.ci.id ||
                hoveredCiId === link.source.ci.id ||
                hoveredCiId === link.target.ci.id;

              const isAlertEdge = Boolean(link.isSpofEdge);

              return (
                <line
                  key={`link-${idx}`}
                  x1={link.source.x}
                  y1={link.source.y}
                  x2={link.target.x}
                  y2={link.target.y}
                  stroke={
                    isHighlighted
                      ? linkHighlightStroke
                      : isAlertEdge
                        ? '#ea580c'
                        : linkDefaultStroke
                  }
                  strokeWidth={isHighlighted ? 2.2 : isAlertEdge ? 1.6 : 1.0}
                  strokeOpacity={isHighlighted ? 0.95 : isAlertEdge ? 0.8 : 0.45}
                  strokeDasharray={isAlertEdge ? '4 2' : undefined}
                />
              );
            })}
          </g>

          <g className="nodes-layer">
            {nodes.map((node) => {
              const isSelected = selectedCi?.id === node.ci.id;
              const isHovered = hoveredCiId === node.ci.id;
              const isSimulatedFailed = simulatedOutageId === node.ci.id;
              const categoryCfg = CATEGORY_COLORS[node.category];
              const isCenterRoot = node.ci.id === businessApp.id;

              return (
                <g
                  key={node.ci.id}
                  className="graph-node cursor-pointer transition-transform duration-150"
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectCi(node.ci);
                  }}
                  onMouseEnter={() => onHoverCi(node.ci.id)}
                  onMouseLeave={() => onHoverCi(null)}
                >
                  {(isSelected || isHovered) && (
                    <circle
                      r={node.radius + 6}
                      fill="none"
                      stroke={categoryCfg.fill}
                      strokeWidth="2.5"
                      strokeOpacity="0.85"
                      className="animate-pulse"
                    />
                  )}

                  {isSimulatedFailed && (
                    <circle
                      r={node.radius + 8}
                      fill="#dc2626"
                      fillOpacity="0.28"
                      stroke="#dc2626"
                      strokeWidth="2"
                      className="animate-ping"
                    />
                  )}

                  <circle
                    r={node.radius}
                    fill={isSimulatedFailed ? '#dc2626' : categoryCfg.fill}
                    stroke={isSelected ? nodeSelectStroke : isSimulatedFailed ? '#991b1b' : nodeBaseStroke}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    opacity={isHovered || isSelected || !selectedCi ? 1 : 0.72}
                  />

                  {isCenterRoot ? (
                    <text
                      textAnchor="middle"
                      dy=".35em"
                      fill="#ffffff"
                      fontSize="11"
                      fontWeight="bold"
                    >
                      APP
                    </text>
                  ) : node.category === 'pdu' ? (
                    <text
                      textAnchor="middle"
                      dy=".35em"
                      fill="#ffffff"
                      fontSize="8"
                      fontWeight="bold"
                    >
                      ⚡
                    </text>
                  ) : node.category === 'database' ? (
                    <text
                      textAnchor="middle"
                      dy=".35em"
                      fill="#ffffff"
                      fontSize="8"
                      fontWeight="bold"
                    >
                      DB
                    </text>
                  ) : null}

                  {(showLabels || isCenterRoot || isSelected || isHovered) && (
                    <text
                      y={node.radius + 11}
                      textAnchor="middle"
                      fill={isSelected ? labelSelectFill : labelDefaultFill}
                      fontSize={isCenterRoot ? 11 : 9}
                      fontWeight={isCenterRoot ? '700' : '600'}
                      className="pointer-events-none select-none"
                    >
                      {node.ci.name.length > 20
                        ? `${node.ci.name.substring(0, 18)}...`
                        : node.ci.name}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Hovered Tooltip Overlay */}
        {hoveredCiId && (
          <div className="absolute top-16 right-4 z-30 pointer-events-none">
            {(() => {
              const ci = displayCis.find((c) => c.id === hoveredCiId) || (businessApp.id === hoveredCiId ? businessApp : null);
              if (!ci) return null;
              const cat = getCiVisualCategory(ci);
              const catCfg = CATEGORY_COLORS[cat];

              return (
                <div className="ui-surface w-64 rounded-xl p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-1.5 gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${catCfg.dot}`} />
                      <span className="font-semibold text-[var(--color-text-primary)] truncate">
                        {ci.name}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 rounded shrink-0">
                      {catCfg.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono text-[var(--color-text-primary)]">
                    <div>
                      <span className="text-[var(--color-text-secondary)] text-[10px] block">Status:</span>
                      <span className="capitalize text-[var(--color-action-primary)] font-semibold">
                        {ci.status}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--color-text-secondary)] text-[10px] block">IP Address:</span>
                      <span>{ci.ipAddress || 'Not recorded'}</span>
                    </div>
                    {ci.attributes?.host && (
                      <div>
                        <span className="text-[var(--color-text-secondary)] text-[10px] block">Hypervisor:</span>
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          {String(ci.attributes.host)}
                        </span>
                      </div>
                    )}
                    {ci.attributes?.pdu && (
                      <div>
                        <span className="text-[var(--color-text-secondary)] text-[10px] block">Power PDU:</span>
                        <span className="text-[var(--color-action-primary)]">{String(ci.attributes.pdu)}</span>
                      </div>
                    )}
                    {ci.hasLiveTelemetry ? (
                      <>
                        <div>
                          <span className="text-[var(--color-text-secondary)] text-[10px] block">CPU Load:</span>
                          <span className="text-[#0a76db] dark:text-[#6fb5f7]">{ci.metrics.cpuUsage}%</span>
                        </div>
                        <div>
                          <span className="text-[var(--color-text-secondary)] text-[10px] block">Latency:</span>
                          <span className="text-[#0a76db] dark:text-[#6fb5f7]">{ci.metrics.latencyMs}ms</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <span className="text-[var(--color-text-secondary)] text-[10px] block">CI Class:</span>
                          <span className="text-[#0a76db] dark:text-[#6fb5f7] truncate block">
                            {ci.ciClass || ci.category}
                          </span>
                        </div>
                        <div>
                          <span className="text-[var(--color-text-secondary)] text-[10px] block">Discovery Source:</span>
                          <span className="text-[var(--color-text-primary)] truncate block">
                            {ci.discoverySource || 'Not recorded'}
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {ci.attributes?.spofAlert && (
                    <div className="p-1.5 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] rounded text-[10px] flex items-start gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{String(ci.attributes.spofAlert)}</span>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Bottom Color Legend */}
      <div className="px-4 py-2.5 bg-[var(--color-bg-surface-raised)] border-t border-[var(--color-border-default)] z-20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          {Object.entries(CATEGORY_COLORS).map(([key, item]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterClass(filterClass === key ? 'all' : key)}
              className={`flex items-center gap-1.5 cursor-pointer transition rounded-md px-1.5 py-0.5 ${
                filterClass === key
                  ? 'ring-1 ring-[var(--color-action-primary)] bg-[var(--color-bg-subtle)]'
                  : 'opacity-85 hover:opacity-100'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
              <span className="text-[var(--color-text-primary)] font-medium">{item.label}</span>
            </button>
          ))}
        </div>

        {filterClass !== 'all' && (
          <button
            type="button"
            onClick={() => setFilterClass('all')}
            className="text-[10px] font-mono text-[var(--color-link)] hover:underline cursor-pointer"
          >
            Reset Filter
          </button>
        )}
      </div>

      {/* Expanded Graph Window Overlay */}
      {!isWindowMode &&
        isPopoutOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Expanded Topology Graph"
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] p-3 sm:p-5 flex items-center justify-center"
          >
            <div className="w-full h-full rounded-2xl overflow-hidden shadow-2xl border border-[var(--color-border-strong)]">
              <InfrastructureToAppGraph
                businessApp={businessApp}
                supportingCis={supportingCis}
                relationships={relationships}
                selectedCi={selectedCi}
                onSelectCi={onSelectCi}
                hoveredCiId={hoveredCiId}
                onHoverCi={onHoverCi}
                simulatedOutageId={simulatedOutageId}
                isWindowMode={true}
                onCloseWindow={() => setIsPopoutOpen(false)}
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
