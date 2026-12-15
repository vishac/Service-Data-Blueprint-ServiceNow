import React, { useState } from 'react';
import {
  Zap,
  FileCode,
  Download,
  Shield,
  CheckCircle2,
  ChevronDown,
  Database,
  Crosshair,
  Layers,
  Compass,
  ShieldCheck,
  Server,
  LayoutDashboard,
  Radar,
  MoreHorizontal,
  Sparkles,
} from 'lucide-react';
import { ConfigurationItem, UserRole, UserSession, PdiConfig } from '../../types/csdm';
import { USER_ROLES } from '../../data/mockCsdmData';

export type MainNavView = 'overview' | 'visualizer' | 'strategy' | 'governance' | 'intelligence';

interface HeaderProps {
  cis: ConfigurationItem[];
  currentRole: UserRole;
  currentView: MainNavView;
  onViewChange: (view: MainNavView) => void;
  onRoleChange: (role: UserRole) => void;
  onSelectCi: (ci: ConfigurationItem) => void;
  onOpenChaosModal: () => void;
  onOpenBlastRadiusModal: () => void;
  onOpenApiDocs: () => void;
  onOpenExportModal: () => void;
  onOpenPdiModal: () => void;
  onConnectPdi?: () => void;
  onScanPdi: () => void;
  scanningPdi?: boolean;
  connectingPdi?: boolean;
  activeChaos: boolean;
  pdiConfig?: PdiConfig;
}

export const Header: React.FC<HeaderProps> = ({
  currentRole,
  currentView,
  onViewChange,
  onRoleChange,
  onOpenChaosModal,
  onOpenBlastRadiusModal,
  onOpenApiDocs,
  onOpenExportModal,
  onOpenPdiModal,
  onConnectPdi,
  onScanPdi,
  scanningPdi = false,
  connectingPdi = false,
  activeChaos,
  pdiConfig,
}) => {
  const [isRoleDropdownOpen, setIsRoleDropdownOpen] = useState(false);
  const [isToolsDropdownOpen, setIsToolsDropdownOpen] = useState(false);

  const currentUser: UserSession = USER_ROLES[currentRole] || USER_ROLES.enterprise_architect;

  return (
    <header className="h-14 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] px-4 flex items-center justify-between z-40 relative">
      <div className="flex items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={() => onViewChange('overview')}
          className="flex items-center gap-2.5 text-left shrink-0 cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] flex items-center justify-center shadow">
            <Database className="w-4 h-4" />
          </div>
          <div className="hidden sm:block">
            <div className="font-bold text-sm tracking-tight text-[var(--color-text-primary)]">
              CSDM 5.0 &amp; CMDB
            </div>
            <p className="text-[10px] text-[var(--color-text-secondary)]">
              ServiceNow Governance &amp; Blast Radius
            </p>
          </div>
        </button>

        <nav className="flex items-center gap-1 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] p-1 rounded-xl text-xs">
          <button
            type="button"
            onClick={() => onViewChange('overview')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
              currentView === 'overview'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Command Center</span>
          </button>

          <button
            type="button"
            onClick={() => onViewChange('visualizer')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
              currentView === 'visualizer'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Topology Map</span>
          </button>

          <button
            type="button"
            onClick={() => onViewChange('governance')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
              currentView === 'governance'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
            <span className="hidden md:inline">IRE &amp; Governance</span>
          </button>

          <button
            type="button"
            onClick={() => onViewChange('strategy')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium whitespace-nowrap shrink-0 transition cursor-pointer ${
              currentView === 'strategy'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Maturity</span>
          </button>

          <button
            type="button"
            onClick={() => onViewChange('intelligence')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium whitespace-nowrap shrink-0 transition cursor-pointer ${
              currentView === 'intelligence'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
            <span className="hidden md:inline">AI Advisor</span>
          </button>
        </nav>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={scanningPdi || connectingPdi}
          onClick={onScanPdi}
          className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          title={
            pdiConfig?.connected
              ? 'Scan connected ServiceNow PDI for new tables, relations and issues'
              : 'Authorize with configured PDI secrets and scan tables'
          }
        >
          <Radar className={`w-3.5 h-3.5 ${scanningPdi ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{scanningPdi ? 'Scanning...' : 'Scan PDI'}</span>
        </button>

        <button
          type="button"
          disabled={connectingPdi}
          onClick={onConnectPdi || onOpenPdiModal}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition border disabled:opacity-60 cursor-pointer ${
            pdiConfig?.connected
              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)]'
              : pdiConfig?.authStatus === 'auth_failed'
                ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-red-500/40'
                : 'ui-btn-secondary'
          }`}
        >
          <Server className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {connectingPdi || pdiConfig?.authStatus === 'authorizing'
              ? 'Connecting...'
              : pdiConfig?.connected
                ? 'PDI connected'
                : 'Connect PDI'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenBlastRadiusModal}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-red-500/40 text-xs font-medium transition cursor-pointer"
          title="Major Incident & Dependency Blast Radius Analyzer"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Blast Radius</span>
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setIsToolsDropdownOpen(!isToolsDropdownOpen);
              setIsRoleDropdownOpen(false);
            }}
            className={`ui-btn-secondary p-1.5 rounded-lg text-xs cursor-pointer ${
              activeChaos ? '!border-red-500' : ''
            }`}
            title="Tools & Exports"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {isToolsDropdownOpen && (
            <div className="ui-surface absolute right-0 top-full mt-1.5 w-48 rounded-xl p-1.5 z-50 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsToolsDropdownOpen(false);
                  onOpenChaosModal();
                }}
                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2 cursor-pointer"
              >
                <Zap className={`w-3.5 h-3.5 ${activeChaos ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`} />
                <span>{activeChaos ? 'Active Outage Sim' : 'Chaos Simulator'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsToolsDropdownOpen(false);
                  onOpenExportModal();
                }}
                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
                <span>Export CSV / JSON</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsToolsDropdownOpen(false);
                  onOpenApiDocs();
                }}
                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2 cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
                <span>API Documentation</span>
              </button>
            </div>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setIsRoleDropdownOpen(!isRoleDropdownOpen);
              setIsToolsDropdownOpen(false);
            }}
            className="ui-btn-secondary flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7] shrink-0" />
            <span className="font-medium text-[var(--color-text-primary)] hidden lg:inline">
              {currentUser.name}
            </span>
            <ChevronDown className="w-3 h-3 text-[var(--color-text-secondary)]" />
          </button>

          {isRoleDropdownOpen && (
            <div className="ui-surface absolute right-0 top-full mt-1.5 w-60 rounded-xl p-1.5 z-50">
              <div className="px-2.5 py-1.5 text-[10px] uppercase font-mono tracking-wider text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                Switch RBAC Persona
              </div>
              {Object.entries(USER_ROLES).map(([key, roleData]) => (
                <button
                  type="button"
                  key={key}
                  onClick={() => {
                    onRoleChange(key as UserRole);
                    setIsRoleDropdownOpen(false);
                  }}
                  className={`w-full text-left p-2 rounded-lg flex items-center justify-between text-xs transition cursor-pointer ${
                    currentRole === key
                      ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] font-semibold'
                      : 'hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)]'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold">{roleData.name}</div>
                    <div className="text-[10px] text-[var(--color-text-secondary)] capitalize">
                      {key.replace(/_/g, ' ')}
                    </div>
                  </div>
                  {currentRole === key && <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
