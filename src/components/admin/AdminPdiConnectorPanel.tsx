import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Power,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { CsdmVersion, PdiConfig } from '../../types/csdm';
import type { EnterpriseUser } from '../../types/enterprise';
import {
  autoConnectServiceNowPdi,
  confirmPdiCsdmFramework,
  connectServiceNowOAuthToken,
  connectServiceNowPdi,
  createServiceNowOAuthUrl,
  disconnectServiceNowPdi,
  exchangeServiceNowOAuthCode,
  fetchServiceNowOAuthConfig,
  testServiceNowPdiConnection,
  type PdiSyncResponse,
} from '../../services/api';

interface AdminPdiConnectorPanelProps {
  pdiConfig: PdiConfig;
  currentUser: EnterpriseUser;
  onPdiSynced: (res: PdiSyncResponse) => void;
}

export const AdminPdiConnectorPanel: React.FC<AdminPdiConnectorPanelProps> = ({
  pdiConfig,
  currentUser,
  onPdiSynced,
}) => {
  const [authMethod, setAuthMethod] = useState<'oauth' | 'basic'>(pdiConfig.authMethod || 'oauth');
  const [oauthGrantType, setOauthGrantType] = useState<
    'authorization_code' | 'client_credentials' | 'password'
  >(pdiConfig.oauthGrantType || 'password');
  const [instanceUrl, setInstanceUrl] = useState(pdiConfig.instanceUrl);
  const [clientId, setClientId] = useState(pdiConfig.clientId || '');
  const [clientSecret, setClientSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [username, setUsername] = useState(pdiConfig.username);
  const [apiToken, setApiToken] = useState('');
  const [redirectUri, setRedirectUri] = useState(`${window.location.origin}/api/v1/pdi/oauth/callback`);
  const [isDevPreview, setIsDevPreview] = useState(
    window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1',
  );
  const [manualCodeOrUrl, setManualCodeOrUrl] = useState('');
  const [hasEnvOAuth, setHasEnvOAuth] = useState({
    clientId: false,
    clientSecret: false,
    username: false,
    password: false,
    credentials: Boolean(pdiConfig.hasEnvCredentials),
    missingEnvKeys: pdiConfig.missingEnvKeys || ([] as string[]),
  });
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [testing, setTesting] = useState(false);
  const [oauthPopupPending, setOauthPopupPending] = useState(false);
  const [confirmingVersion, setConfirmingVersion] = useState<CsdmVersion | null>(null);
  const [statusResult, setStatusResult] = useState<{
    success: boolean;
    message: string;
    version?: string;
    buildTag?: string;
  } | null>(null);

  useEffect(() => {
    setInstanceUrl(pdiConfig.instanceUrl);
    setUsername(pdiConfig.username);
    if (pdiConfig.clientId) setClientId(pdiConfig.clientId);
  }, [pdiConfig.instanceUrl, pdiConfig.username, pdiConfig.clientId]);

  useEffect(() => {
    fetchServiceNowOAuthConfig().then((cfg) => {
      if (!cfg) return;
      if (cfg.redirectUri) setRedirectUri(cfg.redirectUri);
      if (typeof cfg.isDevPreview === 'boolean') setIsDevPreview(cfg.isDevPreview);
      setHasEnvOAuth({
        clientId: cfg.hasEnvClientId,
        clientSecret: cfg.hasEnvClientSecret,
        username: Boolean(cfg.hasEnvUsername),
        password: Boolean(cfg.hasEnvPassword),
        credentials: Boolean(cfg.hasEnvCredentials),
        missingEnvKeys: cfg.missingEnvKeys || [],
      });
    });
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('.run.app') && !event.origin.includes('localhost')) return;
      if (event.data?.type === 'SERVICENOW_OAUTH_SUCCESS') {
        const res = event.data.result as PdiSyncResponse;
        setOauthPopupPending(false);
        setTesting(false);
        if (res?.success) {
          setStatusResult({
            success: true,
            message: res.message || `Connected to ${instanceUrl} via OAuth 2.0.`,
            version: res.version,
            buildTag: res.buildTag,
          });
          onPdiSynced(res);
        }
      } else if (event.data?.type === 'SERVICENOW_OAUTH_ERROR') {
        setOauthPopupPending(false);
        setTesting(false);
        setStatusResult({
          success: false,
          message: event.data.message || 'ServiceNow OAuth authorization failed.',
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [instanceUrl, onPdiSynced]);

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 2000);
    } catch {
      // Clipboard may be restricted inside sandboxes
    }
  };

  const handleTestLive = async () => {
    setTesting(true);
    setStatusResult(null);
    try {
      const res = await testServiceNowPdiConnection();
      setStatusResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? 'ServiceNow connection verified.' : 'Connection test failed.'),
        version: res.version,
      });
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    setTesting(true);
    setStatusResult(null);
    try {
      const res = await disconnectServiceNowPdi();
      onPdiSynced(res);
      setStatusResult({ success: true, message: res.message || 'Disconnected global ServiceNow connection.' });
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'Disconnect failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleConnectServerSecrets = async () => {
    setTesting(true);
    setStatusResult(null);
    try {
      const res = await autoConnectServiceNowPdi('replace');
      setStatusResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? `Connected to ${instanceUrl} via server Secrets.` : 'Authorization failed.'),
        version: res.version,
        buildTag: res.buildTag,
      });
      if (res.success) onPdiSynced(res);
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'Server Secrets connection failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleExchangeCode = async () => {
    if (!manualCodeOrUrl.trim()) {
      setStatusResult({ success: false, message: 'Paste the ?code=... value or redirected URL.' });
      return;
    }
    setTesting(true);
    setStatusResult(null);
    try {
      const res = await exchangeServiceNowOAuthCode({
        instanceUrl: instanceUrl.trim(),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
        codeOrUrl: manualCodeOrUrl.trim(),
        redirectUri: redirectUri.trim(),
        syncMode: 'replace',
      });
      setStatusResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? 'OAuth code exchanged and tables synced.' : 'Code exchange failed.'),
        version: res.version,
      });
      if (res.success) {
        setOauthPopupPending(false);
        setManualCodeOrUrl('');
        onPdiSynced(res);
      }
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'Failed to exchange OAuth code.' });
    } finally {
      setTesting(false);
    }
  };

  const handleOAuthConnect = async () => {
    if (!instanceUrl.trim()) {
      setStatusResult({ success: false, message: 'Enter your ServiceNow Instance URL.' });
      return;
    }
    if ((!clientId.trim() && !hasEnvOAuth.clientId) || (!clientSecret.trim() && !hasEnvOAuth.clientSecret)) {
      setStatusResult({ success: false, message: 'Enter your OAuth Client ID and Client Secret.' });
      return;
    }
    setTesting(true);
    setStatusResult(null);

    if (oauthGrantType === 'authorization_code') {
      try {
        const urlRes = await createServiceNowOAuthUrl({
          instanceUrl: instanceUrl.trim(),
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim(),
          syncMode: 'replace',
          customRedirectUri: redirectUri.trim(),
        });
        if (!urlRes.success || !urlRes.url) {
          setTesting(false);
          setStatusResult({ success: false, message: urlRes.message || 'Failed to prepare OAuth URL.' });
          return;
        }
        if (urlRes.redirectUri) setRedirectUri(urlRes.redirectUri);
        const popup = window.open(urlRes.url, 'servicenow_oauth_popup', 'width=620,height=720');
        if (!popup) {
          setTesting(false);
          setStatusResult({ success: false, message: 'Popup blocked. Allow popups or choose Direct OAuth.' });
          return;
        }
        setOauthPopupPending(true);
        const timer = window.setInterval(() => {
          if (popup.closed) {
            window.clearInterval(timer);
            setOauthPopupPending((p) => {
              if (p) setTesting(false);
              return false;
            });
          }
        }, 600);
      } catch (err: any) {
        setTesting(false);
        setStatusResult({ success: false, message: err?.message || 'Failed to initiate OAuth flow.' });
      }
      return;
    }

    try {
      if (
        oauthGrantType === 'password' &&
        ((!username.trim() && !hasEnvOAuth.username) || (!apiToken.trim() && !hasEnvOAuth.password))
      ) {
        setTesting(false);
        setStatusResult({ success: false, message: 'Username and Password are required for OAuth Password Grant.' });
        return;
      }
      const res = await connectServiceNowOAuthToken({
        instanceUrl: instanceUrl.trim(),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
        grantType: oauthGrantType,
        username: username.trim(),
        password: apiToken,
        syncMode: 'replace',
      });
      setStatusResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? `Connected to ${instanceUrl} via OAuth 2.0.` : 'OAuth token failed.'),
        version: res.version,
        buildTag: res.buildTag,
      });
      if (res.success) onPdiSynced(res);
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'OAuth token request failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleBasicConnect = async () => {
    if (!instanceUrl.trim()) {
      setStatusResult({ success: false, message: 'Enter your ServiceNow Instance URL.' });
      return;
    }
    if (!apiToken.trim() && !hasEnvOAuth.password) {
      setStatusResult({ success: false, message: 'Enter your ServiceNow password or API token.' });
      return;
    }
    setTesting(true);
    setStatusResult(null);
    try {
      const res = await connectServiceNowPdi({
        instanceUrl: instanceUrl.trim(),
        username: username.trim() || 'admin',
        apiToken,
        syncMode: 'replace',
      });
      setStatusResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? `Connected to ${instanceUrl}.` : 'Basic Auth connection failed.'),
        version: res.version,
        buildTag: res.buildTag,
      });
      if (res.success) onPdiSynced(res);
    } catch (err: any) {
      setStatusResult({ success: false, message: err?.message || 'Basic Auth request failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleConfirmFramework = async (version: CsdmVersion) => {
    setConfirmingVersion(version);
    try {
      const res = await confirmPdiCsdmFramework(version, currentUser.email);
      if (res.success) {
        onPdiSynced(res);
        setStatusResult({
          success: true,
          message: res.message || `Confirmed ${version.toUpperCase()} governance standard.`,
        });
      }
    } finally {
      setConfirmingVersion(null);
    }
  };

  const fw = pdiConfig.frameworkDetection;

  return (
    <div className="space-y-4 text-xs">
      {fw && (
        <div className="ui-surface rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-semibold text-[var(--color-text-primary)]">
              {fw.needsUserConfirmation
                ? `Detected ${fw.detectedVersion.toUpperCase()} — Confirm Target Standard`
                : `Confirmed Standard: ${(fw.confirmedVersion || fw.detectedVersion).toUpperCase()}`}
            </div>
            <div className="text-[11px] text-[var(--color-text-secondary)] font-mono">
              CSDM 4: {fw.csdm4ReachableCount}/{fw.csdm4TotalCount} · CSDM 5: {fw.csdm5ReachableCount}/{fw.csdm5TotalCount}
              {fw.confirmedBy ? ` · Confirmed by ${fw.confirmedBy}` : ''}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(['csdm4', 'csdm5'] as const).map((v) => (
              <button
                key={v}
                type="button"
                disabled={confirmingVersion !== null}
                onClick={() => void handleConfirmFramework(v)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold ${
                  fw.confirmedVersion === v ? 'ui-btn-primary' : 'ui-btn-secondary'
                }`}
              >
                {confirmingVersion === v
                  ? 'Confirming...'
                  : fw.confirmedVersion === v
                    ? `${v.toUpperCase()} Confirmed`
                    : `Confirm ${v.toUpperCase()}`}
              </button>
            ))}
          </div>
        </div>
      )}

      {hasEnvOAuth.credentials ? (
        <div className="p-3.5 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="font-semibold text-[var(--color-success-text)] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Server Environment Secrets Configured</span>
            </div>
            <p className="text-[11px] text-[var(--color-text-primary)] mt-0.5">
              Stored credentials in server environment Secrets authorize <code className="font-mono">{instanceUrl}</code> without re-entry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pdiConfig.connected ? (
              <>
                <button type="button" disabled={testing} onClick={handleTestLive} className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold">
                  {testing ? 'Testing...' : 'Test Connection'}
                </button>
                <button type="button" disabled={testing} onClick={handleDisconnect} className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1 text-[var(--color-danger-text)]">
                  <Power className="w-3.5 h-3.5" /> Disconnect
                </button>
              </>
            ) : (
              <button type="button" disabled={testing} onClick={handleConnectServerSecrets} className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold">
                {testing ? 'Connecting...' : 'Connect with Server Secrets'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="p-3.5 rounded-xl bg-[var(--color-warning-bg)] border border-amber-500/40 text-[var(--color-warning-text)] space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Configure Global ServiceNow Credentials Below</span>
          </div>
          <p className="text-[11px]">
            {pdiConfig.authError || 'Enter OAuth 2.0 or Basic credentials below, or register customer-scoped instances in the Instances & Project Scopes tab.'}
          </p>
        </div>
      )}

      <div className="ui-surface rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {([
            ['oauth', 'OAuth 2.0 (Client ID & Secret)', 'Application Registry endpoint', ShieldCheck],
            ['basic', 'Basic Auth (Admin Credentials)', 'Direct username and password', KeyRound],
          ] as const).map(([key, title, desc, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setAuthMethod(key);
                setStatusResult(null);
              }}
              className={`ui-interactive p-3 rounded-xl text-left flex items-start gap-2.5 ${
                authMethod === key ? '!bg-[var(--color-info-bg)] !border-[var(--color-action-primary)]' : ''
              }`}
            >
              <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[var(--color-action-primary)]" />
              <div>
                <div className="font-semibold text-[var(--color-text-primary)]">{title}</div>
                <div className="text-[10px] text-[var(--color-text-secondary)]">{desc}</div>
              </div>
            </button>
          ))}
        </div>

        <div>
          <label className="font-medium block mb-1">ServiceNow Instance URL</label>
          <div className="ui-input flex items-center rounded-xl px-3 py-2">
            <Globe className="w-4 h-4 text-[var(--color-text-secondary)] mr-2 shrink-0" />
            <input
              type="text"
              value={instanceUrl}
              onChange={(e) => setInstanceUrl(e.target.value)}
              placeholder="https://<instance>.service-now.com"
              className="bg-transparent border-none outline-none w-full font-mono"
            />
          </div>
        </div>

        {authMethod === 'oauth' ? (
          <div className="space-y-3 p-3.5 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-medium block mb-1">Client ID</label>
                <input type="text" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="ServiceNow Client ID" className="ui-input w-full rounded-xl px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="font-medium block mb-1">Client Secret</label>
                <div className="ui-input flex items-center rounded-xl px-3 py-2">
                  <input type={showSecret ? 'text' : 'password'} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="ServiceNow Client Secret" className="bg-transparent border-none outline-none w-full font-mono" />
                  <button type="button" onClick={() => setShowSecret((v) => !v)} className="ml-2 text-[var(--color-text-secondary)]">
                    {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 bg-[var(--color-bg-surface)] p-1 rounded-xl border border-[var(--color-border-default)]">
              {([
                ['password', 'Direct OAuth'],
                ['client_credentials', 'Client Credentials'],
                ['authorization_code', 'Browser Popup'],
              ] as const).map(([g, label]) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setOauthGrantType(g)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold ${
                    oauthGrantType === g ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)]' : 'text-[var(--color-text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {oauthGrantType === 'password' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ServiceNow Username" className="ui-input rounded-xl px-3 py-2 font-mono" />
                <input type="password" value={apiToken} onChange={(e) => setApiToken(e.target.value)} placeholder="ServiceNow Password" className="ui-input rounded-xl px-3 py-2 font-mono" />
              </div>
            )}

            {oauthGrantType === 'authorization_code' && (
              <div className="ui-surface p-3 rounded-lg space-y-2">
                {isDevPreview && (
                  <p className="text-[11px] text-[var(--color-warning-text)]">
                    Dev preview note: if browser popups redirect back with 403, paste the redirected <code className="font-mono">?code=...</code> URL below or use Direct OAuth.
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono font-semibold text-[var(--color-link)]">Redirect URL</span>
                  <button type="button" onClick={handleCopyRedirectUri} className="ui-btn-secondary px-2 py-0.5 rounded text-[10px] inline-flex items-center gap-1">
                    {copiedRedirect ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedRedirect ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <input type="text" value={redirectUri} onChange={(e) => setRedirectUri(e.target.value)} className="ui-input w-full px-2.5 py-1.5 rounded font-mono text-[10px]" />
                <div className="flex items-center gap-2">
                  <input type="text" value={manualCodeOrUrl} onChange={(e) => setManualCodeOrUrl(e.target.value)} placeholder="Paste ?code=... URL" className="ui-input flex-1 px-2.5 py-1.5 rounded-lg font-mono text-[11px]" />
                  <button type="button" disabled={testing} onClick={handleExchangeCode} className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold">
                    Exchange
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ServiceNow Username" className="ui-input rounded-xl px-3 py-2 font-mono" />
            <input type="password" value={apiToken} onChange={(e) => setApiToken(e.target.value)} placeholder="Password or API Token" className="ui-input rounded-xl px-3 py-2 font-mono" />
          </div>
        )}

        {statusResult && (
          <div
            className={`p-3 rounded-xl border flex items-start gap-2 ${
              statusResult.success
                ? 'bg-[var(--color-success-bg)] border-[var(--color-action-primary)]/40 text-[var(--color-success-text)]'
                : 'bg-[var(--color-danger-bg)] border-red-500/40 text-[var(--color-danger-text)]'
            }`}
          >
            {statusResult.success ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
            <div>
              <div className="font-semibold">{statusResult.message}</div>
              {statusResult.version && <div className="font-mono text-[11px] mt-0.5">Release: {statusResult.version}</div>}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {pdiConfig.connected && (
            <button type="button" disabled={testing} onClick={handleDisconnect} className="ui-btn-secondary px-3 py-2 rounded-xl font-semibold text-[var(--color-danger-text)]">
              Disconnect
            </button>
          )}
          <button
            type="button"
            disabled={testing}
            onClick={authMethod === 'oauth' ? handleOAuthConnect : handleBasicConnect}
            className="ui-btn-primary px-4 py-2 rounded-xl font-bold inline-flex items-center gap-2"
          >
            {testing ? <RefreshCw className="w-4 h-4 animate-spin" /> : oauthGrantType === 'authorization_code' && authMethod === 'oauth' ? <ExternalLink className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            <span>
              {oauthPopupPending
                ? 'Waiting for Approval...'
                : testing
                  ? 'Connecting...'
                  : authMethod === 'oauth'
                    ? 'Save OAuth & Sync Tables'
                    : 'Save Credentials & Sync Tables'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
