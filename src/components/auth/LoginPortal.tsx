import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  UserPlus,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
} from 'lucide-react';
import { EnterpriseRole, EnterpriseUser, ROLE_LABELS } from '../../types/enterprise';
import {
  AuthConfigResponse,
  InitiateSsoResponse,
  fetchAuthConfig,
  initiateMicrosoftSso,
  verifyMfaCode,
  submitAccessRequest,
  setAuthToken,
  resumeMicrosoftSession,
  ENTRA_LOGIN_PATH,
} from '../../services/enterpriseApi';
import { useViewportFit } from '../../services/viewportFit';

/** Messages for the fixed set of ?sso_error= codes the server can send back. */
const SSO_ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Microsoft sign-in was cancelled or consent was refused.',
  state_mismatch: 'That sign-in attempt expired or did not start in this browser. Please sign in again.',
  missing_role: 'Your Microsoft account has no CI Compass role. Ask your Entra ID administrator to assign you one.',
  groups_overage: 'Your account is in too many groups for a group-based role. Ask your administrator to assign a CI Compass app role.',
  account_disabled: 'Your CI Compass account is suspended or pending. Contact your platform administrator.',
  sign_in_failed: 'Microsoft sign-in could not be completed. Please try again; if it keeps failing, contact your administrator.',
};
import { PRODUCT_NAME } from '../../config/brand';
import { AppLogo, ThemeSwitcher } from '../ui/AppBrand';
import { useTheme } from '../ui/ThemeContext';

interface LoginPortalProps {
  onAuthenticated: (user: EnterpriseUser, token: string) => void;
  /** Shown above the sign-in options, e.g. "Your session has ended (8-hour limit)". */
  notice?: string | null;
}

const MicrosoftLogo: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 21 21" className={className} aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
  </svg>
);

