/**
 * Microsoft Entra ID sign-in: OpenID Connect authorization code flow with PKCE.
 *
 * Flow
 *   GET  /auth/microsoft/login     -> 302 to Entra /authorize (state, nonce, S256 code_challenge).
 *                                     The state, nonce and PKCE verifier travel in an encrypted,
 *                                     HttpOnly cookie, so no server memory is needed (scale-out safe
 *                                     as long as every instance shares SESSION_SECRET).
 *   GET  /auth/microsoft/callback  -> checks state against the cookie, redeems the code at the token
 *                                     endpoint (code_verifier + client secret or managed-identity
 *                                     assertion), validates the ID token (RS256 signature against
 *                                     Entra's JWKS, issuer, audience, expiry, nonce, tenant), maps
 *                                     app roles / groups to an app role, issues the app session and
 *                                     hands it to the SPA through a 2-minute HttpOnly cookie.
 *   POST /auth/microsoft/session   -> SPA trades that cookie for the bearer session token (once).
 *   GET  /auth/microsoft/logout-url-> Entra end-session URL for front-channel sign-out.
 *
 * Users are matched on the immutable Entra object id (oid) only, never on email or UPN: Microsoft
 * documents both as mutable and not to be used for authorization.
 *
 * Nothing tenant-specific is in this file: every value comes from the environment (see
 * loadEntraConfig and docs/ENTRA-ID.md).
 */
