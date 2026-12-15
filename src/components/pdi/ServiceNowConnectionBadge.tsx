import React from 'react';
import {
  AlertTriangle,
  PlugZap,
  RefreshCw,
  Settings,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { PdiConfig } from '../../types/csdm';
import type { SafeServiceNowInstance } from '../../services/platformApi';

interface ServiceNowConnectionBadgeProps {
  pdiConfig: PdiConfig;
  activeInstance?: SafeServiceNowInstance | null;
  canConfigure?: boolean;
  busy?: boolean;
  compact?: boolean;
  showHost?: boolean;
  onTestConnection?: () => void;
  onConnect?: () => void;
  onOpenAdminServiceNow?: () => void;
}

type ConnectionVisualState = 'connected' | 'authorizing' | 'error' | 'disconnected';

function deriveVisualState(
  pdiConfig: PdiConfig,
  activeInstance?: SafeServiceNowInstance | null,
): ConnectionVisualState {
  if (pdiConfig.authStatus === 'authorizing') return 'authorizing';
  if (activeInstance) {
    if (activeInstance.status === 'connected') return 'connected';
    if (activeInstance.status === 'error') return 'error';
    return 'disconnected';
  }
  if (pdiConfig.connected) return 'connected';
  if (pdiConfig.authStatus === 'auth_failed') return 'error';
  return 'disconnected';
}

export const ServiceNowConnectionBadge: React.FC<ServiceNowConnectionBadgeProps> = ({
  pdiConfig,
  activeInstance = null,
  canConfigure = false,
  busy = false,
  compact = false,
  showHost = true,
  onTestConnection,
  onConnect,
  onOpenAdminServiceNow,
}) => {
  const state = deriveVisualState(pdiConfig, activeInstance);
  const canAttemptConnect = Boolean(
    activeInstance ? activeInstance.hasStoredCredentials : pdiConfig.hasEnvCredentials || pdiConfig.connected,
  );
  const hostLabel = activeInstance
    ? activeInstance.instanceHost
    : pdiConfig.instanceUrl
      ? pdiConfig.instanceUrl.replace(/^https?:\/\//, '')
      : '';

  const badgeTone =
    state === 'connected'
      ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)]/35'
      : state === 'error'
        ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-red-500/35'
        : state === 'authorizing'
          ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-action-primary)]/35'
          : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-amber-500/35';

  const statusText =
    state === 'connected'
      ? 'Connected'
      : state === 'error'
        ? 'Connection Error'
        : state === 'authorizing'
          ? 'Connecting...'
          : 'Disconnected';

  const renderIcon = () => {
    if (state === 'connected') return <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    if (state === 'error') return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    if (state === 'authorizing') return <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />;
    return <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap ${badgeTone}`}
        title={hostLabel ? `${statusText} — ${hostLabel}` : statusText}
      >
        {renderIcon()}
        <span>{statusText}</span>
        {showHost && hostLabel && !compact && (
          <span className="font-mono text-[10px] opacity-85 truncate max-w-[180px]">
            · {hostLabel}
          </span>
        )}
      </span>

      {state === 'connected' && canAttemptConnect && onTestConnection && (
        <button
          type="button"
          disabled={busy}
          onClick={onTestConnection}
          className="ui-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
        >
          <Zap className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />
          <span>{busy ? 'Testing...' : 'Test Connection'}</span>
        </button>
      )}

      {(state === 'disconnected' || state === 'error') && canAttemptConnect && onConnect && (
        <button
          type="button"
          disabled={busy}
          onClick={onConnect}
          className="ui-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
        >
          <PlugZap className={`w-3 h-3 ${busy ? 'animate-pulse' : ''}`} />
          <span>{busy ? 'Connecting...' : 'Connect'}</span>
        </button>
      )}

      {!canAttemptConnect && state !== 'connected' && !canConfigure && (
        <span className="text-[11px] text-[var(--color-text-secondary)]">
          Admin setup required
        </span>
      )}

      {canConfigure && onOpenAdminServiceNow && (
        <button
          type="button"
          onClick={onOpenAdminServiceNow}
          className="ui-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap"
        >
          <Settings className="w-3 h-3" />
          <span>{compact ? 'Setup' : 'Manage in Admin › ServiceNow'}</span>
        </button>
      )}
    </div>
  );
};
