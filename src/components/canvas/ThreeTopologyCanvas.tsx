import React, { useEffect, useRef, useState } from 'react';
import { ThreeSceneManager, LayoutMode } from './ThreeSceneManager';
import { ConfigurationItem, CiRelationship, CsdmDomain } from '../../types/csdm';
import {
  Layers,
  Network,
  Cloud,
  RotateCcw,
  Compass,
  Eye,
  Activity,
  AlertTriangle,
  Camera,
  Cpu,
  Clock,
  Radio,
} from 'lucide-react';
import { useTheme } from '../ui/ThemeContext';

interface ThreeTopologyCanvasProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  activeDomains: Set<CsdmDomain>;
  selectedCi: ConfigurationItem | null;
  isolatedCiId: string | null;
  onSelectCi: (ci: ConfigurationItem | null) => void;
  activeIncident: { id: string; targetCiId: string; description: string } | null;
  wsConnected: boolean;
  onCaptureScreenshot?: (dataUrl: string) => void;
}

export const ThreeTopologyCanvas: React.FC<ThreeTopologyCanvasProps> = ({
  cis,
  relationships,
  activeDomains,
  selectedCi,
  isolatedCiId,
  onSelectCi,
  activeIncident,
  wsConnected,
  onCaptureScreenshot,
}) => {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const managerRef = useRef<ThreeSceneManager | null>(null);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>('layered');
  const [hoveredCi, setHoveredCi] = useState<ConfigurationItem | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    if (!containerRef.current) return;

    const manager = new ThreeSceneManager(containerRef.current, resolvedTheme);
    managerRef.current = manager;

    manager.setCallbacks(
      (ci) => {
        onSelectCi(ci);
      },
      (ci, mousePos) => {
        setHoveredCi(ci);
        setHoverPos(mousePos);
      },
    );

    return () => {
      manager.destroy();
      managerRef.current = null;
    };
  }, []);

  useEffect(() => {
    managerRef.current?.setTheme(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (managerRef.current && cis.length > 0) {
      managerRef.current.setData(cis, relationships);
    }
  }, [cis, relationships]);

  useEffect(() => {
    if (managerRef.current) {
      managerRef.current.setDomainFilter(activeDomains);
    }
  }, [activeDomains]);

  useEffect(() => {
    if (managerRef.current) {
      managerRef.current.setSelectedNode(selectedCi ? selectedCi.id : null);
    }
  }, [selectedCi]);

  useEffect(() => {
    if (managerRef.current) {
      managerRef.current.setIsolatedNode(isolatedCiId);
    }
  }, [isolatedCiId]);

  const handleLayoutChange = (mode: LayoutMode) => {
    setLayoutMode(mode);
    managerRef.current?.setLayoutMode(mode);
  };

  const handleScreenshot = () => {
    if (managerRef.current) {
      const dataUrl = managerRef.current.captureScreenshot();
      if (onCaptureScreenshot) {
        onCaptureScreenshot(dataUrl);
      } else {
        const link = document.createElement('a');
        link.download = `csdm-cmdb-topology-${Date.now()}.png`;
        link.href = dataUrl;
        link.click();
      }
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[var(--color-bg-canvas)] select-none">
      {/* 3D Canvas Viewport */}
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top Left: Canvas Controls & Layout Switcher */}
      <div className="absolute top-4 left-4 z-10 flex flex-col gap-2 pointer-events-auto">
        <div className="ui-surface rounded-xl p-1.5 flex items-center gap-1">
          <button
            id="btn-layout-layered"
            type="button"
            onClick={() => handleLayoutChange('layered')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              layoutMode === 'layered'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
            title="CSDM 5.0 Five-Tier Architectural Layer View"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>CSDM Tiers</span>
          </button>

          <button
            id="btn-layout-cluster"
            type="button"
            onClick={() => handleLayoutChange('cluster')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              layoutMode === 'cluster'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
            title="Force-Directed Domain Cluster Graph"
          >
            <Network className="w-3.5 h-3.5" />
            <span>3D Topology</span>
          </button>

          <button
            id="btn-layout-cloud"
            type="button"
            onClick={() => handleLayoutChange('cloud_region')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              layoutMode === 'cloud_region'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
            title="Infrastructure Zone & Cloud Grouping"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>Cloud Regions</span>
          </button>
        </div>

        {/* Camera Quick-Actions */}
        <div className="ui-surface rounded-xl p-1 flex items-center gap-1 w-fit">
          <button
            id="btn-cam-reset"
            type="button"
            onClick={() => managerRef.current?.resetCamera()}
            className="p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
            title="Reset Default Camera"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            id="btn-cam-isometric"
            type="button"
            onClick={() => managerRef.current?.setIsometricView()}
            className="p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
            title="Isometric 3D View"
          >
            <Compass className="w-4 h-4" />
          </button>
          <button
            id="btn-cam-topdown"
            type="button"
            onClick={() => managerRef.current?.setTopDownView()}
            className="p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
            title="Top-Down Architecture Projection"
          >
            <Eye className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-[var(--color-border-default)] mx-0.5" />
          <button
            id="btn-capture-png"
            type="button"
            onClick={handleScreenshot}
            className="p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-link)] hover:bg-[var(--color-bg-hover)] rounded-lg transition cursor-pointer"
            title="Take 3D Topology Screenshot (PNG)"
          >
            <Camera className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Top Right: Real-time Live Status Bar */}
      <div className="absolute top-4 right-4 z-10 flex items-center gap-2 pointer-events-auto">
        <div className="ui-surface rounded-xl px-3 py-1.5 flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full animate-pulse ${
                wsConnected ? 'bg-[var(--color-action-primary)]' : 'bg-amber-500'
              }`}
            />
            <span className="text-[var(--color-text-primary)] font-mono text-[11px] font-semibold">
              {wsConnected ? 'LIVE WS' : 'CONNECTING...'}
            </span>
          </div>

          <div className="w-px h-3.5 bg-[var(--color-border-default)]" />

          <div className="flex items-center gap-1 text-[var(--color-text-secondary)] tabular-nums">
            <Activity className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span className="text-[var(--color-text-primary)] font-semibold">{cis.length}</span>
            <span className="text-[10px] uppercase">CIs</span>
          </div>

          <div className="flex items-center gap-1 text-[var(--color-text-secondary)] tabular-nums">
            <Radio className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span className="text-[var(--color-text-primary)] font-semibold">{relationships.length}</span>
            <span className="text-[10px] uppercase">Links</span>
          </div>
        </div>
      </div>

      {/* Incident Alert Floating Banner */}
      {activeIncident && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 pointer-events-auto">
          <div className="bg-[var(--color-danger-bg)] border border-red-500/60 text-[var(--color-danger-text)] px-4 py-2 rounded-full shadow-xl flex items-center gap-2.5 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="font-bold">INCIDENT ACTIVE:</span>
            <span className="truncate max-w-sm">{activeIncident.description}</span>
            <span className="bg-red-600 text-white px-2 py-0.5 rounded text-[10px] font-mono font-bold">
              P1 CRITICAL
            </span>
          </div>
        </div>
      )}

      {/* Hover Floating Tooltip HUD */}
      {hoveredCi && (
        <div
          className="fixed pointer-events-none z-30 transition-transform duration-75 ease-out"
          style={{
            left: `${Math.min(window.innerWidth - 260, hoverPos.x + 16)}px`,
            top: `${Math.min(window.innerHeight - 200, hoverPos.y + 16)}px`,
          }}
        >
          <div className="ui-surface rounded-xl p-3 w-60 text-xs">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#0a76db] dark:text-[#6fb5f7] font-semibold">
                Tier {hoveredCi.tier} • {hoveredCi.domain.replace(/_/g, ' ')}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                  hoveredCi.status === 'critical'
                    ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                    : hoveredCi.status === 'degraded'
                    ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                    : 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                }`}
              >
                {hoveredCi.status}
              </span>
            </div>

            <div className="text-[var(--color-text-primary)] font-semibold text-sm mb-2 truncate">
              {hoveredCi.name}
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-[var(--color-border-default)] text-[11px]">
              <div className="flex items-center gap-1 text-[var(--color-text-secondary)]">
                <Cpu className="w-3 h-3 text-[#0a76db] dark:text-[#6fb5f7]" />
                <span>CPU:</span>
                <span className="text-[var(--color-text-primary)] font-mono font-medium tabular-nums">
                  {hoveredCi.metrics.cpuUsage}%
                </span>
              </div>
              <div className="flex items-center gap-1 text-[var(--color-text-secondary)]">
                <Clock className="w-3 h-3 text-[var(--color-action-primary)]" />
                <span>Latency:</span>
                <span className="text-[var(--color-text-primary)] font-mono font-medium tabular-nums">
                  {hoveredCi.metrics.latencyMs}ms
                </span>
              </div>
              <div className="col-span-2 flex items-center justify-between text-[var(--color-text-secondary)] pt-1">
                <span>Criticality:</span>
                <span className="text-[var(--color-text-primary)] font-medium capitalize">
                  {hoveredCi.criticality.replace(/_/g, ' ')}
                </span>
              </div>
            </div>

            <div className="mt-2 text-[10px] text-[var(--color-text-disabled)] italic">
              Click node to inspect dependencies &amp; drill-down
            </div>
          </div>
        </div>
      )}

      {/* Bottom Left Legend for CSDM 5.0 */}
      <div className="absolute bottom-4 left-4 z-10 pointer-events-auto hidden md:block">
        <div className="ui-surface rounded-xl p-2.5 text-[11px] flex flex-col gap-1.5">
          <div className="text-[var(--color-text-secondary)] font-semibold uppercase tracking-wider text-[10px]">
            CSDM 5.0 Hierarchy
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0a76db]" />
            <span className="text-[var(--color-text-primary)]">T1: Sell / Consume</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0d9488]" />
            <span className="text-[var(--color-text-primary)]">T2: Design</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0284c7]" />
            <span className="text-[var(--color-text-primary)]">T3: Manage Technical Services</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-action-primary)]" />
            <span className="text-[var(--color-text-primary)]">T4: Operate (Infrastructure CIs)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#d97706]" />
            <span className="text-[var(--color-text-primary)]">T5: Foundation</span>
          </div>
        </div>
      </div>
    </div>
  );
};