import crypto from 'crypto';
import type { Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, errors as joseErrors, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { EnterpriseRole } from '../types/enterprise.ts';

// ------------------------------------------------------------------ configuration

export const DEFAULT_ROLE_MAP: Record<string, EnterpriseRole> = {
  'CICompass.Admin': 'admin',
  'CICompass.ProjectManager': 'project_manager',
  'CICompass.Consultant': 'cmdb_consultant',
  'CICompass.Viewer': 'viewer',
};

const ROLE_RANK: Record<EnterpriseRole, number> = { admin: 4, project_manager: 3, cmdb_consultant: 2, viewer: 1 };
const VALID_ROLES = new Set<EnterpriseRole>(['admin', 'project_manager', 'cmdb_consultant', 'viewer']);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CALLBACK_PATH = '/api/v1/auth/microsoft/callback';
export const TX_COOKIE = 'cic_oidc_tx';
export const HANDOFF_COOKIE = 'cic_sso_handoff';
const COOKIE_PATH = '/api/v1/auth/microsoft';
const TX_TTL_SEC = 10 * 60;
const HANDOFF_TTL_SEC = 2 * 60;
const CLOCK_TOLERANCE_SEC = 120;

export interface EntraConfig {
  tenantId: string;
  clientId: string;
  authorityHost: string; // https://login.microsoftonline.com (or a sovereign cloud host)
  redirectUri: string;
  appUrl: string;
  issuer: string;
  /** One of the two client credentials below is required for a Web-platform app registration. */
  clientSecret?: string;
  /** Client ID of a user-assigned managed identity trusted by the app registration (federated credential). */
  managedIdentityClientId?: string;
  /** api://AzureADTokenExchange in the public cloud. */
  managedIdentityAudience: string;
  roleMap: Record<string, EnterpriseRole>;
  secureCookies: boolean;
}

export interface EntraConfigResult {
  config: EntraConfig | null;
  /** Set when some ENTRA_* values are present but the set is unusable. Never contains secret values. */
  errors: string[];
}

function pick(env: NodeJS.ProcessEnv, ...names: string[]): string {
  for (const n of names) {
    const v = (env[n] || '').trim();
    if (v) return v;
  }
  return '';
}

/**
 * Reads ENTRA_* (AZURE_AD_* accepted as older aliases). Returns config: null when sign-in is simply
 * not configured and errors[] when it is half-configured so the server can refuse to start Entra
 * mode instead of silently falling back to something weaker.
 */
export function loadEntraConfig(env: NodeJS.ProcessEnv = process.env): EntraConfigResult {
  const tenantId = pick(env, 'ENTRA_TENANT_ID', 'AZURE_AD_TENANT_ID');
  const clientId = pick(env, 'ENTRA_CLIENT_ID', 'AZURE_AD_CLIENT_ID');
  if (!tenantId && !clientId) return { config: null, errors: [] };

  const errors: string[] = [];
  if (!GUID.test(tenantId)) {
    errors.push('ENTRA_TENANT_ID must be the directory (tenant) ID GUID. "common", "organizations" and domain names are not accepted: the issuer must be pinned to one tenant.');
  }
  if (!GUID.test(clientId)) errors.push('ENTRA_CLIENT_ID must be the application (client) ID GUID.');

  const authorityHost = (pick(env, 'ENTRA_AUTHORITY_HOST') || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(authorityHost)) errors.push('ENTRA_AUTHORITY_HOST must be an https origin with no path.');

  const appUrl = pick(env, 'APP_URL').replace(/\/+$/, '');
  const redirectUri = pick(env, 'ENTRA_REDIRECT_URI', 'AZURE_AD_REDIRECT_URI') || (appUrl ? `${appUrl}${CALLBACK_PATH}` : '');
  // The redirect URI is never derived from the Host header: that would let a forged Host steer codes.
  if (!redirectUri) errors.push('Set APP_URL (e.g. https://<app>.azurewebsites.net) or ENTRA_REDIRECT_URI.');
  let appOrigin = appUrl;
  if (redirectUri) {
    try {
      const u = new URL(redirectUri);
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (u.protocol !== 'https:' && !local) errors.push('ENTRA_REDIRECT_URI must use https (http is only allowed for localhost).');
      if (!appOrigin) appOrigin = u.origin;
    } catch {
      errors.push('ENTRA_REDIRECT_URI is not a valid URL.');
    }
  }

  const clientSecret = pick(env, 'ENTRA_CLIENT_SECRET', 'AZURE_AD_CLIENT_SECRET') || undefined;
  const managedIdentityClientId = pick(env, 'ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID') || undefined;
  if (!clientSecret && !managedIdentityClientId) {
    errors.push('Set one client credential: ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID (preferred, no secret) or ENTRA_CLIENT_SECRET (as a Key Vault reference).');
  }
  if (managedIdentityClientId && !GUID.test(managedIdentityClientId)) {
    errors.push('ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID must be the user-assigned managed identity client ID GUID.');
  }

  let roleMap = DEFAULT_ROLE_MAP;
  const rawMap = pick(env, 'ENTRA_ROLE_MAP');
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap) as Record<string, string>;
      const out: Record<string, EnterpriseRole> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (!VALID_ROLES.has(v as EnterpriseRole)) throw new Error(`unknown app role "${v}"`);
        out[k] = v as EnterpriseRole;
      }
      if (!Object.keys(out).length) throw new Error('empty map');
      roleMap = out;
    } catch (e: any) {
      errors.push(`ENTRA_ROLE_MAP is not valid JSON of {"<Entra app role value or group object ID>": "admin|project_manager|cmdb_consultant|viewer"}: ${e?.message || e}`);
    }
  }

  if (!pick(env, 'SESSION_SECRET') && env.NODE_ENV === 'production') {
    errors.push('SESSION_SECRET must be set in production when Entra sign-in is on (sign-in cookies and sessions are keyed from it).');
  }

  if (errors.length) return { config: null, errors };
  return {
    config: {
      tenantId: tenantId.toLowerCase(),
      clientId: clientId.toLowerCase(),
      authorityHost,
      redirectUri,
      appUrl: appOrigin,
      issuer: `${authorityHost}/${tenantId.toLowerCase()}/v2.0`,
      clientSecret,
      managedIdentityClientId,
      managedIdentityAudience: pick(env, 'ENTRA_FIC_AUDIENCE') || 'api://AzureADTokenExchange',
      roleMap,
      secureCookies: redirectUri.startsWith('https:'),
    },
    errors: [],
  };
}

export function jwksUri(cfg: EntraConfig): string {
  return `${cfg.authorityHost}/${cfg.tenantId}/discovery/v2.0/keys`;
}

// ------------------------------------------------------------------ PKCE / state

const b64url = (buf: Buffer) => buf.toString('base64url');

export function newPkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function buildAuthorizeUrl(cfg: EntraConfig, p: { state: string; nonce: string; codeChallenge: string; loginHint?: string }): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    response_mode: 'query',
    scope: 'openid profile email',
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  if (p.loginHint) q.set('login_hint', p.loginHint);
  return `${cfg.authorityHost}/${cfg.tenantId}/oauth2/v2.0/authorize?${q.toString()}`;
}