export const LoginPortal: React.FC<LoginPortalProps> = ({ onAuthenticated, notice }) => {
  const { resolvedTheme } = useTheme();
  const vp = useViewportFit();
  const isCompactHeight = vp.height <= 760;

  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [mode, setMode] = useState<'sso' | 'mfa' | 'request_access'>('sso');

  // SSO Step 1
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(notice || null);

  // MFA Step 2
  const [mfaChallenge, setMfaChallenge] = useState<InitiateSsoResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Access Request Form
  const [reqName, setReqName] = useState('');
  const [reqEmail, setReqEmail] = useState('');
  const [reqDepartment, setReqDepartment] = useState('');
  const [reqJobTitle, setReqJobTitle] = useState('');
  const [reqRole, setReqRole] = useState<EnterpriseRole>('cmdb_consultant');
  const [reqReason, setReqReason] = useState('');

  useEffect(() => {
    fetchAuthConfig()
      .then((cfg) => {
        setAuthConfig(cfg);
      })
      .catch(() => {
        // ignore startup race
      });

    // Returning from Microsoft Entra ID: ?sso=complete or ?sso_error=<code>
    const params = new URLSearchParams(window.location.search);
    const ssoState = params.get('sso');
    const ssoError = params.get('sso_error');
    if (ssoState || ssoError) {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    }
    if (ssoError) {
      setError(SSO_ERROR_MESSAGES[ssoError] || SSO_ERROR_MESSAGES.sign_in_failed);
    } else if (ssoState === 'complete') {
      setLoading(true);
      resumeMicrosoftSession()
        .then((res) => {
          setAuthToken(res.token);
          onAuthenticated(res.user, res.token);
        })
        .catch((err: any) => setError(err?.message || SSO_ERROR_MESSAGES.sign_in_failed))
        .finally(() => setLoading(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const entraMode = authConfig?.authMode === 'entra';
  const demoActive = Boolean(authConfig?.demoLoginActive);
  const signInDisabled = authConfig?.authMode === 'disabled';

  const handleInitiateSso = async (targetEmail?: string) => {
    const emailToUse = (targetEmail ?? email).trim();
    if (!emailToUse) {
      setError('Enter your corporate Microsoft work email address.');
      return;
    }
    setLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await initiateMicrosoftSso(emailToUse);
      setMfaChallenge(res);
      setTotpCode('');
      setMode('mfa');
    } catch (err: any) {
      setError(err?.message || 'Unable to initiate Microsoft SSO.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setLoading(true);
    setError(null);
    try {
      const res = await verifyMfaCode(mfaChallenge.challengeId, totpCode);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: any) {
      setError(err?.message || '2FA verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await submitAccessRequest({
        email: reqEmail,
        fullName: reqName,
        department: reqDepartment,
        jobTitle: reqJobTitle,
        requestedRole: reqRole,
        businessJustification: reqReason,
      });
      setInfoMessage(res.message);
      setReqName('');
      setReqEmail('');
      setReqDepartment('');
      setReqJobTitle('');
      setReqRole('cmdb_consultant');
      setReqReason('');
    } catch (err: any) {
      setError(err?.message || 'Could not submit access request.');
    } finally {
      setLoading(false);
    }
  };

  const copySecret = () => {
    if (!mfaChallenge?.totpSetup.secretFormatted) return;
    navigator.clipboard?.writeText(mfaChallenge.totpSetup.secretFormatted.replace(/\s+/g, ''));
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  return (
    <div className="min-h-[100dvh] lg:h-[100dvh] w-full max-w-full bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] flex flex-col lg:flex-row overflow-x-hidden lg:overflow-hidden">
      {/* Left Brand Column — Two simple, confident outcome statements */}
      <aside
        className={`hidden lg:flex lg:w-[clamp(350px,33vw,500px)] shrink-0 bg-[var(--color-sidebar-bg)] text-[var(--color-sidebar-text)] border-r border-white/10 flex-col justify-between overflow-y-auto ${
          isCompactHeight ? 'px-7 py-6 gap-6' : 'px-9 py-8 xl:px-11 xl:py-10 gap-8'
        }`}
      >
        <div className="shrink-0">
          <AppLogo variant="dark" height={isCompactHeight ? 28 : 32} />
        </div>

        <div className="my-auto space-y-6 py-4">
          <div className="space-y-4">
            <div className="flex items-start gap-3.5">
              <CheckCircle2 className="w-5 h-5 text-[var(--color-sidebar-accent)] shrink-0 mt-1" />
              <h1
                className={`font-bold tracking-tight text-white leading-[1.25] text-balance ${
                  isCompactHeight ? 'text-[clamp(1.25rem,1.85vw,1.55rem)]' : 'text-[clamp(1.4rem,2vw,1.75rem)]'
                }`}
              >
                Know what every critical service depends on, prevent disruptions early and act with certainty.
              </h1>
            </div>

            <div className="border-t border-white/15 pt-5 flex items-start gap-3.5">
              <CheckCircle2 className="w-5 h-5 text-[var(--color-sidebar-accent)] shrink-0 mt-0.5" />
              <p
                className={`text-[var(--color-sidebar-muted)] font-medium leading-relaxed text-balance ${
                  isCompactHeight ? 'text-sm' : 'text-[15px] xl:text-base'
                }`}
              >
                Deliver every transformation on schedule with clear accountability, executive visibility and audit-ready proof.
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-white/15 pt-4 text-xs text-[var(--color-sidebar-muted)] flex items-center justify-between gap-3 shrink-0">
          <span className="truncate">Workspace: {authConfig?.tenantId || 'Local Workspace'}</span>
          <span className="shrink-0">{authConfig?.enforce2fa !== false ? 'Verified Sign-In' : 'Standard Sign-In'}</span>
        </div>
      </aside>

      {/* Right Authentication & Access Request Surface */}
      <main className="flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-y-auto">
        {/* Top Utility Bar with Compact Brand & Theme Switcher */}
        <header className="flex items-center justify-between gap-3 px-4 sm:px-8 py-2.5 sm:py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden">
              <AppLogo variant={resolvedTheme} height={24} />
            </div>
            <span className="hidden lg:inline text-xs font-semibold text-[var(--color-text-secondary)] truncate">
              {PRODUCT_NAME}
            </span>
          </div>
          <div className="shrink-0">
            <ThemeSwitcher />
          </div>
        </header>

        <div
          className={`flex-1 flex flex-col items-center ${
            isCompactHeight ? 'justify-start sm:justify-center py-3' : 'justify-center py-5 sm:py-6'
          } px-4 sm:px-8 pb-[calc(1rem+var(--demo-banner-h,0px))]`}
        >
          <div className="w-full max-w-[540px]">
            {/* Mode Switcher */}
            {mode !== 'mfa' && !entraMode && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className={`flex items-center gap-1.5 p-1 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl ${
                  isCompactHeight ? 'mb-3' : 'mb-4'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'sso'}
                  onClick={() => {
                    setMode('sso');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] ${
                    mode === 'sso'
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'request_access'}
                  onClick={() => {
                    setMode('request_access');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] ${
                    mode === 'request_access'
                      ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  Request Access
                </button>
              </div>
            )}

            {/* Error & Info Alerts */}
            {error && (
              <div
                role="alert"
                className="mb-3 p-3 rounded-xl bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/25 text-xs text-[var(--color-danger-text)] flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            {infoMessage && (
              <div
                role="status"
                className="mb-3 p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/30 text-xs text-[var(--color-success-text)] flex items-start gap-2.5"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoMessage}</span>
              </div>
            )}

            {/* STEP 1: MICROSOFT ENTRA ID SSO */}
            {mode === 'sso' && (
              <div className={`ui-surface rounded-2xl ${isCompactHeight ? 'p-4 sm:p-5' : 'p-5 sm:p-6'}`}>
                <div className={`flex items-center gap-3 ${isCompactHeight ? 'mb-3' : 'mb-4'}`}>
                  <div className="w-9 h-9 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] flex items-center justify-center shrink-0">
                    <MicrosoftLogo className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-[var(--color-text-primary)] leading-tight">
                      Sign in with Microsoft
                    </h2>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {entraMode ? 'Use your organization work account' : 'Demo sign-in for testing'}
                    </p>
                  </div>
                </div>

                {entraMode && (
                  <div className="space-y-3">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setLoading(true);
                        window.location.assign(ENTRA_LOGIN_PATH);
                      }}
                      className="ui-btn-primary w-full py-2.5 px-4 rounded-lg font-semibold text-sm flex items-center justify-center gap-2"
                    >
                      <MicrosoftLogo className="w-4 h-4" />
                      <span>{loading ? 'Redirecting to Microsoft...' : 'Sign in with Microsoft'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <p className="text-[11px] text-[var(--color-text-secondary)]">
                      You sign in on Microsoft's page with your work account. Multi-factor authentication is enforced by your
                      organization's Entra ID policies. Access is granted by a CI Compass app role assigned in Entra ID.
                    </p>
                  </div>
                )}

                {signInDisabled && (
                  <div role="status" className="p-3.5 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-xs text-[var(--color-text-secondary)]">
                    Sign-in is not configured on this server. An administrator must set the Microsoft Entra ID settings
                    (see docs/ENTRA-ID.md). For testing, set APP_ENV=staging (or test/development) to show the demo roles.
                  </div>
                )}

                {demoActive && (
                  <div role="alert" className="mb-3 px-3 py-2 rounded-xl border border-[var(--color-danger-text)]/50 bg-[var(--color-danger-bg)] text-[11px] leading-snug text-[var(--color-danger-text)]">
                    <strong>DEMO LOGIN ({authConfig?.appEnv}) · testing only.</strong> Anyone who can reach this server can sign
                    in as any role below. It must be switched off before go-live.
                  </div>
                )}

                {demoActive && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleInitiateSso();
                    }}
                    className="space-y-2.5"
                  >
                    <div>
                      <label
                        htmlFor="sso-email-input"
                        className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1"
                      >
                        Corporate Work Email
                      </label>
                      <input
                        id="sso-email-input"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company-domain"
                        className="ui-input w-full rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="ui-btn-primary w-full py-2 px-4 rounded-lg font-semibold text-sm flex items-center justify-center gap-2"
                    >
                      <MicrosoftLogo className="w-4 h-4" />
                      <span>{loading ? 'Signing in...' : 'Continue'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}

                {/* Sandbox Corporate Directory Selector — 2-column grid so all roles fit cleanly above the fold */}
                {authConfig && demoActive && authConfig.directoryAccounts.length > 0 && (
                  <div className={`border-t border-[var(--color-border-default)] ${isCompactHeight ? 'mt-3.5 pt-3' : 'mt-4 pt-3.5'}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-2">
                      <span className="text-xs font-bold text-[var(--color-text-primary)]">
                        Quick Sign-In Accounts
                      </span>
                      <span className="text-[11px] text-[var(--color-text-secondary)]">
                        Select an account to continue
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {authConfig.directoryAccounts.map((acc) => (
                        <button
                          key={acc.email}
                          type="button"
                          onClick={() => {
                            setEmail(acc.email);
                            handleInitiateSso(acc.email);
                          }}
                          className="ui-interactive w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 min-w-0"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--color-text-primary)] truncate">
                              {acc.fullName}
                            </div>
                            <div className="text-[11px] text-[var(--color-text-secondary)] truncate">
                              {ROLE_LABELS[acc.role]}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--color-text-secondary)]/80 truncate">
                              {acc.email}
                            </div>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-[var(--color-action-primary)] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* STEP 2: 2FA MICROSOFT AUTHENTICATOR (RFC 6238 TOTP) */}
            {mode === 'mfa' && mfaChallenge && (
              <div className="ui-surface rounded-2xl p-5 sm:p-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('sso');
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-link)] hover:underline mb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] rounded"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Use a different Microsoft account</span>
                </button>

                <div className="flex items-center gap-3 mb-3.5">
                  <div className="w-9 h-9 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-border-default)] flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4 text-[var(--color-action-primary)]" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-[var(--color-text-primary)]">
                      Two-Factor Verification
                    </h2>
                    <p className="text-xs text-[var(--color-text-secondary)] truncate">
                      {mfaChallenge.userPreview.fullName} · {mfaChallenge.userPreview.email}
                    </p>
                  </div>
                </div>

                {!mfaChallenge.totpSetup.secretFormatted ? (
                  <p className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] mb-4 text-xs text-[var(--color-text-secondary)]">
                    Enter the current 6-digit code from the authenticator app you enrolled with.
                  </p>
                ) : (
                  <div className="p-3 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] mb-4 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[var(--color-text-secondary)]">
                        Microsoft Authenticator Setup Key
                      </span>
                      <button
                        type="button"
                        onClick={copySecret}
                        className="inline-flex items-center gap-1 text-[var(--color-link)] font-semibold hover:underline shrink-0"
                      >
                        {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedSecret ? 'Copied' : 'Copy Key'}</span>
                      </button>
                    </div>
                    <div className="font-mono text-xs text-[var(--color-text-primary)] tracking-wider bg-[var(--color-bg-surface)] px-3 py-1.5 rounded-lg border border-[var(--color-border-default)] break-all">
                      {mfaChallenge.totpSetup.secretFormatted}
                    </div>

                    {mfaChallenge.totpSetup.sandboxLiveCode && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)] text-xs">
                        <span className="text-[var(--color-text-secondary)]">
                          Preview Verification Code:
                        </span>
                        <button
                          type="button"
                          onClick={() => setTotpCode(mfaChallenge.totpSetup.sandboxLiveCode || '')}
                          className="font-mono tabular-nums font-bold text-[var(--color-link)] underline underline-offset-2"
                          title="Click to autofill the active 6-digit verification code"
                        >
                          {mfaChallenge.totpSetup.sandboxLiveCode} (Autofill)
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={handleVerifyMfa} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="totp-code-input"
                      className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5"
                    >
                      6-Digit Verification Code
                    </label>
                    <input
                      id="totp-code-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="ui-input w-full rounded-lg px-4 py-2.5 text-center text-xl font-mono tabular-nums tracking-[0.45em]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || totpCode.length !== 6}
                    className="ui-btn-primary w-full py-2.5 px-4 rounded-lg font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{loading ? 'Verifying...' : 'Verify & Enter Workspace'}</span>
                  </button>
                </form>
              </div>
            )}

            {/* REQUEST ACCESS FORM (SUBMITS TO ADMIN APPROVAL QUEUE) */}
            {mode === 'request_access' && (
              <div className="ui-surface rounded-2xl p-5 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-9 h-9 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-border-default)] flex items-center justify-center shrink-0">
                    <UserPlus className="w-4 h-4 text-[var(--color-action-primary)]" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[var(--color-text-primary)]">
                      Request Platform Access
                    </h2>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Requests are reviewed and approved by an administrator
                    </p>
                  </div>
                </div>

                <form onSubmit={handleRequestAccess} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={reqName}
                        onChange={(e) => setReqName(e.target.value)}
                        placeholder="Jordan Blake"
                        className="ui-input w-full rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                        Corporate Email
                      </label>
                      <input
                        type="email"
                        required
                        value={reqEmail}
                        onChange={(e) => setReqEmail(e.target.value)}
                        placeholder="j.blake@company.com"
                        className="ui-input w-full rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                        Department
                      </label>
                      <input
                        type="text"
                        value={reqDepartment}
                        onChange={(e) => setReqDepartment(e.target.value)}
                        placeholder="Enterprise Architecture"
                        className="ui-input w-full rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                        Job Title
                      </label>
                      <input
                        type="text"
                        value={reqJobTitle}
                        onChange={(e) => setReqJobTitle(e.target.value)}
                        placeholder="Service Delivery Lead"
                        className="ui-input w-full rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                      Requested Role
                    </label>
                    <select
                      value={reqRole}
                      onChange={(e) => setReqRole(e.target.value as EnterpriseRole)}
                      className="ui-input w-full rounded-lg px-3 py-1.5 text-xs"
                    >
                      <option value="admin">{ROLE_LABELS.admin}</option>
                      <option value="project_manager">{ROLE_LABELS.project_manager}</option>
                      <option value="cmdb_consultant">{ROLE_LABELS.cmdb_consultant}</option>
                      <option value="viewer">{ROLE_LABELS.viewer}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1">
                      Business Justification &amp; Target Customer/Project
                    </label>
                    <textarea
                      required
                      rows={2}
                      value={reqReason}
                      onChange={(e) => setReqReason(e.target.value)}
                      placeholder="Share your customer program, team role and access need..."
                      className="ui-input w-full rounded-lg px-3 py-1.5 text-xs resize-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="ui-btn-primary w-full py-2 px-4 rounded-lg font-semibold text-sm"
                  >
                    {loading ? 'Submitting Request...' : 'Submit Access Request for Admin Approval'}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