// Sealed cookies: AES-256-GCM with a key derived from SESSION_SECRET (or a per-process random key
// in dev, which only means a sign-in in flight does not survive a restart).
export class CookieSealer {
  private key: Buffer;
  constructor(secret: string) {
    this.key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret || crypto.randomBytes(32).toString('hex')), Buffer.alloc(0), Buffer.from('ci-compass/oidc-cookie/v1'), 32));
  }
  seal(obj: object): string {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return b64url(Buffer.concat([iv, c.getAuthTag(), ct]));
  }
  open<T>(sealed: string | undefined): T | null {
    if (!sealed) return null;
    try {
      const raw = Buffer.from(sealed, 'base64url');
      if (raw.length < 29) return null;
      const d = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as T;
    } catch {
      return null;
    }
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  return [`${name}=${encodeURIComponent(value)}`, `Path=${COOKIE_PATH}`, `Max-Age=${maxAgeSec}`, 'HttpOnly', 'SameSite=Lax', secure ? 'Secure' : '']
    .filter(Boolean)
    .join('; ');
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ------------------------------------------------------------------ ID token validation + role mapping

export type EntraErrorCode =
  | 'invalid_token'
  | 'token_expired'
  | 'wrong_audience'
  | 'wrong_issuer'
  | 'bad_signature'
  | 'nonce_mismatch'
  | 'wrong_tenant'
  | 'missing_role'
  | 'groups_overage';

export class EntraAuthError extends Error {
  constructor(public code: EntraErrorCode, message: string) {
    super(message);
  }
}

export interface EntraIdClaims extends JWTPayload {
  oid: string;
  tid: string;
  nonce: string;
  name?: string;
  email?: string;
  preferred_username?: string;
  roles?: string[];
  groups?: string[];
}

/** Validates an Entra v2.0 ID token. Throws EntraAuthError with a specific code on any failure. */
export async function validateIdToken(
  idToken: string,
  cfg: EntraConfig,
  getKey: JWTVerifyGetKey,
  expectedNonce: string,
  currentDate?: Date,
): Promise<EntraIdClaims> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(idToken, getKey, {
      issuer: cfg.issuer,
      audience: cfg.clientId,
      algorithms: ['RS256'],
      clockTolerance: CLOCK_TOLERANCE_SEC,
      requiredClaims: ['exp', 'iat', 'nonce', 'oid', 'tid'],
      currentDate,
    }));
  } catch (e: any) {
    if (e instanceof joseErrors.JWTExpired) throw new EntraAuthError('token_expired', 'ID token has expired.');
    if (e instanceof joseErrors.JWTClaimValidationFailed) {
      if (e.claim === 'aud') throw new EntraAuthError('wrong_audience', 'ID token audience is not this app.');
      if (e.claim === 'iss') throw new EntraAuthError('wrong_issuer', 'ID token issuer is not the configured tenant.');
      throw new EntraAuthError('invalid_token', `ID token claim check failed (${e.claim}).`);
    }
    if (e instanceof joseErrors.JWSSignatureVerificationFailed) throw new EntraAuthError('bad_signature', 'ID token signature is invalid.');
    if (e instanceof joseErrors.JWKSNoMatchingKey) throw new EntraAuthError('bad_signature', 'ID token was not signed by a key of this tenant.');
    throw new EntraAuthError('invalid_token', 'ID token could not be validated.');
  }
  const claims = payload as EntraIdClaims;
  if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, expectedNonce)) {
    throw new EntraAuthError('nonce_mismatch', 'ID token nonce does not match this sign-in.');
  }
  if (String(claims.tid).toLowerCase() !== cfg.tenantId) throw new EntraAuthError('wrong_tenant', 'ID token is from another tenant.');
  if (typeof claims.oid !== 'string' || !GUID.test(claims.oid)) throw new EntraAuthError('invalid_token', 'ID token has no valid oid.');
  return claims;
}

/** Highest app role granted by the token's app roles or group IDs. Deny by default. */
export function mapEntraRole(claims: EntraIdClaims, roleMap: Record<string, EnterpriseRole>): EnterpriseRole {
  const values = [
    ...(Array.isArray(claims.roles) ? claims.roles : []),
    ...(Array.isArray(claims.groups) ? claims.groups : []),
  ];
  let best: EnterpriseRole | null = null;
  for (const v of values) {
    const r = roleMap[v];
    if (r && (!best || ROLE_RANK[r] > ROLE_RANK[best])) best = r;
  }
  if (best) return best;
  const names = (claims as any)._claim_names;
  if ((names && typeof names === 'object' && 'groups' in names) || (claims as any).hasgroups === true) {
    throw new EntraAuthError('groups_overage', 'Too many groups for the token; assign an app role instead of relying on group claims.');
  }
  throw new EntraAuthError('missing_role', 'No CI Compass app role is assigned to this account.');
}

// ------------------------------------------------------------------ token endpoint

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<any>;
}>;

let miAssertionCache: { token: string; exp: number } | null = null;

/** App Service managed identity endpoint -> token for api://AzureADTokenExchange (federated credential assertion). */
export async function getManagedIdentityAssertion(cfg: EntraConfig, fetchImpl: FetchLike, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (miAssertionCache && miAssertionCache.exp - 300 > now) return miAssertionCache.token;
  const endpoint = (env.IDENTITY_ENDPOINT || '').trim();
  const header = (env.IDENTITY_HEADER || '').trim();
  if (!endpoint || !header) throw new Error('Managed identity endpoint not available (IDENTITY_ENDPOINT / IDENTITY_HEADER unset). Is a user-assigned identity attached to the App Service?');
  const q = new URLSearchParams({ 'api-version': '2019-08-01', resource: cfg.managedIdentityAudience, client_id: cfg.managedIdentityClientId! });
  const r = await fetchImpl(`${endpoint}?${q}`, { headers: { 'X-IDENTITY-HEADER': header } });
  if (!r.ok) throw new Error(`Managed identity token request failed (HTTP ${r.status}).`);
  const body = await r.json();
  if (!body?.access_token) throw new Error('Managed identity response had no access_token.');
  miAssertionCache = { token: body.access_token, exp: Number(body.expires_on) || now + 600 };
  return body.access_token;
}

export async function redeemCode(cfg: EntraConfig, code: string, codeVerifier: string, fetchImpl: FetchLike): Promise<string> {
  const form = new URLSearchParams({
    client_id: cfg.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: codeVerifier,
    scope: 'openid profile email',
  });
  if (cfg.managedIdentityClientId) {
    form.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
    form.set('client_assertion', await getManagedIdentityAssertion(cfg, fetchImpl));
  } else {
    form.set('client_secret', cfg.clientSecret!);
  }
  const r = await fetchImpl(`${cfg.authorityHost}/${cfg.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || typeof body?.id_token !== 'string') {
    // Entra error codes (AADSTSxxxxx) are safe to log and are what the runbook troubleshoots by.
    const aadsts = String(body?.error_description || '').match(/AADSTS\d+/)?.[0];
    throw new Error(`Token endpoint refused the code (HTTP ${r.status}${body?.error ? `, ${body.error}` : ''}${aadsts ? `, ${aadsts}` : ''}).`);
  }
  return body.id_token;
}

// ------------------------------------------------------------------ HTTP handlers

export interface EntraUserIdentity {
  oid: string;
  tenantId: string;
  email: string;
  fullName: string;
  role: EnterpriseRole;
}

export interface EntraHandlerDeps {
  cfg: EntraConfig;
  sessionSecret: string;
  fetchImpl?: FetchLike;
  getKey?: JWTVerifyGetKey;
  /** Create or update the local user for this Entra identity and return the app session token, or a refusal. */
  signIn(identity: EntraUserIdentity, req: Request): { ok: true; token: string } | { ok: false; code: 'account_disabled' };
  /** Audit hook for refused sign-ins. */
  onFailure?(code: string, detail: string, req: Request): void;
}

interface TxCookie {
  s: string; // state
  n: string; // nonce
  v: string; // PKCE verifier
  e: number; // expiry (epoch sec)
}

/** Error codes the SPA knows how to explain. Anything else becomes sign_in_failed. */
export const SSO_ERROR_CODES = new Set([
  'access_denied',
  'state_mismatch',
  'missing_role',
  'groups_overage',
  'account_disabled',
  'sign_in_failed',
]);

/**
 * 302 through res.send (not res.redirect, which ends the response with res.end): with the
 * PostgreSQL backend, request changes such as a newly provisioned user are written in a res.send
 * hook (src/server/db/storageMiddleware.ts) before the response leaves.
 */
export function redirect302(res: Response, url: string) {
  res.status(302);
  res.setHeader('Location', url);
  res.type('text/plain');
  res.send(`Redirecting to ${url}`);
}

export function createEntraHandlers(deps: EntraHandlerDeps) {
  const { cfg } = deps;
  const sealer = new CookieSealer(deps.sessionSecret);
  const fetchImpl: FetchLike = deps.fetchImpl || ((url, init) => fetch(url, init as RequestInit) as any);
  const getKey: JWTVerifyGetKey = deps.getKey || createRemoteJWKSet(new URL(jwksUri(cfg)), { cooldownDuration: 30_000, cacheMaxAge: 6 * 60 * 60_000 });

  const failTo = (req: Request, res: Response, code: string, detail: string) => {
    deps.onFailure?.(code, detail, req);
    const shown = SSO_ERROR_CODES.has(code) ? code : 'sign_in_failed';
    res.setHeader('Set-Cookie', cookie(TX_COOKIE, '', 0, cfg.secureCookies));
    redirect302(res, `${cfg.appUrl}/?sso_error=${shown}`);
  };

  return {
    login(req: Request, res: Response) {
      const state = b64url(crypto.randomBytes(24));
      const nonce = b64url(crypto.randomBytes(24));
      const pkce = newPkcePair();
      const tx: TxCookie = { s: state, n: nonce, v: pkce.verifier, e: Math.floor(Date.now() / 1000) + TX_TTL_SEC };
      const hint = typeof req.query.login_hint === 'string' && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(req.query.login_hint) ? req.query.login_hint : undefined;
      res.setHeader('Set-Cookie', cookie(TX_COOKIE, sealer.seal(tx), TX_TTL_SEC, cfg.secureCookies));
      res.setHeader('Cache-Control', 'no-store');
      redirect302(res, buildAuthorizeUrl(cfg, { state, nonce, codeChallenge: pkce.challenge, loginHint: hint }));
    },

    async callback(req: Request, res: Response) {
      res.setHeader('Cache-Control', 'no-store');
      const q = req.query as Record<string, unknown>;
      if (typeof q.error === 'string') {
        const code = q.error === 'access_denied' ? 'access_denied' : 'sign_in_failed';
        const aadsts = String(q.error_description || '').match(/AADSTS\d+/)?.[0] || '';
        return failTo(req, res, code, `Entra returned ${q.error} ${aadsts}`.trim());
      }
      const tx = sealer.open<TxCookie>(parseCookies(req.headers.cookie)[TX_COOKIE]);
      const state = typeof q.state === 'string' ? q.state : '';
      const code = typeof q.code === 'string' ? q.code : '';
      if (!tx || tx.e < Math.floor(Date.now() / 1000) || !state || !safeEqual(state, tx.s)) {
        return failTo(req, res, 'state_mismatch', 'Sign-in state missing, expired or not from this browser.');
      }
      if (!code) return failTo(req, res, 'sign_in_failed', 'No authorization code.');

      let claims: EntraIdClaims;
      let role: EnterpriseRole;
      try {
        const idToken = await redeemCode(cfg, code, tx.v, fetchImpl);
        claims = await validateIdToken(idToken, cfg, getKey, tx.n);
        role = mapEntraRole(claims, cfg.roleMap);
      } catch (e: any) {
        if (e instanceof EntraAuthError) return failTo(req, res, e.code, e.message);
        return failTo(req, res, 'sign_in_failed', e?.message || 'Code redemption failed.');
      }

      const result = deps.signIn(
        {
          oid: claims.oid.toLowerCase(),
          tenantId: claims.tid.toLowerCase(),
          email: String(claims.email || claims.preferred_username || '').toLowerCase(),
          fullName: String(claims.name || claims.preferred_username || 'Entra user'),
          role,
        },
        req,
      );
      if ('code' in result) return failTo(req, res, result.code, 'Local account is suspended or pending.');

      res.setHeader('Set-Cookie', [
        cookie(TX_COOKIE, '', 0, cfg.secureCookies),
        cookie(HANDOFF_COOKIE, sealer.seal({ t: result.token, e: Math.floor(Date.now() / 1000) + HANDOFF_TTL_SEC }), HANDOFF_TTL_SEC, cfg.secureCookies),
      ]);
      redirect302(res, `${cfg.appUrl}/?sso=complete`);
    },

    /** One-shot: returns the session token from the handoff cookie and clears it. */
    session(req: Request, res: Response): string | null {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Set-Cookie', cookie(HANDOFF_COOKIE, '', 0, cfg.secureCookies));
      const h = sealer.open<{ t: string; e: number }>(parseCookies(req.headers.cookie)[HANDOFF_COOKIE]);
      if (!h || h.e < Math.floor(Date.now() / 1000)) return null;
      return h.t;
    },

    logoutUrl(): string {
      const q = new URLSearchParams({ post_logout_redirect_uri: `${cfg.appUrl}/` });
      return `${cfg.authorityHost}/${cfg.tenantId}/oauth2/v2.0/logout?${q}`;
    },
  };
}
